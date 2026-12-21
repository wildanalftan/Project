<?php

use App\Support\LegacyProductConverter;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Model resep (kesepakatan 19 Des 2026):
 * - products.type: bahan (stok gudang) | menu (dijual, stok dari resep) | addon (tambahan menu, punya resep)
 * - recipe_versions + recipe_items: resep berversi; versi lama tidak pernah diubah
 * - HPP bahan disimpan 4 desimal (mis. Rp18,5 per ml)
 * - transaction_items: tipe baris (menu/addon), induk add-on, versi resep yang dipakai
 * - Produk lama dikonversi menjadi bahan + menu dengan resep 1 : 1
 */
return new class extends Migration
{
    public function up(): void
    {
        $legacyIds = DB::table('products')->pluck('id')->all();

        Schema::table('products', function (Blueprint $table) {
            $table->string('type', 10)->default('bahan')->after('id');
            $table->index('type');
        });

        // category_id boleh kosong untuk bahan & add-on
        Schema::table('products', function (Blueprint $table) {
            $table->dropForeign(['category_id']);
        });
        Schema::table('products', function (Blueprint $table) {
            $table->unsignedBigInteger('category_id')->nullable()->change();
            $table->decimal('current_cost', 15, 4)->default(0)->change();
        });
        Schema::table('products', function (Blueprint $table) {
            $table->foreign('category_id')->references('id')->on('categories')->restrictOnDelete();
        });

        Schema::table('restocks', function (Blueprint $table) {
            $table->decimal('unit_cost', 15, 4)->change();
            $table->decimal('cost_before', 15, 4)->change();
            $table->decimal('cost_after', 15, 4)->change();
        });
        Schema::table('stock_batches', function (Blueprint $table) {
            $table->decimal('unit_cost', 15, 4)->change();
        });
        Schema::table('stock_movements', function (Blueprint $table) {
            $table->decimal('cost_before', 15, 4)->change();
            $table->decimal('cost_after', 15, 4)->change();
        });

        Schema::create('recipe_versions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('product_id')->constrained('products')->cascadeOnDelete();
            $table->unsignedInteger('version');
            $table->string('note', 255)->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->unique(['product_id', 'version']);
        });

        Schema::create('recipe_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('recipe_version_id')->constrained('recipe_versions')->cascadeOnDelete();
            $table->foreignId('ingredient_id')->constrained('products')->restrictOnDelete();
            $table->decimal('qty', 12, 3);
            $table->timestamps();
            $table->unique(['recipe_version_id', 'ingredient_id']);
        });

        Schema::table('transaction_items', function (Blueprint $table) {
            $table->string('item_type', 10)->default('menu')->after('product_id');
            $table->unsignedBigInteger('parent_item_id')->nullable()->after('item_type');
            $table->unsignedBigInteger('recipe_version_id')->nullable()->after('parent_item_id');
            $table->index('parent_item_id');
        });

        // MariaDB lama (XAMPP) dapat memberi ON UPDATE pada kolom TIMESTAMP saat tabel diubah;
        // pastikan kolom waktu bisnis tetap bersih (lihat migrasi 2026_12_18_110000).
        $driver = DB::getDriverName();
        if (in_array($driver, ['mysql', 'mariadb'], true)) {
            foreach (['stock_batches' => 'received_at', 'restocks' => 'received_at', 'stock_movements' => 'occurred_at'] as $t => $c) {
                DB::statement("ALTER TABLE `$t` MODIFY `$c` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP");
            }
        }

        if ($legacyIds) {
            LegacyProductConverter::convert($legacyIds);
        }
    }

    public function down(): void
    {
        // Konversi data tidak dibalik otomatis (bahan & riwayat stok sudah dipindah).
        Schema::table('transaction_items', function (Blueprint $table) {
            $table->dropIndex(['parent_item_id']);
            $table->dropColumn(['item_type', 'parent_item_id', 'recipe_version_id']);
        });
        Schema::dropIfExists('recipe_items');
        Schema::dropIfExists('recipe_versions');
        Schema::table('products', function (Blueprint $table) {
            $table->dropIndex(['type']);
            $table->dropColumn('type');
        });
    }
};
