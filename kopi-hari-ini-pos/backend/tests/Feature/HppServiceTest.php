<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Product;
use App\Models\Setting;
use App\Models\StockBatch;
use App\Models\StockMovement;
use App\Models\User;
use App\Services\HppService;
use App\Services\StockService;
use App\Support\LegacyProductConverter;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\Test;
use Tests\TestCase;

/**
 * HPP, stok bahan, resep berversi, add-on, dan aturan penjualan (kesepakatan 19 Des 2026).
 */
class HppServiceTest extends TestCase
{
    use RefreshDatabase;

    private HppService $hpp;
    private User $admin;
    private User $kasir;
    private User $manajer;

    protected function setUp(): void
    {
        parent::setUp();
        $this->hpp = new HppService();
        Setting::setValue('hpp_method', 'weighted_average');
        Setting::setValue('tax_percent', 10);
        $this->admin   = User::factory()->create(['role' => 'admin']);
        $this->kasir   = User::factory()->create(['role' => 'kasir']);
        $this->manajer = User::factory()->create(['role' => 'manajer']);
    }

    // ─── Helper ──────────────────────────────────────────────────────────────

    private function bahan(string $name, string $unit, float $stock, float $cost, float $threshold = 0): Product
    {
        $res = $this->actingAs($this->admin, 'sanctum')->postJson('/api/products', [
            'type' => 'bahan', 'sku' => 'B-' . strtoupper(Str::random(6)), 'name' => $name, 'unit' => $unit,
            'low_stock_threshold' => $threshold, 'initial_stock' => $stock, 'initial_cost' => $cost,
        ])->assertCreated();
        return Product::find($res->json('data.id'));
    }

    /** @param array<int, array{0: Product, 1: float}> $recipe */
    private function menu(string $name, int $price, array $recipe, string $type = 'menu'): Product
    {
        $res = $this->actingAs($this->admin, 'sanctum')->postJson('/api/products', [
            'type' => $type, 'category_id' => $type === 'menu' ? Category::factory()->create()->id : null,
            'sku' => 'M-' . strtoupper(Str::random(6)), 'name' => $name, 'selling_price' => $price,
            'recipe' => array_map(fn($r) => ['ingredient_id' => $r[0]->id, 'qty' => $r[1]], $recipe),
        ])->assertCreated();
        return Product::find($res->json('data.id'));
    }

    private function sell(Product $menu, int $qty = 1, array $addons = [], string $method = 'tunai', ?User $as = null)
    {
        return $this->actingAs($as ?? $this->kasir, 'sanctum')->postJson('/api/transactions', [
            'client_uuid' => (string) Str::uuid(), 'payment_method' => $method, 'paid_amount' => 10000000,
            'items' => [['product_id' => $menu->id, 'qty' => $qty,
                         'addons' => array_map(fn($a) => ['product_id' => $a->id], $addons)]],
        ]);
    }

    private function items(int $txId): array
    {
        return $this->actingAs($this->manajer, 'sanctum')->getJson("/api/transactions/{$txId}")->json('data.items');
    }

    // ─── Rumus HPP ───────────────────────────────────────────────────────────

    #[Test]
    public function weighted_average_from_zero_stock_equals_incoming_cost(): void
    {
        $this->assertEquals(14200, $this->hpp->calculateWeightedAverage(0, 14800, 20, 14200));
    }

    #[Test]
    public function weighted_average_with_existing_stock_uses_formula(): void
    {
        // ((10 × 15.400) + (20 × 14.200)) / 30 = 14.600
        $this->assertEquals(14600, $this->hpp->calculateWeightedAverage(10, 15400, 20, 14200));
    }

    #[Test]
    public function weighted_average_keeps_four_decimals_for_small_units(): void
    {
        // (1.000 ml × Rp20) + (1.000 ml × Rp18,5) / 2.000 = Rp19,25 per ml – tidak dibulatkan ke rupiah
        $this->assertEquals(19.25, $this->hpp->calculateWeightedAverage(1000, 20, 1000, 18.5));
        $this->assertEquals(10000.5, $this->hpp->calculateWeightedAverage(1, 10000, 1, 10001));
    }

    // ─── Restock bahan ───────────────────────────────────────────────────────

