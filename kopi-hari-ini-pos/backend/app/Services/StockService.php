<?php

namespace App\Services;

use Illuminate\Validation\ValidationException;

use App\Models\Product;
use App\Models\Restock;
use App\Models\StockBatch;
use App\Models\StockMovement;
use App\Models\Transaction;

class StockService
{
    public function __construct(private HppService $hpp) {}

    /**
     * Record a restock: add stock, calculate new HPP, write movement.
     * Must be called inside a DB::transaction() with the product locked.
     */
    public function recordRestock(
        Product $product,
        float   $qty,
        float   $unitCost,
        ?string $supplier,
        ?string $note,
        int     $userId,
        ?string $receivedAt = null
    ): Restock {
        $costBefore = $product->current_cost;
        $qtyBefore  = $product->stock_qty;

        // Calculate new HPP
        $method = $this->hpp->getMethod();
        $newCost = $this->hpp->calculateWeightedAverage(
            $product->stock_qty,
            $product->current_cost,
            $qty,
            $unitCost
        );

        // Create restock record
        $unitCost = HppService::roundCost($unitCost);

        $restock = Restock::create([
            'product_id'  => $product->id,
            'user_id'     => $userId,
            'qty'         => $qty,
            'unit_cost'   => $unitCost,
            'supplier'    => $supplier,
            'cost_before' => $costBefore,
            'cost_after'  => $newCost,
            'note'        => $note,
            'received_at' => $receivedAt ?? now(),
        ]);

        // Create FIFO batch
        StockBatch::create([
            'product_id'   => $product->id,
            'restock_id'   => $restock->id,
            'qty_in'       => $qty,
            'qty_remaining'=> $qty,
            'unit_cost'    => $unitCost,
            'received_at'  => $receivedAt ?? now(),
        ]);

        // Update product stock and cost (direct query bypasses guarded protection)
        $newQty = $qtyBefore + $qty;
        Product::where('id', $product->id)->update([
            'stock_qty'    => $newQty,
            'current_cost' => $newCost,
        ]);

        // Refresh the model
        $product->refresh();

        // Write stock movement
        StockMovement::create([
            'product_id'     => $product->id,
            'user_id'        => $userId,
            'type'           => 'restock',
            'reference_type' => 'Restock',
            'reference_id'   => $restock->id,
            'qty_before'     => $qtyBefore,
            'qty_change'     => $qty,
            'qty_after'      => $newQty,
            'cost_before'    => $costBefore,
            'cost_after'     => $newCost,
            'note'           => $note,
            'occurred_at'    => $receivedAt ?? now(),
        ]);

        return $restock;
    }

    /**
     * Kurangi stok satu BAHAN karena penjualan (dipanggil SaleService per baris menu/add-on).
     * Mengembalikan nilai HPP (desimal) untuk qty tersebut. Aturan boleh/tidaknya menjual
     * (stok bahan ≤ 0 diblokir; stok kurang diberi peringatan) ditegakkan di SaleService.
     * Harus dipanggil di dalam DB::transaction() dengan baris bahan sudah dikunci.
     */
    public function consumeIngredient(Product $ingredient, float $qty, int $userId, Transaction $transaction, string $note): float
    {
        $method     = $this->hpp->getMethod();
        $costBefore = $ingredient->current_cost;
        $qtyBefore  = $ingredient->stock_qty;
        $newQty     = round($qtyBefore - $qty, 3);
        if ($newQty < 0) {
            // Pengaman terakhir: SaleService sudah memeriksa kecukupan stok sebelum memotong.
            throw ValidationException::withMessages(['items' => ["Stok bahan {$ingredient->name} tidak cukup."]]);
        }

        if ($method === 'fifo') {
            $cogs    = $this->hpp->consumeFifo($ingredient, $qty);
            $newCost = $this->hpp->recalcCurrentCostFromBatches($ingredient);
        } else {
            // Rata-rata tertimbang: HPP tidak berubah saat penjualan. Batch tetap dikurangi
            // agar sisa batch selalu = stok (konsisten bila metode diganti ke FIFO).
            $this->hpp->consumeFifo($ingredient, $qty);
            $cogs    = $qty * $costBefore;
            $newCost = $costBefore;
        }

        Product::where('id', $ingredient->id)->update(['stock_qty' => $newQty, 'current_cost' => $newCost]);
        $ingredient->stock_qty    = $newQty;   // jaga model tetap mutakhir untuk baris berikutnya
        $ingredient->current_cost = $newCost;

        StockMovement::create([
            'product_id'     => $ingredient->id,
            'user_id'        => $userId,
            'type'           => 'sale',
            'reference_type' => 'Transaction',
            'reference_id'   => $transaction->id,
            'qty_before'     => $qtyBefore,
            'qty_change'     => -$qty,
            'qty_after'      => $newQty,
            'cost_before'    => $costBefore,
            'cost_after'     => $newCost,
            'note'           => mb_substr($note, 0, 255),
            'occurred_at'    => $transaction->occurred_at,
        ]);

        return $cogs;
    }

