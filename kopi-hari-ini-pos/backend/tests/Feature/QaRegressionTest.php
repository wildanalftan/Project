<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\OperatingExpense;
use App\Models\Product;
use App\Models\Setting;
use App\Models\StockBatch;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\Test;
use Tests\TestCase;

/**
 * Test regresi untuk defect hasil QA/UAT 18 Des 2026 (DEF-xx pada Laporan UAT).
 */
class QaRegressionTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;
    private User $kasir;
    private User $manajer;

    protected function setUp(): void
    {
        parent::setUp();
        Setting::setValue('tax_percent', 10);
        Setting::setValue('hpp_method', 'weighted_average');
        $this->admin   = User::factory()->create(['role' => 'admin']);
        $this->kasir   = User::factory()->create(['role' => 'kasir']);
        $this->manajer = User::factory()->create(['role' => 'manajer']);
    }

    /** @var array<int,int> bahan_id → menu_id (barang jadi 1 : 1) */
    private array $menuOf = [];

    /**
     * Barang jadi lewat API: bahan (stok, HPP, batch) + menu dengan resep 1 : 1.
     * Mengembalikan BAHAN (untuk cek stok/restock/opname); penjualan memakai menunya.
     */
    private function product(int $price, float $stock, int $cost, string $unit = 'pcs'): Product
    {
        $category = Category::factory()->create();
        $sku = 'QA-' . strtoupper(Str::random(6));
        $res = $this->actingAs($this->admin, 'sanctum')->postJson('/api/products', [
            'type' => 'menu', 'category_id' => $category->id, 'sku' => $sku, 'name' => 'Produk QA',
            'selling_price' => $price, 'ready_made' => true, 'ready_made_unit' => $unit,
            'initial_stock' => $stock, 'initial_cost' => $cost,
        ])->assertCreated();
        $bahan = Product::where('sku', 'BHN-' . $sku)->firstOrFail();
        $this->menuOf[$bahan->id] = $res->json('data.id');
        return $bahan;
    }

    private function menuId(Product $bahan): int
    {
        return $this->menuOf[$bahan->id];
    }

    private function sell(User $u, Product $p, $qty, string $method = 'tunai', int $paid = 10000000)
    {
        return $this->actingAs($u, 'sanctum')->postJson('/api/transactions', [
            'client_uuid' => (string) Str::uuid(), 'payment_method' => $method, 'paid_amount' => $paid,
            'items' => [['product_id' => $this->menuId($p), 'qty' => $qty]],
        ]);
    }

    #[Test] // DEF-03
    public function gross_profit_excludes_tax_and_report_revenue_uses_subtotal(): void
    {
        $p = $this->product(20000, 10, 8000);
        $k = $this->sell($this->kasir, $p, 1)->assertCreated()->json('data');
        $this->assertSame(22000, $k['total']);
        $this->assertArrayNotHasKey('gross_profit', $k);           // kasir tidak menerima laba
        $this->assertArrayNotHasKey('unit_cost', $k['items'][0]);  // maupun HPP per item
        $t = $this->actingAs($this->manajer, 'sanctum')->getJson("/api/transactions/{$k['id']}")->json('data');
        $this->assertSame(12000, $t['gross_profit']);

        $pl = $this->actingAs($this->manajer, 'sanctum')->getJson('/api/reports/profit-loss')->json('data');
        $this->assertSame(20000, $pl['revenue']);
        $this->assertSame(2000, $pl['total_tax']);
        $this->assertSame(12000, $pl['gross_profit']);
    }

    #[Test] // DEF-04
    public function restock_preview_returns_new_cost(): void
    {
        $p = $this->product(20000, 10, 8000);
        $this->actingAs($this->admin, 'sanctum')->postJson('/api/restocks/preview', [
            'product_id' => $p->id, 'qty' => 10, 'unit_cost' => 10000,
        ])->assertOk()->assertJsonPath('data.cost_after', 9000)->assertJsonPath('data.stock_after', 20);
    }

    #[Test] // DEF-05
    public function opname_lock_keeps_sales_made_after_physical_count(): void
    {
        $p = $this->product(15000, 50, 5000);
        $s = $this->actingAs($this->admin, 'sanctum')->postJson('/api/opname', [])->assertCreated();
        $this->assertSame('draft', $s->json('data.status')); // DEF-20
        $id = $s->json('data.id');
        $this->putJson("/api/opname/{$id}/items", ['items' => [['product_id' => $p->id, 'physical_qty' => 47]]])->assertOk();
        $this->sell($this->kasir, $p, 5)->assertCreated();
        $this->actingAs($this->admin, 'sanctum')->postJson("/api/opname/{$id}/lock")->assertOk();
        $this->assertEquals(42, $p->fresh()->stock_qty);
    }

    #[Test] // DEF-06
    public function fifo_batches_follow_opname_and_sales(): void
    {
        Setting::setValue('hpp_method', 'fifo');
        $p = $this->product(50000, 5, 1000);
        $this->actingAs($this->admin, 'sanctum')->postJson('/api/restocks', ['product_id' => $p->id, 'qty' => 5, 'unit_cost' => 2000])->assertCreated();
        $id   = $this->sell($this->kasir, $p, 7)->json('data.id');
        $line = $this->actingAs($this->manajer, 'sanctum')->getJson("/api/transactions/{$id}")->json('data.items.0');
        $this->assertSame(9000, $line['line_cogs']);

        $id = $this->actingAs($this->admin, 'sanctum')->postJson('/api/opname', [])->json('data.id');
        $this->putJson("/api/opname/{$id}/items", ['items' => [['product_id' => $p->id, 'physical_qty' => 1]]]);
        $this->postJson("/api/opname/{$id}/lock")->assertOk();

        $this->assertEquals(1, $p->fresh()->stock_qty);
        $this->assertEquals(1, StockBatch::where('product_id', $p->id)->sum('qty_remaining'));
    }

    #[Test] // DEF-06 (weighted average juga menjaga batch)
    public function batches_stay_in_sync_under_weighted_average(): void
    {
        $p = $this->product(20000, 10, 8000);
        $this->sell($this->kasir, $p, 4)->assertCreated();
        $this->assertEquals(6, StockBatch::where('product_id', $p->id)->sum('qty_remaining'));
    }

    #[Test] // DEF-07
    public function offline_sale_with_insufficient_server_stock_fails_without_negative_stock(): void
    {
        $p = $this->product(10000, 1, 4000);
        $this->actingAs($this->kasir, 'sanctum')->postJson('/api/transactions/sync', ['transactions' => [[
            'client_uuid' => (string) Str::uuid(), 'occurred_at' => now()->toIso8601String(),
            'payment_method' => 'qris', 'paid_amount' => 33000, 'items' => [['product_id' => $this->menuId($p), 'qty' => 3]],
        ]]])->assertOk()->assertJsonPath('data.0.status', 'failed');
        $this->assertEquals(1, $p->fresh()->stock_qty);
        $this->assertDatabaseMissing('stock_movements', ['product_id' => $p->id, 'type' => 'sale']);
    }

    #[Test] // DEF-08
    public function kasir_sees_only_own_transactions_without_cost_fields(): void
    {
        $p = $this->product(20000, 10, 8000);
        $own   = $this->sell($this->kasir, $p, 1)->json('data.id');
        $other = $this->sell($this->admin, $p, 1)->json('data.id');

        $list = $this->actingAs($this->kasir, 'sanctum')->getJson('/api/transactions')->assertOk()->json('data');
        $this->assertCount(1, $list);
        $this->assertArrayNotHasKey('gross_profit', $list[0]);
        $this->assertArrayNotHasKey('total_cogs', $list[0]);

        $detail = $this->getJson("/api/transactions/{$own}")->assertOk()->json('data');
        $this->assertArrayNotHasKey('unit_cost', $detail['items'][0]);
        $this->getJson("/api/transactions/{$other}")->assertForbidden();

        $this->actingAs($this->manajer, 'sanctum')->getJson("/api/transactions/{$own}")->assertJsonPath('data.gross_profit', 12000);
    }

    #[Test] // DEF-09
    public function deactivated_user_loses_access_immediately(): void
    {
        $token = $this->postJson('/api/auth/login', ['username' => $this->kasir->username, 'password' => 'password'])->json('data.token');
        $this->assertNotNull($token);
        $this->actingAs($this->admin, 'sanctum')->putJson("/api/users/{$this->kasir->id}", ['is_active' => false])->assertOk();
        $this->assertSame(0, $this->kasir->tokens()->count());
        app('auth')->forgetGuards();
        $this->withToken($token)->getJson('/api/transactions')->assertUnauthorized();
    }

    #[Test] // DEF-18
    public function admin_cannot_deactivate_self_or_last_admin(): void
    {
        $this->actingAs($this->admin, 'sanctum')->putJson("/api/users/{$this->admin->id}", ['is_active' => false])->assertStatus(422);
        $this->putJson("/api/users/{$this->admin->id}", ['role' => 'kasir'])->assertStatus(422);
        $this->putJson("/api/users/{$this->kasir->id}", ['is_active' => false])->assertOk();
    }

    #[Test] // DEF-10
    public function initial_stock_requires_initial_cost(): void
    {
        $this->actingAs($this->admin, 'sanctum')->postJson('/api/products', [
            'type' => 'bahan', 'sku' => 'QA-NOCOST', 'name' => 'Tanpa HPP', 'unit' => 'pcs', 'initial_stock' => 12,
        ])->assertStatus(422)->assertJsonValidationErrors('initial_cost');
    }

    #[Test] // DEF-11
    public function csv_import_rejects_invalid_rows(): void
    {
        $csv = "sku,name,category,unit,selling_price,initial_stock,initial_cost\n"
             . "QA-OK1,Kopi OK,Minuman,pcs,18000,10,7000\n"
             . "qa-rugi,Rugi,Minuman,pcs,5000,10,9000\n"
             . "QA-KOSONG,,Minuman,pcs,0,0,0\n";
        $file = UploadedFile::fake()->createWithContent('produk.csv', $csv);
        $res = $this->actingAs($this->admin, 'sanctum')->post('/api/products/import', ['file' => $file], ['Accept' => 'application/json'])->assertOk();
        $this->assertSame(1, $res->json('data.imported'));
        $this->assertCount(2, $res->json('data.failed'));
        $this->assertDatabaseMissing('products', ['sku' => 'QA-KOSONG']);
        // format lama = barang jadi → menu + bahan 1 : 1
        $this->assertDatabaseHas('products', ['sku' => 'QA-OK1', 'type' => 'menu']);
        $this->assertDatabaseHas('products', ['sku' => 'BHN-QA-OK1', 'type' => 'bahan', 'stock_qty' => 10]);
    }

    #[Test] // DEF-12
    public function only_one_draft_opname_session_allowed(): void
    {
        $this->actingAs($this->admin, 'sanctum')->postJson('/api/opname', [])->assertCreated();
        $this->postJson('/api/opname', [])->assertStatus(422);
    }

    #[Test] // DEF-13
    public function expenses_can_be_updated_and_deleted(): void
    {
        $e = OperatingExpense::create(['period' => now()->startOfMonth()->toDateString(), 'category' => 'Listrik', 'amount' => 100000]);
        $this->actingAs($this->manajer, 'sanctum')->putJson("/api/reports/expenses/{$e->id}", ['amount' => 150000])->assertOk();
        $this->assertSame(150000, $e->fresh()->amount);
        $this->deleteJson("/api/reports/expenses/{$e->id}")->assertOk();
        $this->assertDatabaseMissing('operating_expenses', ['id' => $e->id]);
        $e2 = OperatingExpense::create(['period' => now()->startOfMonth()->toDateString(), 'category' => 'Sewa', 'amount' => 500000]);
        $this->actingAs($this->kasir, 'sanctum')->deleteJson("/api/reports/expenses/{$e2->id}")->assertForbidden();
    }

    #[Test] // DEF-14
    public function non_cash_paid_amount_equals_total(): void
    {
        $p = $this->product(20000, 10, 8000);
        $this->sell($this->kasir, $p, 1, 'qris', 1000)->assertCreated()
            ->assertJsonPath('data.paid_amount', 22000)->assertJsonPath('data.change_amount', 0);
    }

    #[Test] // DEF-15 (model resep: menu dijual per porsi, takaran bahan boleh pecahan)
    public function menu_qty_must_be_whole_but_ingredient_qty_may_be_fractional(): void
    {
        $pcs = $this->product(20000, 10, 8000);
        $this->sell($this->kasir, $pcs, 0.5)->assertStatus(422);

        $kopi = $this->product(350000, 10, 280000, 'kg');               // bahan dalam kg
        $menu = Product::find($this->menuId($kopi));
        $this->actingAs($this->admin, 'sanctum')->postJson("/api/products/{$menu->id}/recipes", [
            'items' => [['ingredient_id' => $kopi->id, 'qty' => 0.018]], 'note' => '18 gram per porsi',
        ])->assertCreated();
        $this->sell($this->kasir, $kopi, 2)->assertCreated();
        $this->assertEqualsWithDelta(9.964, $kopi->fresh()->stock_qty, 0.0001);
    }

    #[Test] // DEF-16
    public function restock_received_in_future_is_rejected(): void
    {
        $p = $this->product(20000, 10, 8000);
        $this->actingAs($this->admin, 'sanctum')->postJson('/api/restocks', [
            'product_id' => $p->id, 'qty' => 1, 'unit_cost' => 9000, 'received_at' => now()->addDays(30)->toDateString(),
        ])->assertStatus(422)->assertJsonValidationErrors('received_at');
    }

    #[Test] // DEF-17
    public function login_records_last_login_time(): void
    {
        $this->postJson('/api/auth/login', ['username' => $this->kasir->username, 'password' => 'password'])->assertOk();
        $this->assertNotNull($this->kasir->fresh()->last_login_at);
    }

    #[Test] // Temuan localhost: occurred_at UTC dari browser harus dikonversi ke zona waktu aplikasi
    public function utc_occurred_at_is_stored_in_app_timezone(): void
    {
        config(['app.timezone' => 'Asia/Jakarta']);
        date_default_timezone_set('Asia/Jakarta');
        $p = $this->product(20000, 10, 8000);

        // 21:30 UTC tanggal 18 = 04:30 WIB tanggal 19
        $this->travelTo(\Carbon\Carbon::parse('2026-12-19 04:40:00', 'Asia/Jakarta'));
        $iso = \Carbon\Carbon::parse('2026-12-18T21:30:00Z')->toIso8601ZuluString();

        $online = $this->sell($this->kasir, $p, 1, 'tunai', 10000000)->json('data');
        $res = $this->actingAs($this->kasir, 'sanctum')->postJson('/api/transactions', [
            'client_uuid' => (string) Str::uuid(), 'payment_method' => 'tunai', 'paid_amount' => 100000,
            'occurred_at' => $iso, 'items' => [['product_id' => $this->menuId($p), 'qty' => 1]],
        ])->assertCreated()->json('data');
        $this->assertStringStartsWith('TRX-1219-', $res['invoice_no']);
        $this->assertDatabaseHas('transactions', ['id' => $res['id'], 'occurred_at' => '2026-12-19 04:30:00']);

        $sync = $this->postJson('/api/transactions/sync', ['transactions' => [[
            'client_uuid' => (string) Str::uuid(), 'occurred_at' => $iso, 'payment_method' => 'qris',
            'paid_amount' => 22000, 'items' => [['product_id' => $this->menuId($p), 'qty' => 1]],
        ]]])->json('data.0');
        $this->assertSame('accepted', $sync['status']);
        $this->assertStringStartsWith('TRX-1219-', $sync['invoice_no']);
        $this->travelBack();
        date_default_timezone_set('UTC');
    }

    #[Test] // DEF-19
    public function invalid_report_month_is_rejected(): void
    {
        $this->actingAs($this->manajer, 'sanctum')->getJson('/api/reports/profit-loss?year=2026&month=13')->assertStatus(422);
    }

    #[Test] // DEF-27
    public function fifo_uses_oldest_batch_first_when_restocks_share_same_timestamp(): void
    {
        Setting::setValue('hpp_method', 'fifo');
        $p = $this->product(50000, 1, 1000);
        $this->sell($this->kasir, $p, 1)->assertCreated();               // habiskan batch awal
        $date = now()->subHour()->format('Y-m-d H:i:s');                   // dua restock, waktu identik
        foreach ([[12, 10000], [8, 11000]] as [$q, $c]) {
            $this->actingAs($this->admin, 'sanctum')->postJson('/api/restocks', [
                'product_id' => $p->id, 'qty' => $q, 'unit_cost' => $c, 'received_at' => $date,
            ])->assertCreated();
        }
        // Tanpa tie-breaker (id), MySQL/MariaDB bebas mengembalikan urutan batch ber-waktu sama.
        $res = $this->sell($this->kasir, $p, 13)->assertCreated();
        $cogs = $this->actingAs($this->manajer, 'sanctum')->getJson('/api/transactions/' . $res->json('data.id'))->json('data.items.0.line_cogs');
        $this->assertSame(12 * 10000 + 1 * 11000, $cogs);
        $this->assertEquals(11000, $p->fresh()->current_cost);
    }
}