    #[Test]
    public function restock_updates_stock_cost_batch_and_movement(): void
    {
        $kopi = $this->bahan('Biji Kopi', 'g', 1000, 200);
        $this->actingAs($this->admin, 'sanctum')->postJson('/api/restocks', [
            'product_id' => $kopi->id, 'qty' => 1000, 'unit_cost' => 240, 'supplier' => 'Roastery',
        ])->assertCreated()->assertJsonPath('data.cost_before', 200)->assertJsonPath('data.cost_after', 220);

        $kopi->refresh();
        $this->assertEquals(2000, $kopi->stock_qty);
        $this->assertEquals(220, $kopi->current_cost);
        $this->assertEquals(2, StockBatch::where('product_id', $kopi->id)->count());
        $this->assertDatabaseHas('stock_movements', ['product_id' => $kopi->id, 'type' => 'restock', 'qty_after' => 2000]);
    }

    #[Test]
    public function restock_by_pack_converts_to_base_unit(): void
    {
        $susu = $this->bahan('Susu', 'ml', 0, 0);
        $this->actingAs($this->admin, 'sanctum')->postJson('/api/restocks/preview', [
            'product_id' => $susu->id, 'pack_count' => 2, 'pack_size' => 1000, 'pack_price' => 18500,
        ])->assertOk()->assertJsonPath('data.cost_after', 18.5)->assertJsonPath('data.stock_after', 2000);

        $this->postJson('/api/restocks', ['product_id' => $susu->id, 'pack_count' => 2, 'pack_size' => 1000, 'pack_price' => 18500])
            ->assertCreated()->assertJsonPath('data.qty', 2000)->assertJsonPath('data.unit_cost', 18.5);
        $this->assertStringContainsString('2 kemasan × 1.000 @ Rp18.500', StockMovement::where('product_id', $susu->id)->latest('id')->value('note'));
    }

    #[Test]
    public function menu_cannot_be_restocked(): void
    {
        $menu = $this->menu('Americano', 20000, [[$this->bahan('Kopi', 'g', 100, 200), 18]]);
        $this->actingAs($this->admin, 'sanctum')->postJson('/api/restocks', ['product_id' => $menu->id, 'qty' => 5, 'unit_cost' => 1000])
            ->assertStatus(422)->assertJsonValidationErrors('product_id');
    }

    // ─── Penjualan berbasis resep ────────────────────────────────────────────

