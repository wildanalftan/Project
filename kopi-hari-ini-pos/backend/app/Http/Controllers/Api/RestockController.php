<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Product;
use App\Models\Restock;
use App\Services\HppService;
use App\Services\StockService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class RestockController extends Controller
{
    public function __construct(private StockService $stock, private HppService $hpp) {}

    /**
     * GET /api/restocks
     */
    public function index(Request $request): JsonResponse
    {
        $restocks = Restock::with(['product', 'user'])
            ->orderByDesc('received_at')
            ->paginate(20);

        return response()->json([
            'data' => $restocks->map(fn($r) => $this->formatRestock($r)),
            'meta' => [
                'total'        => $restocks->total(),
                'current_page' => $restocks->currentPage(),
                'last_page'    => $restocks->lastPage(),
            ],
        ]);
    }

    /**
     * POST /api/restocks/preview — calculate new HPP without persisting
     */
    public function preview(Request $request): JsonResponse
    {
        $data    = $this->validated($request, false);
        $product = $this->bahan($data['product_id']);
        $preview = $this->hpp->previewRestockCost($product, $data['qty'], $data['unit_cost']);

        return response()->json(['data' => $preview]);
    }

    /**
     * POST /api/restocks
     */
    public function store(Request $request): JsonResponse
    {
        $data = $this->validated($request, true);
        $this->bahan($data['product_id']);

        $restock = DB::transaction(function () use ($data, $request) {
            $product = Product::where('id', $data['product_id'])
                ->lockForUpdate()
                ->firstOrFail();

            return $this->stock->recordRestock(
                $product,
                $data['qty'],
                $data['unit_cost'],
                $data['supplier'] ?? null,
                $data['note'] ?? null,
                $request->user()->id,
                $data['received_at'] ?? null
            );
        });

        return response()->json([
            'data' => $this->formatRestock($restock->load(['product', 'user'])),
        ], 201);
    }

    // ─── Private helpers ──────────────────────────────────────────────────────

    /**
     * Restock dapat diisi per satuan dasar (qty + unit_cost) atau per kemasan
     * (pack_count × pack_size @ pack_price), mis. 2 pack × 1.000 ml @ Rp20.000
     * → qty 2.000 ml, HPP masuk Rp20/ml.
     */
    private function validated(Request $request, bool $full): array
    {
        $packMode = $request->filled('pack_count') || $request->filled('pack_size') || $request->filled('pack_price');
        $rules = ['product_id' => 'required|exists:products,id'];
        if ($packMode) {
            $rules += [
                'pack_count' => 'required|numeric|min:0.001|decimal:0,3',
                'pack_size'  => 'required|numeric|min:0.001|decimal:0,3',
                'pack_price' => 'required|integer|min:1',
            ];
        } else {
            $rules += [
                'qty'       => 'required|numeric|min:0.001|decimal:0,3',
                'unit_cost' => 'required|numeric|min:0.0001|decimal:0,4',
            ];
        }
        if ($full) {
            $rules += [
                'supplier'    => 'nullable|string|max:120',
                'note'        => 'nullable|string|max:255',
                'received_at' => 'nullable|date|before_or_equal:now',
            ];
        }
        $data = $request->validate($rules);

        if ($packMode) {
            $data['qty']       = round($data['pack_count'] * $data['pack_size'], 3);
            $data['unit_cost'] = HppService::roundCost($data['pack_price'] / $data['pack_size']);
            $packNote = rtrim(rtrim(number_format($data['pack_count'], 3, ',', '.'), '0'), ',') . ' kemasan × '
                . rtrim(rtrim(number_format($data['pack_size'], 3, ',', '.'), '0'), ',') . ' @ Rp' . number_format($data['pack_price'], 0, ',', '.');
            $data['note'] = trim(($data['note'] ?? '') . ($data['note'] ?? '' ? ' · ' : '') . $packNote);
        }
        $data['qty']       = (float) $data['qty'];
        $data['unit_cost'] = (float) $data['unit_cost'];
        return $data;
    }

    private function bahan(int $id): Product
    {
        $product = Product::findOrFail($id);
        if (!$product->isBahan()) {
            throw ValidationException::withMessages(['product_id' => ['Restock hanya untuk bahan baku. Stok menu dihitung dari resep.']]);
        }
        return $product;
    }

    private function formatRestock(Restock $r): array
    {
        return [
            'id'           => $r->id,
            'product_id'   => $r->product_id,
            'product_name' => $r->product?->name,
            'unit'         => $r->product?->unit,
            'user_name'    => $r->user?->name,
            'qty'          => $r->qty,
            'unit_cost'    => $r->unit_cost,
            'supplier'     => $r->supplier,
            'cost_before'  => $r->cost_before,
            'cost_after'   => $r->cost_after,
            'note'         => $r->note,
            'received_at'  => $r->received_at,
        ];
    }
}
