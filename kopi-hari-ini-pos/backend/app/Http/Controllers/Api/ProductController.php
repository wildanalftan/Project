<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Category;
use App\Models\Product;
use App\Models\RecipeItem;
use App\Services\HppService;
use App\Services\RecipeService;
use App\Services\StockService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Master data: bahan baku (stok), menu & add-on (dijual, berbasis resep).
 */
class ProductController extends Controller
{
    private const TYPES = [Product::TYPE_BAHAN, Product::TYPE_MENU, Product::TYPE_ADDON];

    /** @var array<int,int>|null jumlah menu/add-on (resep aktif) yang memakai tiap bahan */
    private ?array $usedIn = null;

    public function __construct(private StockService $stock, private RecipeService $recipes) {}

    /** GET /api/categories – kategori menu */
    public function categories(): JsonResponse
    {
        return response()->json(['data' => Category::orderBy('sort_order')->orderBy('name')->get()]);
    }

    /** GET /api/products?type=bahan|menu|addon */
    public function index(Request $request): JsonResponse
    {
        $type  = in_array($request->query('type'), self::TYPES, true) ? $request->query('type') : Product::TYPE_BAHAN;
        $query = Product::with('category')->where('type', $type);
        if ($type !== Product::TYPE_BAHAN) {
            $query->with('activeRecipe.items.ingredient');
        }

        if ($search = $request->query('search')) {
            $query->where(fn($q) => $q->where('name', 'like', "%{$search}%")->orWhere('sku', 'like', "%{$search}%"));
        }
        if ($categoryId = $request->query('category_id')) {
            $query->where('category_id', $categoryId);
        }
        if ($request->query('active') === '1') {
            $query->where('is_active', true);
        }
        if ($type === Product::TYPE_BAHAN && ($status = $request->query('status'))) {
            match ($status) {
                'habis'   => $query->where('stock_qty', '<=', 0),
                'menipis' => $query->whereRaw('stock_qty > 0 AND stock_qty <= low_stock_threshold'),
                'aman'    => $query->whereRaw('stock_qty > low_stock_threshold'),
                default   => null,
            };
        }

        $perPage   = $request->query('per_page') === 'all' ? 500 : 20;
        $paginated = $query->orderBy('name')->paginate($perPage);

        $meta = [
            'total'        => $paginated->total(),
            'current_page' => $paginated->currentPage(),
            'last_page'    => $paginated->lastPage(),
            'per_page'     => $paginated->perPage(),
            'type'         => $type,
        ];
        if ($type === Product::TYPE_BAHAN) {
            $base     = Product::bahan();
            $total    = (clone $base)->count();
            $habis    = (clone $base)->where('stock_qty', '<=', 0)->count();
            $menipis  = (clone $base)->whereRaw('stock_qty > 0 AND stock_qty <= low_stock_threshold')->count();
            $meta['counts'] = ['total_sku' => $total, 'aman' => max(0, $total - $habis - $menipis), 'menipis' => $menipis, 'habis' => $habis];
            $meta['inventory_value'] = $this->stock->getTotalInventoryValue();
        } else {
            $meta['counts'] = ['total' => Product::where('type', $type)->count(), 'aktif' => Product::where('type', $type)->where('is_active', true)->count()];
        }

        return response()->json(['data' => $paginated->getCollection()->map(fn($p) => $this->format($p))->values(), 'meta' => $meta]);
    }

    /**
     * GET /api/products/pos – daftar aman untuk kasir (tanpa HPP/margin):
     * menu & add-on aktif beserta status ketersediaan dari stok bahan.
     */
    public function posProducts(): JsonResponse
    {
        $products = Product::with(['category', 'activeRecipe.items.ingredient'])
            ->sellable()->where('is_active', true)->orderBy('name')->get()
            ->map(function (Product $p) {
                $av = $this->recipes->availability($p->activeRecipe);
                return [
                    'id'            => $p->id,
                    'type'          => $p->type,
                    'sku'           => $p->sku,
                    'name'          => $p->name,
                    'unit'          => $p->unit,
                    'category_id'   => $p->category_id,
                    'category_name' => $p->category?->name,
                    'selling_price' => $p->selling_price,
                    'is_active'     => 1,
                    'stock_status'  => $av['status'],      // aman | menipis | habis
                    'portions'      => $av['portions'],
                    'limiting'      => $av['limiting'],
                    'warnings'      => $av['warnings'],
                    'recipe'        => $this->recipes->posRecipe($p->activeRecipe),   // takaran & stok bahan, tanpa HPP
                ];
            });

        return response()->json(['data' => $products]);
    }

