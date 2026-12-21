<?php

namespace Database\Seeders;

use App\Models\Product;
use App\Models\User;
use App\Services\RecipeService;
use App\Services\StockService;
use App\Support\LegacyProductConverter;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/**
 * Menyesuaikan data demo ke model resep:
 *  1. Bahan baku demo yang tidak pernah dijual (KHI-B00x) menjadi bahan murni.
 *  2. Produk demo lainnya dikonversi menjadi bahan + menu dengan resep 1 : 1 (versi 1).
 *  3. Contoh resep racikan nyata (versi 2) untuk beberapa menu kopi + dua add-on,
 *     sehingga riwayat versi dan pemotongan bahan per takaran dapat didemokan.
 */
class DemoRecipeSeeder extends Seeder
{
    public function run(): void
    {
        $admin  = User::where('role', 'admin')->first();
        $stock  = app(StockService::class);
        $recipe = app(RecipeService::class);

        // 1. Bahan baku murni
        $rawSkus = Product::whereIn('sku', ['KHI-B001', 'KHI-B002', 'KHI-B003'])
            ->whereNotIn('id', DB::table('transaction_items')->select('product_id'))->pluck('id');
        Product::whereIn('id', $rawSkus)->update(['type' => Product::TYPE_BAHAN, 'category_id' => null, 'selling_price' => 0]);

        // 2. Produk demo lain → bahan + menu 1 : 1
        $legacy = Product::where('type', Product::TYPE_BAHAN)->whereNotIn('id', $rawSkus)->where('selling_price', '>', 0)->pluck('id')->all();
        LegacyProductConverter::convert($legacy, $admin?->id);

        // 3. Bahan bersatuan dasar + resep racikan
        $mk = function (string $sku, string $name, string $unit, float $qty, float $cost, float $threshold) use ($stock, $admin) {
            $p = Product::firstOrCreate(['sku' => $sku], [
                'type' => Product::TYPE_BAHAN, 'name' => $name, 'unit' => $unit, 'selling_price' => 0,
                'low_stock_threshold' => $threshold, 'is_active' => true,
            ]);
            if ($p->wasRecentlyCreated) {
                $stock->recordRestock($p->refresh(), $qty, $cost, 'Pemasok demo', 'Stok awal demo', $admin->id);
            }
            return $p->refresh();
        };
        $kopi = $mk('BHN-KOPI-G', 'Biji Kopi Espresso Blend', 'g', 5000, 220, 1000);
        $susu = $mk('BHN-SUSU-ML', 'Susu Segar', 'ml', 12000, 20, 3000);
        $aren = $mk('BHN-AREN-ML', 'Sirup Gula Aren', 'ml', 3000, 32.5, 500);
        $cup  = $mk('BHN-CUP-16', 'Cup 16 oz + tutup', 'pcs', 500, 900, 100);

        $racikan = [
            'Americano'           => [[$kopi, 18], [$cup, 1]],
            'Latte'               => [[$kopi, 18], [$susu, 150], [$cup, 1]],
            'Cappuccino'          => [[$kopi, 18], [$susu, 120], [$cup, 1]],
            'Kopi Susu Gula Aren' => [[$kopi, 18], [$susu, 120], [$aren, 20], [$cup, 1]],
        ];
        foreach ($racikan as $menuName => $rows) {
            $menu = Product::where('type', Product::TYPE_MENU)->where('name', $menuName)->first();
            if (!$menu) {
                continue;
            }
            // Bahan 1 : 1 hasil konversi tidak dipakai lagi oleh resep baru
            $old = $menu->activeRecipe()->with('items')->first();
            $recipe->saveVersion($menu, array_map(fn($r) => ['ingredient_id' => $r[0]->id, 'qty' => $r[1]], $rows),
                'Resep racikan (demo): takaran per porsi', $admin?->id);
            if ($old) {
                Product::whereIn('id', $old->items->pluck('ingredient_id'))->update(['is_active' => false]);
            }
        }

        foreach ([['ADD-SHOT', 'Extra Shot', 5000, [[$kopi, 18]]], ['ADD-AREN', 'Extra Gula Aren', 3000, [[$aren, 15]]]] as [$sku, $name, $price, $rows]) {
            $addon = Product::firstOrCreate(['sku' => $sku], [
                'type' => Product::TYPE_ADDON, 'name' => $name, 'unit' => 'pcs', 'selling_price' => $price,
                'low_stock_threshold' => 0, 'is_active' => true,
            ]);
            if ($addon->wasRecentlyCreated) {
                $recipe->saveVersion($addon, array_map(fn($r) => ['ingredient_id' => $r[0]->id, 'qty' => $r[1]], $rows), 'Resep add-on (demo)', $admin?->id);
            }
        }
    }
}
