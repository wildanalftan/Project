<?php

namespace App\Services;

use App\Models\Product;
use App\Models\Setting;
use App\Models\StockBatch;

/**
 * Perhitungan HPP bahan.
 * HPP per satuan bahan disimpan 4 desimal (mis. Rp18,5/ml) agar bahan bersatuan kecil
 * (gram/ml) tidak kehilangan presisi. Nilai uang transaksi tetap dibulatkan ke rupiah per baris.
 */
class HppService
{
    public const COST_DECIMALS = 4;

    public function getMethod(): string
    {
        return Setting::getValue('hpp_method', 'weighted_average');
    }

    public static function roundCost(float $value): float
    {
        return round($value, self::COST_DECIMALS);
    }

    /**
     * Rata-rata tertimbang: ((Q_lama × C_lama) + (Q_masuk × C_masuk)) / (Q_lama + Q_masuk).
     * Bila stok lama ≤ 0, HPP baru = harga beli masuk.
     */
    public function calculateWeightedAverage(float $qtyOld, float $costOld, float $qtyIn, float $costIn): float
    {
        if ($qtyOld <= 0) {
            return self::roundCost($costIn);
        }
        $totalQty = $qtyOld + $qtyIn;
        return self::roundCost((($qtyOld * $costOld) + ($qtyIn * $costIn)) / $totalQty);
    }

    /** Pratinjau HPP baru tanpa menyimpan – untuk /restocks/preview. */
    public function previewRestockCost(Product $product, float $qtyIn, float $costIn): array
    {
        $newCost = $this->calculateWeightedAverage($product->stock_qty, $product->current_cost, $qtyIn, $costIn);

        return [
            'method'       => $this->getMethod(),
            'unit'         => $product->unit,
            'unit_cost'    => self::roundCost($costIn),
            'cost_before'  => $product->current_cost,
            'cost_after'   => $newCost,
            'stock_before' => $product->stock_qty,
            'stock_after'  => $product->stock_qty + $qtyIn,
            'qty_after'    => $product->stock_qty + $qtyIn,
        ];
    }

    /**
     * Konsumsi batch FIFO (terlama dulu; tanggal sama → urutan masuk/id, DEF-27).
     * Mengembalikan nilai HPP (desimal) untuk qty yang dikonsumsi.
     * Bila batch habis (stok minus), sisa qty dinilai dengan harga batch terakhir.
     */
    public function consumeFifo(Product $product, float $qtyNeeded): float
    {
        $totalCogs = 0.0;
        $remaining = $qtyNeeded;

        $batches = StockBatch::where('product_id', $product->id)
            ->where('qty_remaining', '>', 0)
            ->orderBy('received_at')
            ->orderBy('id') // tie-breaker: restock pada detik/tanggal yang sama tetap urut masuk (DEF-27)
            ->lockForUpdate()
            ->get();

        foreach ($batches as $batch) {
            if ($remaining <= 0.0000001) {
                break;
            }
            $take = min($remaining, $batch->qty_remaining);
            $totalCogs += $take * $batch->unit_cost;
            $batch->qty_remaining = round($batch->qty_remaining - $take, 3);
            $batch->save();
            $remaining -= $take;
        }

        if ($remaining > 0.0000001) {
            $lastBatch = StockBatch::where('product_id', $product->id)
                ->orderByDesc('received_at')->orderByDesc('id')->first();
            $lastCost = $lastBatch ? $lastBatch->unit_cost : $product->current_cost;
            $totalCogs += $remaining * $lastCost;
        }

        return $totalCogs;
    }

    /** HPP berjalan = rata-rata tertimbang sisa batch FIFO (untuk nilai aset). */
    public function recalcCurrentCostFromBatches(Product $product): float
    {
        $batches = StockBatch::where('product_id', $product->id)->where('qty_remaining', '>', 0)->get();
        $totalQty = $batches->sum('qty_remaining');
        if ($totalQty <= 0) {
            return $product->current_cost;
        }
        return self::roundCost($batches->sum(fn($b) => $b->qty_remaining * $b->unit_cost) / $totalQty);
    }
}