    /** POST /api/products */
    public function store(Request $request): JsonResponse
    {
        $type = $request->input('type', Product::TYPE_BAHAN);
        if (!in_array($type, self::TYPES, true)) {
            throw ValidationException::withMessages(['type' => ['Tipe harus bahan, menu, atau addon.']]);
        }
        $data = $request->validate($this->rules($type, true));

        $product = DB::transaction(function () use ($type, $data, $request) {
            $userId = $request->user()->id;
            if ($type === Product::TYPE_BAHAN) {
                return $this->createBahan($data, $userId, 'Stok awal bahan baru');
            }

            $product = Product::create([
                'type'                => $type,
                'category_id'         => $data['category_id'] ?? null,
                'sku'                 => $data['sku'],
                'name'                => $data['name'],
                'unit'                => $data['unit'] ?? ($type === Product::TYPE_MENU ? 'porsi' : 'pcs'),
                'selling_price'       => $data['selling_price'],
                'low_stock_threshold' => 0,
                'is_active'           => $data['is_active'] ?? true,
            ]);

            // Barang jadi (dibeli siap jual): otomatis dibuatkan bahan + resep 1 : 1
            if (!empty($data['ready_made'])) {
                $cost = (float) ($data['initial_cost'] ?? 0);
                if ($cost > 0 && $data['selling_price'] <= $cost) {
                    throw ValidationException::withMessages(['selling_price' => ['Harga jual harus lebih besar dari HPP.']]);
                }
                $bahan = $this->createBahan([
                    'sku'                 => $this->uniqueSku('BHN-' . substr($data['sku'], 0, 26)),
                    'name'                => $data['name'],
                    'unit'                => $data['ready_made_unit'] ?? 'pcs',
                    'low_stock_threshold' => $data['low_stock_threshold'] ?? 5,
                    'initial_stock'       => $data['initial_stock'] ?? 0,
                    'initial_cost'        => $cost,
                ], $userId, 'Stok awal barang jadi');
                $this->recipes->saveVersion($product, [['ingredient_id' => $bahan->id, 'qty' => 1]], 'Barang jadi 1 : 1', $userId);
            } elseif (!empty($data['recipe'])) {
                $this->recipes->saveVersion($product, $data['recipe'], $data['recipe_note'] ?? 'Resep awal', $userId);
            }
            return $product;
        });

        return response()->json(['data' => $this->format($this->reload($product))], 201);
    }

    /** PUT /api/products/{id} */
    public function update(Request $request, Product $product): JsonResponse
    {
        $data = $request->validate($this->rules($product->type, false));

        if ($product->isSellable() && isset($data['selling_price'])) {
            $hpp = $this->recipes->versionCost($product->activeRecipe()->with('items.ingredient')->first());
            if ($hpp > 0 && $data['selling_price'] <= $hpp) {
                throw ValidationException::withMessages(['selling_price' => ['Harga jual harus lebih besar dari HPP (' . number_format($hpp, 0, ',', '.') . ').']]);
            }
        }
        if ($product->isBahan() && isset($data['unit']) && $data['unit'] !== $product->unit
            && ($product->stock_qty != 0 || ($this->usedInMap()[$product->id] ?? 0) > 0)) {
            throw ValidationException::withMessages(['unit' => ['Satuan tidak dapat diubah karena bahan sudah memiliki stok atau dipakai di resep.']]);
        }
        $product->update(collect($data)->except(['ready_made', 'initial_stock', 'initial_cost', 'recipe', 'recipe_note', 'ready_made_unit', 'type', 'sku'])->all());

        return response()->json(['data' => $this->format($this->reload($product))]);
    }

    /** DELETE /api/products/{id} – nonaktifkan (soft) */
    public function destroy(Product $product): JsonResponse
    {
        Product::where('id', $product->id)->update(['is_active' => false]);
        $label = $product->isBahan() ? 'Bahan' : ($product->type === Product::TYPE_MENU ? 'Menu' : 'Add-on');
        return response()->json(['message' => "{$label} berhasil dinonaktifkan."]);
    }

    /** GET /api/products/{id}/summary */
    public function summary(Product $product): JsonResponse
    {
        $product = $this->reload($product);
        $movements = $product->stockMovements()->with('user')->limit(10)->get();

        return response()->json(['data' => [
            'product'          => $this->format($product),
            'current_cost'     => $product->isBahan() ? $product->current_cost : $this->recipes->versionCost($product->activeRecipe),
            'margin_percent'   => $this->format($product)['margin_percent'] ?? null,
            'stock_status'     => $this->format($product)['stock_status'],
            'recent_movements' => $movements->map(fn($m) => [
                'type' => $m->type, 'qty_change' => $m->qty_change, 'qty_after' => $m->qty_after,
                'occurred_at' => $m->occurred_at, 'user_name' => $m->user?->name, 'note' => $m->note,
            ]),
        ]]);
    }

