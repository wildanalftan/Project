<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

/**
 * Mengubah produk model lama (satu baris = barang jual sekaligus barang stok) menjadi
 * model resep: 1 bahan (stok, HPP, riwayat) + 1 menu (dijual) dengan resep 1 : 1.
 *
 * - Stok, HPP, batch FIFO, restock, riwayat stok, dan item opname dipindah ke bahan.
 * - Menu mempertahankan id lama sehingga riwayat transaksi tetap menunjuk ke menu.
 * - Dipakai oleh migrasi 2026_12_19_100000 dan DatabaseSeeder (data demo).
 *
 * Hanya memakai query builder agar aman dijalankan di dalam migrasi.
 */
class LegacyProductConverter
{
    /** @param int[] $productIds */
    public static function convert(array $productIds, ?int $userId = null): int
    {
        $converted = 0;
        foreach (array_chunk($productIds, 200) as $chunk) {
            foreach (DB::table('products')->whereIn('id', $chunk)->get() as $p) {
                DB::transaction(function () use ($p, $userId) {
                    $now = now();
                    $sku = self::uniqueSku('BHN-' . substr($p->sku, 0, 26));

                    $bahanId = DB::table('products')->insertGetId([
                        'type'                => 'bahan',
                        'category_id'         => null,
                        'sku'                 => $sku,
                        'name'                => $p->name,
                        'unit'                => $p->unit,
                        'selling_price'       => 0,
                        'current_cost'        => $p->current_cost,
                        'stock_qty'           => $p->stock_qty,
                        'low_stock_threshold' => $p->low_stock_threshold,
                        'is_active'           => $p->is_active,
                        'created_at'          => $now,
                        'updated_at'          => $now,
                    ]);

                    foreach (['restocks', 'stock_batches', 'stock_movements', 'opname_items'] as $table) {
                        DB::table($table)->where('product_id', $p->id)->update(['product_id' => $bahanId]);
                    }

                    DB::table('products')->where('id', $p->id)->update([
                        'type'                => 'menu',
                        'stock_qty'           => 0,
                        'current_cost'        => 0,
                        'low_stock_threshold' => 0,
                        'updated_at'          => $now,
                    ]);

                    $versionId = DB::table('recipe_versions')->insertGetId([
                        'product_id' => $p->id,
                        'version'    => 1,
                        'note'       => 'Konversi otomatis: barang jadi 1 : 1',
                        'created_by' => $userId,
                        'created_at' => $p->created_at ?? $now,
                        'updated_at' => $now,
                    ]);
                    DB::table('recipe_items')->insert([
                        'recipe_version_id' => $versionId,
                        'ingredient_id'     => $bahanId,
                        'qty'               => 1,
                        'created_at'        => $now,
                        'updated_at'        => $now,
                    ]);

                    DB::table('transaction_items')->where('product_id', $p->id)->whereNull('recipe_version_id')
                        ->update(['recipe_version_id' => $versionId, 'item_type' => 'menu']);
                });
                $converted++;
            }
        }
        return $converted;
    }

    private static function uniqueSku(string $base): string
    {
        $sku = $base;
        $i = 2;
        while (DB::table('products')->where('sku', $sku)->exists()) {
            $suffix = '-' . $i++;
            $sku = substr($base, 0, 30 - strlen($suffix)) . $suffix;
        }
        return $sku;
    }
}
