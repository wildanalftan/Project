<?php

namespace App\Services;

use App\Models\Product;
use App\Models\RecipeVersion;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Resep menu & add-on.
 *
 * Aturan ketersediaan (stok bahan tidak boleh minus):
 *  - Porsi tersedia = min(stok bahan / takaran), dibulatkan ke bawah.
 *  - Porsi 0 (ada bahan yang kurang dari takaran, habis, atau nonaktif) → "habis", menu TIDAK boleh dijual.
 *  - Porsi ≤ LOW_PORTIONS → "menipis".
 */
class RecipeService
{
    public const LOW_PORTIONS = 5;

    public function versionCost(?RecipeVersion $version): float
    {
        if (!$version) {
            return 0.0;
        }
        return HppService::roundCost($version->items->sum(fn($i) => $i->qty * ($i->ingredient?->current_cost ?? 0)));
    }

    /**
     * @return array{status:string, portions:int|null, limiting:?string, warnings:array}
     */
    public function availability(?RecipeVersion $version): array
    {
        if (!$version || $version->items->isEmpty()) {
            return ['status' => 'habis', 'portions' => 0, 'limiting' => null, 'warnings' => ['Resep belum diatur.']];
        }
        $portions = null;
        $limiting = null;
        foreach ($version->items as $item) {
            $ing = $item->ingredient;
            $p = (!$ing || !$ing->is_active || $ing->stock_qty <= 0)
                ? 0
                : (int) floor(($ing->stock_qty + 1e-9) / $item->qty);
            if ($portions === null || $p < $portions) {
                $portions = $p;
                $limiting = $ing?->name;
            }
        }
        if ($portions <= 0) {
            return ['status' => 'habis', 'portions' => 0, 'limiting' => $limiting,
                    'warnings' => ["Stok bahan {$limiting} tidak cukup untuk 1 porsi."]];
        }
        $status = $portions <= self::LOW_PORTIONS ? 'menipis' : 'aman';
        return ['status' => $status, 'portions' => $portions, 'limiting' => $limiting, 'warnings' => []];
    }

    /** Resep untuk layar kasir: takaran & stok bahan (tanpa HPP) agar keranjang tidak melebihi stok. */
    public function posRecipe(?RecipeVersion $version): array
    {
        if (!$version) {
            return [];
        }
        return $version->items->map(fn($i) => [
            'ingredient_id' => $i->ingredient_id,
            'name'          => $i->ingredient?->name,
            'unit'          => $i->ingredient?->unit,
            'qty'           => (float) $i->qty,
            'stock'         => $i->ingredient && $i->ingredient->is_active ? max(0.0, (float) $i->ingredient->stock_qty) : 0.0,
        ])->values()->all();
    }

    /**
     * Simpan resep sebagai VERSI BARU (versi lama tidak diubah).
     * @param array<int, array{ingredient_id:int, qty:float}> $items
     */
    public function saveVersion(Product $product, array $items, ?string $note, ?int $userId): RecipeVersion
    {
        if (!$product->isSellable()) {
            throw ValidationException::withMessages(['product' => ['Resep hanya untuk menu atau add-on.']]);
        }
        $ids = collect($items)->pluck('ingredient_id');
        if ($ids->count() !== $ids->unique()->count()) {
            throw ValidationException::withMessages(['items' => ['Bahan yang sama tidak boleh muncul dua kali dalam satu resep.']]);
        }
        $ingredients = Product::whereIn('id', $ids)->get()->keyBy('id');
        foreach ($items as $i => $row) {
            $ing = $ingredients->get($row['ingredient_id']);
            if (!$ing || !$ing->isBahan()) {
                throw ValidationException::withMessages(["items.$i.ingredient_id" => ['Komponen resep harus berupa bahan baku.']]);
            }
        }

        return DB::transaction(function () use ($product, $items, $note, $userId) {
            $next = (int) RecipeVersion::where('product_id', $product->id)->lockForUpdate()->max('version') + 1;
            $version = RecipeVersion::create([
                'product_id' => $product->id,
                'version'    => $next,
                'note'       => $note,
                'created_by' => $userId,
            ]);
            foreach ($items as $row) {
                $version->items()->create(['ingredient_id' => $row['ingredient_id'], 'qty' => round((float) $row['qty'], 3)]);
            }
            return $version->load('items.ingredient', 'creator');
        });
    }

    public function formatVersion(RecipeVersion $v): array
    {
        return [
            'id'         => $v->id,
            'version'    => $v->version,
            'note'       => $v->note,
            'created_by' => $v->creator?->name,
            'created_at' => $v->created_at,
            'hpp_now'    => $this->versionCost($v),
            'items'      => $v->items->map(fn($i) => [
                'ingredient_id'   => $i->ingredient_id,
                'ingredient_name' => $i->ingredient?->name,
                'ingredient_sku'  => $i->ingredient?->sku,
                'unit'            => $i->ingredient?->unit,
                'qty'             => $i->qty,
                'unit_cost'       => $i->ingredient?->current_cost,
                'line_cost'       => HppService::roundCost($i->qty * ($i->ingredient?->current_cost ?? 0)),
                'stock_qty'       => $i->ingredient?->stock_qty,
            ])->values(),
        ];
    }

    private function fmtQty(float $q): string
    {
        return rtrim(rtrim(number_format($q, 3, ',', '.'), '0'), ',');
    }
}