    /** GET /api/products/{id}/recipes – riwayat versi resep (terbaru dulu) */
    public function recipes(Product $product): JsonResponse
    {
        if (!$product->isSellable()) {
            throw ValidationException::withMessages(['product' => ['Resep hanya untuk menu atau add-on.']]);
        }
        $versions = $product->recipeVersions()->with(['items.ingredient', 'creator'])->get();
        return response()->json(['data' => $versions->map(fn($v) => $this->recipes->formatVersion($v))]);
    }

    /** POST /api/products/{id}/recipes – simpan resep sebagai versi baru */
    public function storeRecipe(Request $request, Product $product): JsonResponse
    {
        $data = $request->validate([
            'items'                 => 'required|array|min:1|max:30',
            'items.*.ingredient_id' => 'required|integer|exists:products,id',
            'items.*.qty'           => 'required|numeric|min:0.001|decimal:0,3',
            'note'                  => 'nullable|string|max:255',
        ]);
        $version = $this->recipes->saveVersion($product, $data['items'], $data['note'] ?? null, $request->user()->id);
        $hpp = $this->recipes->versionCost($version);
        $warnings = [];
        if ($product->selling_price > 0 && $hpp >= $product->selling_price) {
            $warnings[] = 'HPP resep (' . number_format($hpp, 0, ',', '.') . ') sudah ≥ harga jual. Tinjau harga jual menu ini.';
        }
        return response()->json(['data' => $this->recipes->formatVersion($version), 'warnings' => $warnings], 201);
    }

    /**
     * POST /api/products/import (CSV)
     * Format baru (header memuat kolom "tipe"): tipe, sku, nama, kategori, satuan, harga_jual, stok_awal, hpp_awal
     *   tipe = bahan | menu | addon | barang_jadi (barang_jadi → bahan + menu 1 : 1)
     *   menu/addon dari CSV dibuat tanpa resep; resep diatur di halaman Menu & Resep.
     * Format lama (7 kolom tanpa "tipe"): diperlakukan sebagai barang_jadi.
     */
    public function import(Request $request): JsonResponse
    {
        $request->validate(['file' => 'required|file|mimes:csv,txt|max:2048']);
        $handle  = fopen($request->file('file')->getRealPath(), 'r');
        $headers = array_map(fn($h) => strtolower(trim((string) $h, " \t\n\r\0\x0B\xEF\xBB\xBF")), fgetcsv($handle) ?: []);
        $hasType = in_array('tipe', $headers, true) || in_array('type', $headers, true);
        $results = ['imported' => 0, 'failed' => [], 'skipped' => 0];
        $userId  = $request->user()->id;

        $line = 1;
        while (($row = fgetcsv($handle)) !== false) {
            $line++;
            if (count(array_filter($row, fn($v) => trim((string) $v) !== '')) === 0) {
                continue;
            }
            $row = array_map('trim', $row);
            if (!$hasType) {
                array_unshift($row, 'barang_jadi');
            }
            if (count($row) < 8) {
                $results['failed'][] = ['line' => $line, 'sku' => $row[1] ?? null, 'reason' => 'Jumlah kolom kurang.'];
                continue;
            }
            [$type, $sku, $name, $categoryName, $unit, $price, $stock, $cost] = $row;
            $type  = strtolower($type);
            $sku   = strtoupper($sku);
            $price = (int) str_replace(['.', ',', 'Rp', ' '], '', $price);
            $stock = $this->csvNumber($stock);
            $cost  = $this->csvNumber($cost);

            $v = Validator::make(compact('type', 'sku', 'name', 'categoryName', 'unit', 'price', 'stock', 'cost'), [
                'type'         => ['required', Rule::in(['bahan', 'menu', 'addon', 'barang_jadi'])],
                'sku'          => ['required', 'max:30', 'regex:/^[A-Z0-9\-]+$/'],
                'name'         => 'required|string|max:120',
                'categoryName' => [Rule::requiredIf(in_array($type, ['menu', 'barang_jadi'], true)), 'nullable', 'string', 'max:60'],
                'unit'         => 'required|string|max:20',
                'price'        => [Rule::requiredIf($type !== 'bahan'), 'integer', $type === 'bahan' ? 'min:0' : 'min:1'],
                'stock'        => 'numeric|min:0',
                'cost'         => 'numeric|min:0',
            ], [], ['type' => 'tipe', 'sku' => 'SKU', 'name' => 'nama', 'categoryName' => 'kategori', 'unit' => 'satuan',
                    'price' => 'harga jual', 'stock' => 'stok awal', 'cost' => 'HPP awal']);
            $reason = $v->fails() ? $v->errors()->first() : null;
            if (!$reason && $type === 'barang_jadi' && $cost > 0 && $price <= $cost) {
                $reason = 'Harga jual harus lebih besar dari HPP.';
            }
            if (!$reason && in_array($type, ['bahan', 'barang_jadi'], true) && $stock > 0 && $cost <= 0) {
                $reason = 'HPP awal wajib diisi bila stok awal lebih dari 0.';
            }
            if ($reason) {
                $results['failed'][] = ['line' => $line, 'sku' => $sku, 'reason' => $reason];
                continue;
            }
            if (Product::where('sku', $sku)->exists()) {
                $results['skipped']++;
                continue;
            }

            try {
                DB::transaction(function () use ($type, $sku, $name, $categoryName, $unit, $price, $stock, $cost, $userId) {
                    if ($type === 'bahan') {
                        $this->createBahan(compact('sku', 'name', 'unit') + ['initial_stock' => $stock, 'initial_cost' => $cost], $userId, 'Impor CSV');
                        return;
                    }
                    $categoryId = $categoryName ? Category::firstOrCreate(['name' => $categoryName], ['sort_order' => 0])->id : null;
                    $sellable = Product::create([
                        'type' => $type === 'addon' ? Product::TYPE_ADDON : Product::TYPE_MENU,
                        'category_id' => $categoryId, 'sku' => $sku, 'name' => $name,
                        'unit' => $type === 'barang_jadi' ? 'pcs' : $unit, 'selling_price' => $price, 'low_stock_threshold' => 0,
                    ]);
                    if ($type === 'barang_jadi') {
                        $bahan = $this->createBahan([
                            'sku' => $this->uniqueSku('BHN-' . substr($sku, 0, 26)), 'name' => $name, 'unit' => $unit,
                            'initial_stock' => $stock, 'initial_cost' => $cost,
                        ], $userId, 'Impor CSV');
                        $this->recipes->saveVersion($sellable, [['ingredient_id' => $bahan->id, 'qty' => 1]], 'Barang jadi 1 : 1 (impor CSV)', $userId);
                    }
                });
                $results['imported']++;
            } catch (\Throwable $e) {
                report($e);
                $results['failed'][] = ['line' => $line, 'sku' => $sku, 'reason' => 'Gagal menyimpan baris ini.'];
            }
        }
        fclose($handle);

        return response()->json(['data' => $results]);
    }