    /**
     * Apply opname adjustment for a locked session.
     * $difference = physical_qty - system_qty (snapshot saat sesi dibuat).
     * Selisih diterapkan ke stok TERKINI agar penjualan setelah snapshot tidak hilang,
     * dan batch FIFO ikut disesuaikan supaya sisa batch = stok produk.
     * Must be called inside a DB::transaction() with product locked.
     */
    public function applyOpnameAdjustment(
        Product $product,
        float   $difference,
        int     $sessionId,
        int     $userId,
        ?string $note
    ): void {
        $qtyBefore  = (float) $product->stock_qty;
        // Stok bisa minus karena penjualan dengan bahan kurang; hasil opname tidak boleh minus.
        $newQty     = round(max(0, $qtyBefore + $difference), 3);
        $qtyChange  = $newQty - $qtyBefore;
        $costBefore = $product->current_cost;

        // Sesuaikan batch FIFO
        if ($qtyChange < 0) {
            $this->hpp->consumeFifo($product, abs($qtyChange));
        } elseif ($qtyChange > 0) {
            StockBatch::create([
                'product_id'    => $product->id,
                'restock_id'    => null,
                'qty_in'        => $qtyChange,
                'qty_remaining' => $qtyChange,
                'unit_cost'     => $costBefore,
                'received_at'   => now(),
            ]);
        }

        Product::where('id', $product->id)->update([
            'stock_qty' => $newQty,
            // HPP does not change on opname
        ]);

        StockMovement::create([
            'product_id'     => $product->id,
            'user_id'        => $userId,
            'type'           => 'opname',
            'reference_type' => 'OpnameSession',
            'reference_id'   => $sessionId,
            'qty_before'     => $qtyBefore,
            'qty_change'     => $qtyChange,
            'qty_after'      => $newQty,
            'cost_before'    => $costBefore,
            'cost_after'     => $costBefore,
            'note'           => $note ?? 'Penyesuaian stock opname',
            'occurred_at'    => now(),
        ]);
    }

    /**
     * Calculate total inventory asset value = sum(stock_qty * current_cost) for all active products.
     */
    public function getTotalInventoryValue(): int
    {
        // Hanya bahan yang memiliki stok; stok minus tidak dihitung sebagai aset.
        return (int) round(Product::bahan()->where('is_active', true)
            ->get()
            ->sum(fn($p) => max(0, $p->stock_qty) * $p->current_cost));
    }

    /**
     * Generate the next daily invoice number: TRX-MMDD-XXXX.
     * Example: TRX-1102-0001 for the first transaction on Nov 2.
     * Must be called inside a transaction to prevent race conditions.
     */
    public function generateInvoiceNo(\Carbon\Carbon $occurredAt): string
    {
        $prefix = 'TRX-' . $occurredAt->format('md') . '-';
        $latest = Transaction::where('invoice_no', 'like', $prefix . '%')
            ->lockForUpdate()
            ->orderByDesc('invoice_no')
            ->value('invoice_no');

        $nextSeq = $latest ? ((int) substr($latest, strlen($prefix))) + 1 : 1;

        return $prefix . str_pad((string) $nextSeq, 4, '0', STR_PAD_LEFT);
    }
}