    #[Test]
    public function checkout_deducts_each_ingredient_by_recipe(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $susu = $this->bahan('Susu', 'ml', 1000, 20);
        $cup  = $this->bahan('Cup', 'pcs', 50, 1000);
        $latte = $this->menu('Latte', 25000, [[$kopi, 25], [$susu, 100], [$cup, 1]]);

        $tx = $this->sell($latte, 2)->assertCreated()->assertJsonPath('warnings', [])->json('data');
        $this->assertSame(55000, $tx['total']);

        $this->assertEquals(950, $kopi->fresh()->stock_qty);
        $this->assertEquals(800, $susu->fresh()->stock_qty);
        $this->assertEquals(48, $cup->fresh()->stock_qty);
        $line = $this->items($tx['id'])[0];
        // HPP per porsi = 25×200 + 100×20 + 1×1.000 = 8.000
        $this->assertSame(16000, $line['line_cogs']);
        $this->assertSame(8000, $line['unit_cost']);
        $this->assertSame(34000, $line['line_profit']);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $kopi->id, 'type' => 'sale', 'qty_change' => -50]);
    }

    #[Test]
    public function checkout_persists_negative_profit_when_cost_exceeds_selling_price(): void
    {
        $mahal = $this->bahan('Bahan Mahal', 'pcs', 5, 100000);
        $menu  = $this->menu('Menu Rugi', 30000, [[$mahal, 1]]);
        $id = $this->sell($menu)->assertCreated()->json('data.id');
        $this->assertDatabaseHas('transactions', ['id' => $id, 'gross_profit' => -70000]);
    }

    #[Test]
    public function checkout_is_blocked_when_an_ingredient_is_out_of_stock(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $susu = $this->bahan('Susu', 'ml', 0, 0);
        $latte = $this->menu('Latte', 25000, [[$kopi, 25], [$susu, 100]]);

        $this->sell($latte)->assertStatus(422)->assertJsonFragment(['Bahan Susu habis. Latte tidak dapat dijual sebelum bahan di-restock.']);
        $this->assertEquals(1000, $kopi->fresh()->stock_qty); // tidak ada bahan yang terpotong
    }

    #[Test]
    public function checkout_is_rejected_when_cart_needs_more_than_ingredient_stock(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $susu = $this->bahan('Susu', 'ml', 250, 20);
        $latte = $this->menu('Latte', 25000, [[$kopi, 25], [$susu, 100]]);
        $shot  = $this->menu('Extra Susu', 3000, [[$susu, 60]], 'addon');

        // 3 porsi butuh 300 ml > 250 ml → ditolak, stok tidak berubah
        $this->sell($latte, 3)->assertStatus(422)
            ->assertJsonFragment(['Stok bahan Susu tidak cukup untuk Latte: dibutuhkan 300 ml, tersisa 250 ml. Kurangi jumlah pesanan atau restock bahan.']);
        $this->assertEquals(250, $susu->fresh()->stock_qty);

        // 2 porsi + add-on susu: 200 + 120 = 320 ml > 250 → add-on ikut dihitung
        $this->actingAs($this->kasir, 'sanctum')->postJson('/api/transactions', ['payment_method' => 'qris', 'paid_amount' => 0,
            'items' => [['product_id' => $latte->id, 'qty' => 2, 'addons' => [['product_id' => $shot->id]]]]])->assertStatus(422);

        // Tepat 2 porsi → boleh, stok habis tepat 0 (tidak pernah minus)
        $this->sell($latte, 2)->assertCreated()->assertJsonPath('warnings', []);
        $this->assertEquals(50, $susu->fresh()->stock_qty);
        $this->sell($latte, 1)->assertStatus(422);
        $this->assertGreaterThanOrEqual(0, $susu->fresh()->stock_qty);
        $this->assertSame(0, StockMovement::where('qty_after', '<', 0)->count());
    }

    #[Test]
    public function menu_without_recipe_cannot_be_sold(): void
    {
        $res = $this->actingAs($this->admin, 'sanctum')->postJson('/api/products', [
            'type' => 'menu', 'category_id' => Category::factory()->create()->id, 'sku' => 'M-NORECIPE', 'name' => 'Tanpa Resep', 'selling_price' => 10000,
        ])->assertCreated();
        $this->sell(Product::find($res->json('data.id')))->assertStatus(422)->assertJsonFragment(['Resep Tanpa Resep belum diatur, sehingga belum dapat dijual.']);
    }

    #[Test]
    public function addon_deducts_its_own_ingredients_and_is_linked_to_parent_line(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $americano = $this->menu('Americano', 20000, [[$kopi, 18]]);
        $shot = $this->menu('Extra Shot', 5000, [[$kopi, 18]], 'addon');

        $tx = $this->sell($americano, 2, [$shot])->assertCreated()->json('data');
        $this->assertSame(50000, $tx['subtotal']);                         // (20.000 + 5.000) × 2
        $this->assertEquals(1000 - 2 * 18 - 2 * 18, $kopi->fresh()->stock_qty);

        [$menuLine, $addonLine] = $this->items($tx['id']);
        $this->assertSame('menu', $menuLine['item_type']);
        $this->assertSame('addon', $addonLine['item_type']);
        $this->assertSame($menuLine['id'], $addonLine['parent_item_id']);
        $this->assertSame(7200, $addonLine['line_cogs']);                  // 2 × 18 g × Rp200
    }

    #[Test]
    public function addon_cannot_be_sold_as_menu_and_menu_cannot_be_addon(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $menu = $this->menu('Americano', 20000, [[$kopi, 18]]);
        $shot = $this->menu('Extra Shot', 5000, [[$kopi, 18]], 'addon');
        $this->sell($shot)->assertStatus(422);
        $this->sell($menu, 1, [$menu])->assertStatus(422);
    }

    // ─── Resep berversi ──────────────────────────────────────────────────────

    #[Test]
    public function recipe_change_creates_new_version_and_old_transactions_keep_their_hpp(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $menu = $this->menu('Americano', 20000, [[$kopi, 25]]);
        $tx1 = $this->sell($menu)->json('data.id');

        $this->actingAs($this->admin, 'sanctum')->postJson("/api/products/{$menu->id}/recipes", [
            'items' => [['ingredient_id' => $kopi->id, 'qty' => 18]], 'note' => 'Takaran diturunkan',
        ])->assertCreated()->assertJsonPath('data.version', 2)->assertJsonPath('data.hpp_now', 3600);
        $tx2 = $this->sell($menu)->json('data.id');

        $this->assertSame(5000, $this->items($tx1)[0]['line_cogs']);       // versi 1: 25 g
        $this->assertSame(3600, $this->items($tx2)[0]['line_cogs']);       // versi 2: 18 g
        $this->assertNotSame($this->items($tx1)[0]['recipe_version_id'], $this->items($tx2)[0]['recipe_version_id']);

        $history = $this->actingAs($this->manajer, 'sanctum')->getJson("/api/products/{$menu->id}/recipes")->assertOk()->json('data');
        $this->assertSame([2, 1], array_column($history, 'version'));
        $this->assertSame(25, (int) $history[1]['items'][0]['qty']);       // versi lama tidak berubah
        $this->actingAs($this->kasir, 'sanctum')->getJson("/api/products/{$menu->id}/recipes")->assertForbidden();
    }

    #[Test]
    public function recipe_accepts_only_ingredients_without_duplicates(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $menu = $this->menu('Americano', 20000, [[$kopi, 18]]);
        $other = $this->menu('Latte', 25000, [[$kopi, 18]]);
        $this->actingAs($this->admin, 'sanctum')->postJson("/api/products/{$menu->id}/recipes", ['items' => [['ingredient_id' => $other->id, 'qty' => 1]]])->assertStatus(422);
        $this->postJson("/api/products/{$menu->id}/recipes", ['items' => [['ingredient_id' => $kopi->id, 'qty' => 1], ['ingredient_id' => $kopi->id, 'qty' => 2]]])->assertStatus(422);
        $this->postJson("/api/products/{$kopi->id}/recipes", ['items' => [['ingredient_id' => $kopi->id, 'qty' => 1]]])->assertStatus(422);
    }

    #[Test]
    public function selling_price_must_exceed_recipe_hpp(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $menu = $this->menu('Americano', 20000, [[$kopi, 25]]); // HPP 5.000
        $this->actingAs($this->admin, 'sanctum')->putJson("/api/products/{$menu->id}", ['selling_price' => 5000])
            ->assertStatus(422)->assertJsonValidationErrors('selling_price');
        $this->putJson("/api/products/{$menu->id}", ['selling_price' => 18000])->assertOk()->assertJsonPath('data.margin_percent', 72.2);
    }

    #[Test]
    public function ingredient_unit_cannot_change_once_used_or_stocked(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $this->menu('Americano', 20000, [[$kopi, 18]]);
        $this->actingAs($this->admin, 'sanctum')->putJson("/api/products/{$kopi->id}", ['unit' => 'kg'])->assertStatus(422)->assertJsonValidationErrors('unit');
        $this->putJson("/api/products/{$kopi->id}", ['name' => 'Kopi Arabika'])->assertOk();
    }

    // ─── Ketersediaan di kasir ───────────────────────────────────────────────

    #[Test]
    public function pos_list_shows_availability_without_cost(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $susu = $this->bahan('Susu', 'ml', 250, 20);
        $gula = $this->bahan('Gula', 'g', 0, 0);
        $this->menu('Americano', 20000, [[$kopi, 18]]);                   // 55 porsi → aman
        $this->menu('Latte', 25000, [[$kopi, 18], [$susu, 100]]);         // 2 porsi → menipis
        $this->menu('Latte Jumbo', 30000, [[$kopi, 18], [$susu, 300]]);   // susu < 1 porsi → habis
        $this->menu('Kopi Manis', 20000, [[$kopi, 18], [$gula, 10]]);     // gula 0 → habis

        $rows = collect($this->actingAs($this->kasir, 'sanctum')->getJson('/api/products/pos')->assertOk()->json('data'))->keyBy('name');
        $this->assertSame(['aman', 55], [$rows['Americano']['stock_status'], $rows['Americano']['portions']]);
        $this->assertSame(['menipis', 2], [$rows['Latte']['stock_status'], $rows['Latte']['portions']]);
        $this->assertSame(['habis', 0, 'Susu'], [$rows['Latte Jumbo']['stock_status'], $rows['Latte Jumbo']['portions'], $rows['Latte Jumbo']['limiting']]);
        $this->assertEquals([['ingredient_id' => $kopi->id, 'name' => 'Kopi', 'unit' => 'g', 'qty' => 18, 'stock' => 1000], ['ingredient_id' => $susu->id, 'name' => 'Susu', 'unit' => 'ml', 'qty' => 100, 'stock' => 250]], $rows['Latte']['recipe']);
        $this->assertSame(['habis', 'Gula'], [$rows['Kopi Manis']['stock_status'], $rows['Kopi Manis']['limiting']]);
        $this->assertArrayNotHasKey('current_cost', $rows['Latte']);
        $this->assertArrayNotHasKey('hpp', $rows['Latte']);
        $this->assertFalse($rows->has('Kopi'));                            // bahan tidak tampil di kasir
    }

    // ─── FIFO, opname, offline ───────────────────────────────────────────────

    #[Test]
    public function fifo_consumes_oldest_batch_first_and_recalculates_cost(): void
    {
        Setting::setValue('hpp_method', 'fifo');
        $kopi = $this->bahan('Kopi', 'g', 100, 200);
        $this->actingAs($this->admin, 'sanctum')->postJson('/api/restocks', ['product_id' => $kopi->id, 'qty' => 100, 'unit_cost' => 300])->assertCreated();
        $menu = $this->menu('Espresso', 20000, [[$kopi, 30]]);

        $tx = $this->sell($menu, 4)->json('data.id');                      // 120 g: 100 @200 + 20 @300
        $this->assertSame(26000, $this->items($tx)[0]['line_cogs']);
        $this->assertEquals(300, $kopi->fresh()->current_cost);
    }

    #[Test]
    public function opname_snapshot_contains_only_ingredients_and_adjusts_stock(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $this->menu('Americano', 20000, [[$kopi, 18]]);
        $s = $this->actingAs($this->admin, 'sanctum')->postJson('/api/opname', [])->assertCreated()->json('data');
        $this->assertSame([$kopi->id], array_column($s['items'], 'product_id'));

        $this->putJson("/api/opname/{$s['id']}/items", ['items' => [['product_id' => $kopi->id, 'physical_qty' => 950, 'note' => 'Tumpah']]])->assertOk();
        $this->postJson("/api/opname/{$s['id']}/lock")->assertOk();
        $this->assertEquals(950, $kopi->fresh()->stock_qty);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $kopi->id, 'type' => 'opname', 'qty_change' => -50, 'note' => 'Tumpah']);
    }

    #[Test]
    public function offline_sync_rejects_when_ingredient_is_insufficient_and_detects_duplicates(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 40, 200);
        $menu = $this->menu('Americano', 20000, [[$kopi, 18]]);
        $uuid = (string) Str::uuid();
        $tx = fn($u, $qty) => ['client_uuid' => $u, 'occurred_at' => now()->subMinutes(5)->toIso8601String(),
            'payment_method' => 'qris', 'paid_amount' => 0, 'items' => [['product_id' => $menu->id, 'qty' => $qty]]];

        $res = $this->actingAs($this->kasir, 'sanctum')->postJson('/api/transactions/sync', ['transactions' => [$tx($uuid, 1), $tx((string) Str::uuid(), 2)]])
            ->assertOk()->assertJsonPath('data.0.status', 'accepted')->assertJsonPath('data.1.status', 'failed');
        $this->assertStringContainsString('Stok bahan Kopi tidak cukup', $res->json('data.1.reason'));
        $this->assertEquals(22, $kopi->fresh()->stock_qty);      // hanya transaksi pertama; stok tidak minus
        $this->postJson('/api/transactions/sync', ['transactions' => [$tx($uuid, 1)]])->assertJsonPath('data.0.status', 'duplicate');
    }

    #[Test]
    public function duplicate_client_uuid_returns_existing_transaction(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $menu = $this->menu('Americano', 20000, [[$kopi, 18]]);
        $payload = ['client_uuid' => (string) Str::uuid(), 'payment_method' => 'tunai', 'paid_amount' => 50000, 'items' => [['product_id' => $menu->id, 'qty' => 1]]];
        $id = $this->actingAs($this->kasir, 'sanctum')->postJson('/api/transactions', $payload)->assertCreated()->json('data.id');
        $this->postJson('/api/transactions', $payload)->assertOk()->assertJsonPath('duplicate', true)->assertJsonPath('data.id', $id);
        $this->assertEquals(982, $kopi->fresh()->stock_qty);
    }

    // ─── Konversi data lama ──────────────────────────────────────────────────

    #[Test]
    public function legacy_converter_moves_stock_to_ingredient_and_keeps_sales_on_menu(): void
    {
        $cat = Category::factory()->create();
        $legacyId = DB::table('products')->insertGetId([
            'type' => 'bahan', 'category_id' => $cat->id, 'sku' => 'KHI-0001', 'name' => 'Croissant', 'unit' => 'pcs',
            'selling_price' => 22000, 'current_cost' => 9000, 'stock_qty' => 7, 'low_stock_threshold' => 3,
            'is_active' => true, 'created_at' => now(), 'updated_at' => now(),
        ]);
        app(StockService::class)->recordRestock(Product::find($legacyId), 3, 9000, null, 'lama', $this->admin->id);

        LegacyProductConverter::convert([$legacyId]);

        $menu  = Product::find($legacyId);
        $bahan = Product::where('sku', 'BHN-KHI-0001')->firstOrFail();
        $this->assertSame(['menu', 0.0], [$menu->type, $menu->stock_qty]);
        $this->assertSame(['bahan', 10.0, 9000.0], [$bahan->type, $bahan->stock_qty, $bahan->current_cost]);
        $this->assertSame(0, StockMovement::where('product_id', $legacyId)->count());
        $this->assertSame(1, StockMovement::where('product_id', $bahan->id)->count());

        $tx = $this->sell($menu)->assertCreated()->json('data');
        $this->assertSame(9000, $this->items($tx['id'])[0]['line_cogs']);
        $this->assertEquals(9, $bahan->fresh()->stock_qty);
    }

    // ─── Hak akses & lain-lain ───────────────────────────────────────────────

    #[Test]
    public function access_rules_for_kasir_and_manajer(): void
    {
        $this->actingAs($this->kasir, 'sanctum')->getJson('/api/hpp')->assertForbidden();
        $this->actingAs($this->manajer, 'sanctum')->postJson('/api/transactions', [])->assertForbidden();
        $this->actingAs($this->manajer, 'sanctum')->getJson('/api/products')->assertForbidden();
    }

    #[Test]
    public function login_returns_token_and_rejects_wrong_password(): void
    {
        User::factory()->create(['username' => 'testuser', 'password' => Hash::make('password123'), 'role' => 'kasir']);
        $this->postJson('/api/auth/login', ['username' => 'testuser', 'password' => 'password123'])
            ->assertOk()->assertJsonPath('data.user.role', 'kasir')->assertJsonStructure(['data' => ['token', 'user']]);
        $this->postJson('/api/auth/login', ['username' => 'testuser', 'password' => 'salah'])->assertStatus(422);
    }

    #[Test]
    public function stock_movement_cannot_be_updated_or_deleted(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 10, 200);
        $movement = StockMovement::where('product_id', $kopi->id)->firstOrFail();
        $this->expectException(\RuntimeException::class);
        $movement->update(['qty_change' => 99]);
    }

    #[Test]
    public function reports_value_ingredients_and_show_menu_margins(): void
    {
        $kopi = $this->bahan('Kopi', 'g', 1000, 200);
        $menu = $this->menu('Americano', 20000, [[$kopi, 18]]);
        $shot = $this->menu('Extra Shot', 5000, [[$kopi, 18]], 'addon');
        $this->sell($menu, 1, [$shot])->assertCreated();

        $hpp = $this->actingAs($this->manajer, 'sanctum')->getJson('/api/hpp')->assertOk()->json('data');
        $this->assertSame(1000 * 200 - 36 * 200, $hpp['inventory_value']);
        $this->assertSame(['Kopi'], array_column($hpp['ingredients'], 'name'));
        $this->assertEquals(82, collect($hpp['active_products'])->firstWhere('name', 'Americano')['margin_percent']);

        $dash = $this->getJson('/api/dashboard?period=today')->json('data');
        $this->assertSame(['Americano'], array_column($dash['top_products'], 'product_name')); // add-on tidak masuk terlaris
        $this->assertSame(1, $dash['stock_summary']['total_sku']);                              // hanya bahan
    }
}