    // ─── Private helpers ──────────────────────────────────────────────────────

    private function rules(string $type, bool $creating): array
    {
        $req = $creating ? 'required' : 'sometimes';
        $common = [
            'name'      => "$req|string|max:120",
            'is_active' => 'sometimes|boolean',
        ];
        if ($creating) {
            $common['sku'] = ['required', 'string', 'max:30', 'unique:products', 'regex:/^[A-Z0-9\-]+$/'];
        }
        if ($type === Product::TYPE_BAHAN) {
            return $common + [
                'unit'                => "$req|string|max:20",
                'low_stock_threshold' => 'sometimes|numeric|min:0',
                'initial_stock'       => 'sometimes|nullable|numeric|min:0|decimal:0,3',
                'initial_cost'        => 'sometimes|nullable|numeric|min:0',
            ];
        }
        return $common + [
            'category_id'     => [$type === Product::TYPE_MENU ? $req : 'sometimes', 'nullable', 'exists:categories,id'],
            'unit'            => 'sometimes|string|max:20',
            'selling_price'   => [$req, 'integer', $type === Product::TYPE_MENU ? 'min:1' : 'min:0'],
            'ready_made'      => 'sometimes|boolean',
            'ready_made_unit' => 'sometimes|string|max:20',
            'low_stock_threshold' => 'sometimes|numeric|min:0',
            'initial_stock'   => 'sometimes|nullable|numeric|min:0|decimal:0,3',
            'initial_cost'    => 'sometimes|nullable|numeric|min:0',
            'recipe'          => 'sometimes|array|max:30',
            'recipe.*.ingredient_id' => 'required_with:recipe|integer|exists:products,id',
            'recipe.*.qty'    => 'required_with:recipe|numeric|min:0.001|decimal:0,3',
            'recipe_note'     => 'sometimes|nullable|string|max:255',
        ];
    }

