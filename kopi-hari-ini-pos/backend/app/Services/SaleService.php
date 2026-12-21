<?php

namespace App\Services;

use App\Models\Product;
use App\Models\Setting;
use App\Models\Transaction;
use App\Models\TransactionItem;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Pencatatan penjualan berbasis resep (dipakai checkout online & sinkron offline).
 *
 * Setiap baris menu/add-on memotong stok BAHAN sesuai versi resep yang berlaku saat itu.
 * HPP baris = Σ (takaran × qty × HPP bahan), dibulatkan ke rupiah per baris; versi resep
 * disimpan di baris transaksi sehingga riwayat HPP tidak berubah walau resep diganti.
 *
 * Aturan stok bahan: stok bahan TIDAK BOLEH minus. Bila ada bahan yang kurang dari kebutuhan
 * seluruh keranjang (menu + add-on), transaksi ditolak – baik online maupun saat sinkron offline
 * (transaksi offline yang gagal tetap di antrean perangkat untuk "Coba lagi" setelah restock, atau
 * "Batalkan" dengan alasan).
 */
class SaleService
{
    public function __construct(private StockService $stock) {}

    /**
     * @param array $data validated: payment_method, paid_amount, table_label?, client_uuid?, items[{product_id, qty, addons?[{product_id, qty?}]}]
     * @return array{0: Transaction, 1: string[]}
     */
    public function create(array $data, Carbon $occurredAt, int $userId, bool $offline): array
    {
        $taxPercent = (float) Setting::getValue('tax_percent', 10);

        return DB::transaction(function () use ($data, $occurredAt, $userId, $offline, $taxPercent) {
            // 1. Produk jual + resep aktif
            $ids = collect($data['items'])->flatMap(fn($i) => array_merge(
                [(int) $i['product_id']],
                collect($i['addons'] ?? [])->pluck('product_id')->map(fn($v) => (int) $v)->all()
            ))->unique();
            $sellables = Product::with('activeRecipe.items')->whereIn('id', $ids)->get()->keyBy('id');

            // 2. Susun baris: menu, lalu add-on miliknya
            $lines = [];
            foreach ($data['items'] as $idx => $item) {
                $menu = $sellables->get((int) $item['product_id']);
                $qty  = (float) $item['qty'];
                $this->assertSellable($menu, Product::TYPE_MENU, "items.$idx.product_id");
                $this->assertWholeQty($menu, $qty);
                $parent = count($lines);
                $lines[] = ['product' => $menu, 'qty' => $qty, 'parent' => null];
                foreach ($item['addons'] ?? [] as $a => $addonRow) {
                    $addon = $sellables->get((int) $addonRow['product_id']);
                    $this->assertSellable($addon, Product::TYPE_ADDON, "items.$idx.addons.$a.product_id");
                    $perUnit = (float) ($addonRow['qty'] ?? 1);
                    $this->assertWholeQty($addon, $perUnit);
                    $lines[] = ['product' => $addon, 'qty' => $qty * $perUnit, 'parent' => $parent];
                }
            }

            // 3. Kebutuhan bahan total
            $needs = [];
            $usedBy = [];
            foreach ($lines as $line) {
                foreach ($line['product']->activeRecipe->items as $ri) {
                    $needs[$ri->ingredient_id] = ($needs[$ri->ingredient_id] ?? 0) + $line['qty'] * $ri->qty;
                    $usedBy[$ri->ingredient_id][$line['product']->name] = true;
                }
            }

            // 4. Kunci bahan (urut id agar tidak deadlock) lalu tegakkan aturan stok
            $ingredients = Product::whereIn('id', array_keys($needs))->orderBy('id')->lockForUpdate()->get()->keyBy('id');
            $warnings = [];
            foreach ($needs as $ingId => $need) {
                $ing   = $ingredients->get($ingId);
                $menus = implode(', ', array_keys($usedBy[$ingId]));
                $stock = $ing->is_active ? max(0.0, (float) $ing->stock_qty) : 0.0;
                if ($stock + 1e-9 < $need) {
                    $msg = $stock <= 0
                        ? "Bahan {$ing->name} habis. {$menus} tidak dapat dijual sebelum bahan di-restock."
                        : "Stok bahan {$ing->name} tidak cukup untuk {$menus}: dibutuhkan " . $this->q($need) . " {$ing->unit}, tersisa "
                          . $this->q($stock) . " {$ing->unit}. Kurangi jumlah pesanan atau restock bahan.";
                    throw ValidationException::withMessages(['items' => [$msg]]);
                }
            }

            // 5. Transaksi + baris + potong bahan
            $invoiceNo   = $this->stock->generateInvoiceNo($occurredAt);
            $transaction = Transaction::create([
                'invoice_no'     => $invoiceNo,
                'client_uuid'    => $data['client_uuid'] ?? null,
                'user_id'        => $userId,
                'table_label'    => $data['table_label'] ?? null,
                'subtotal'       => 0, 'tax_amount' => 0, 'total' => 0,
                'payment_method' => $data['payment_method'],
                'paid_amount'    => $data['paid_amount'],
                'change_amount'  => 0, 'total_cogs' => 0, 'gross_profit' => 0,
                'is_offline'     => $offline,
                'occurred_at'    => $occurredAt,
                'synced_at'      => $offline ? now() : null,
            ]);

            $subtotal = 0;
            $totalCogs = 0;
            $itemIds = [];
            foreach ($lines as $i => $line) {
                $product = $line['product'];
                $recipe  = $product->activeRecipe;
                $cogs    = 0.0;
                $label   = $line['parent'] === null ? $product->name : "{$product->name} (add-on {$lines[$line['parent']]['product']->name})";
                foreach ($recipe->items as $ri) {
                    $cogs += $this->stock->consumeIngredient(
                        $ingredients->get($ri->ingredient_id),
                        round($line['qty'] * $ri->qty, 3),
                        $userId,
                        $transaction,
                        "Penjualan {$invoiceNo}: {$label} ×" . $this->q($line['qty'])
                    );
                }
                $lineCogs  = (int) round($cogs);
                $lineTotal = (int) round($product->selling_price * $line['qty']);
                $row = TransactionItem::create([
                    'transaction_id'    => $transaction->id,
                    'product_id'        => $product->id,
                    'item_type'         => $product->type,
                    'parent_item_id'    => $line['parent'] === null ? null : $itemIds[$line['parent']],
                    'recipe_version_id' => $recipe->id,
                    'product_name'      => $product->name,
                    'qty'               => $line['qty'],
                    'unit_price'        => $product->selling_price,
                    'unit_cost'         => $line['qty'] > 0 ? (int) round($cogs / $line['qty']) : 0,
                    'line_total'        => $lineTotal,
                    'line_cogs'         => $lineCogs,
                    'line_profit'       => $lineTotal - $lineCogs,
                ]);
                $itemIds[$i] = $row->id;
                $subtotal  += $lineTotal;
                $totalCogs += $lineCogs;
            }

            $taxAmount = (int) round($subtotal * $taxPercent / 100);
            $total     = $subtotal + $taxAmount;
            $cash      = $data['payment_method'] === 'tunai';
            if ($cash && $data['paid_amount'] < $total) {
                throw ValidationException::withMessages(['paid_amount' => ['Uang diterima kurang dari total pembayaran.']]);
            }

            $transaction->update([
                'subtotal'      => $subtotal,
                'tax_amount'    => $taxAmount,
                'total'         => $total,
                'paid_amount'   => $cash ? $data['paid_amount'] : $total,   // non-tunai: nominal = total
                'change_amount' => $cash ? max(0, $data['paid_amount'] - $total) : 0,
                'total_cogs'    => $totalCogs,
                'gross_profit'  => $subtotal - $totalCogs,                   // pajak bukan laba
            ]);

            return [$transaction, array_values(array_unique($warnings))];
        });
    }

    private function assertSellable(?Product $p, string $type, string $field): void
    {
        $label = $type === Product::TYPE_MENU ? 'menu' : 'add-on';
        if (!$p || $p->type !== $type) {
            throw ValidationException::withMessages([$field => ["Item yang dipilih bukan {$label}."]]);
        }
        if (!$p->is_active) {
            throw ValidationException::withMessages(['items' => ["{$p->name} tidak aktif."]]);
        }
        if (!$p->activeRecipe || $p->activeRecipe->items->isEmpty()) {
            throw ValidationException::withMessages(['items' => ["Resep {$p->name} belum diatur, sehingga belum dapat dijual."]]);
        }
    }

    /** Menu & add-on dijual per porsi/pcs: qty harus bilangan bulat. */
    private function assertWholeQty(Product $p, float $qty): void
    {
        if (floor($qty) != $qty) {
            throw ValidationException::withMessages(['items' => ["Qty {$p->name} harus bilangan bulat."]]);
        }
    }

    private function q(float $v): string
    {
        return rtrim(rtrim(number_format($v, 3, ',', '.'), '0'), ',');
    }
}