    private function createBahan(array $data, int $userId, string $note): Product
    {
        $stock = (float) ($data['initial_stock'] ?? 0);
        $cost  = (float) ($data['initial_cost'] ?? 0);
        if ($stock > 0 && $cost <= 0) {
            throw ValidationException::withMessages(['initial_cost' => ['HPP awal wajib diisi bila stok awal lebih dari 0.']]);
        }
        $bahan = Product::create([
            'type'                => Product::TYPE_BAHAN,
            'category_id'         => null,
            'sku'                 => $data['sku'],
            'name'                => $data['name'],
            'unit'                => $data['unit'],
            'selling_price'       => 0,
            'low_stock_threshold' => $data['low_stock_threshold'] ?? 0,
            'is_active'           => $data['is_active'] ?? true,
        ]);
        Product::where('id', $bahan->id)->update(['current_cost' => HppService::roundCost($cost)]);
        if ($stock > 0) {
            $this->stock->recordRestock($bahan->refresh(), $stock, $cost, null, $note, $userId);
        }
        return $bahan->refresh();
    }

    /**
     * Angka CSV: "9.000" / "Rp 9.000" = sembilan ribu (titik ribuan), "18,5" atau "18.5" = desimal.
     */
    private function csvNumber(string $v): float
    {
        $v = str_replace(['Rp', ' '], '', $v);
        if (preg_match('/^-?\d{1,3}(\.\d{3})+$/', $v)) {
            $v = str_replace('.', '', $v);
        } elseif (preg_match('/^-?\d{1,3}(\.\d{3})+,\d+$/', $v)) {
            $v = str_replace(['.', ','], ['', '.'], $v);
        } else {
            $v = str_replace(',', '.', $v);
        }
        return (float) $v;
    }

    private function usedInMap(): array
    {
        if ($this->usedIn === null) {
            $this->usedIn = RecipeItem::whereIn('recipe_version_id', fn($q) => $q->selectRaw('MAX(id)')->from('recipe_versions')->groupBy('product_id'))
                ->select('ingredient_id', DB::raw('COUNT(*) as n'))->groupBy('ingredient_id')
                ->pluck('n', 'ingredient_id')->map(fn($n) => (int) $n)->all();
        }
        return $this->usedIn;
    }

    private function uniqueSku(string $base): string
    {
        $sku = $base;
        for ($i = 2; Product::where('sku', $sku)->exists(); $i++) {
            $suffix = '-' . $i;
            $sku = substr($base, 0, 30 - strlen($suffix)) . $suffix;
        }
        return $sku;
    }

    private function reload(Product $p): Product
    {
        $p = Product::with('category')->findOrFail($p->id);
        if ($p->isSellable()) {
            $p->load('activeRecipe.items.ingredient');
        }
        return $p;
    }

    private function format(Product $p): array
    {
        $base = [
            'id'            => $p->id,
            'type'          => $p->type,
            'sku'           => $p->sku,
            'name'          => $p->name,
            'unit'          => $p->unit,
            'is_active'     => $p->is_active,
            'created_at'    => $p->created_at,
        ];
        if ($p->isBahan()) {
            return $base + [
                'current_cost'        => $p->current_cost,
                'stock_qty'           => $p->stock_qty,
                'low_stock_threshold' => $p->low_stock_threshold,
                'stock_status'        => $p->getStockStatus(),
                'stock_value'         => (int) round(max(0, $p->stock_qty) * $p->current_cost),
                'used_in'             => $this->usedInMap()[$p->id] ?? 0,
            ];
        }
        $recipe = $p->relationLoaded('activeRecipe') ? $p->activeRecipe : $p->activeRecipe()->with('items.ingredient')->first();
        $hpp    = $this->recipes->versionCost($recipe);
        $av     = $this->recipes->availability($recipe);
        return $base + [
            'category_id'    => $p->category_id,
            'category_name'  => $p->category?->name,
            'selling_price'  => $p->selling_price,
            'hpp'            => $hpp,
            'current_cost'   => $hpp,
            'margin_percent' => $p->selling_price > 0 ? round(($p->selling_price - $hpp) / $p->selling_price * 100, 1) : 0,
            'recipe_version' => $recipe?->version,
            'recipe_items'   => $recipe ? $recipe->items->map(fn($i) => [
                'ingredient_id' => $i->ingredient_id, 'ingredient_name' => $i->ingredient?->name, 'unit' => $i->ingredient?->unit, 'qty' => $i->qty,
            ])->values() : [],
            'stock_status'   => $av['status'],
            'portions'       => $av['portions'],
            'limiting'       => $av['limiting'],
            'warnings'       => $av['warnings'],
        ];
    }
}
