<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Transaction;
use App\Services\SaleService;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

class TransactionController extends Controller
{
    public function __construct(private SaleService $sales) {}

    /**
     * POST /api/transactions
     */
    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'client_uuid'    => 'nullable|uuid',
            'occurred_at'    => 'nullable|date',
            'table_label'    => 'nullable|string|max:30',
            'payment_method' => 'required|in:tunai,qris,kartu',
            'paid_amount'    => 'required|integer|min:0',
            'is_offline'     => 'sometimes|boolean',
            'items'          => 'required|array|min:1',
            'items.*.product_id' => 'required|integer|exists:products,id',
            'items.*.qty'    => 'required|numeric|min:1',
            'items.*.addons' => 'sometimes|array',
            'items.*.addons.*.product_id' => 'required|integer|exists:products,id',
            'items.*.addons.*.qty' => 'sometimes|numeric|min:1',
        ]);

        // Idempotency: check if already processed
        if (!empty($data['client_uuid'])) {
            $existing = Transaction::where('client_uuid', $data['client_uuid'])->first();
            if ($existing) {
                return response()->json([
                    'data'      => $this->formatForViewer($existing->load('items'), $request),
                    'duplicate' => true,
                ]);
            }
        }

        // Validate occurred_at within 24 hours of server time
        $occurredAt = isset($data['occurred_at'])
            ? $this->toAppTime($data['occurred_at'])
            : now();

        if (abs($occurredAt->diffInHours(now())) > 24) {
            throw ValidationException::withMessages([
                'occurred_at' => ['Waktu transaksi tidak boleh berbeda lebih dari 24 jam dari waktu server.'],
            ]);
        }

        [$transaction, $warnings] = $this->sales->create($data, $occurredAt, $request->user()->id, false);

        return response()->json([
            'data'     => $this->formatForViewer($transaction->load(['items', 'user']), $request),
            'warnings' => $warnings,
        ], 201);
    }

    /**
     * GET /api/transactions
     */
    public function index(Request $request): JsonResponse
    {
        $query = Transaction::with('user')->orderByDesc('occurred_at');

        // Kasir hanya melihat transaksinya sendiri
        if ($request->user()->role === 'kasir') {
            $query->where('user_id', $request->user()->id);
        }

        if ($from = $request->query('from')) {
            $query->where('occurred_at', '>=', Carbon::parse($from)->startOfDay());
        }
        if ($to = $request->query('to')) {
            $query->where('occurred_at', '<=', Carbon::parse($to)->endOfDay());
        }
        if ($userId = $request->query('user_id')) {
            $query->where('user_id', $userId);
        }

        $paginated = $query->paginate(25);

        return response()->json([
            'data' => $paginated->map(fn($t) => $this->formatForViewer($t, $request)),
            'meta' => [
                'total'        => $paginated->total(),
                'current_page' => $paginated->currentPage(),
                'last_page'    => $paginated->lastPage(),
            ],
        ]);
    }

    /**
     * GET /api/transactions/{id}
     */
    public function show(Request $request, Transaction $transaction): JsonResponse
    {
        if ($request->user()->role === 'kasir' && $transaction->user_id !== $request->user()->id) {
            return response()->json(['message' => 'Anda tidak memiliki izin untuk melihat transaksi ini.'], 403);
        }
        $transaction->load(['items', 'user']);
        return response()->json(['data' => $this->formatForViewer($transaction, $request)]);
    }

    /**
     * POST /api/transactions/sync — offline queue batch sync
     */
    public function sync(Request $request): JsonResponse
    {
        $request->validate([
            'transactions'                     => 'required|array|min:1|max:20',
            'transactions.*.client_uuid'       => 'nullable|uuid',
            'transactions.*.occurred_at'       => 'nullable|date',
            'transactions.*.table_label'       => 'nullable|string|max:30',
            'transactions.*.payment_method'    => 'required|in:tunai,qris,kartu',
            'transactions.*.paid_amount'       => 'required|integer|min:0',
            'transactions.*.items'             => 'required|array|min:1',
            'transactions.*.items.*.product_id'=> 'required|integer|exists:products,id',
            'transactions.*.items.*.qty'       => 'required|numeric|min:1',
            'transactions.*.items.*.addons'    => 'sometimes|array',
            'transactions.*.items.*.addons.*.product_id' => 'required|integer|exists:products,id',
            'transactions.*.items.*.addons.*.qty' => 'sometimes|numeric|min:1',
        ]);

        $results = [];
        foreach ($request->transactions as $txData) {
            try {
                // Check duplicate first
                if (!empty($txData['client_uuid'])) {
                    $existing = Transaction::where('client_uuid', $txData['client_uuid'])->first();
                    if ($existing) {
                        $results[] = [
                            'client_uuid' => $txData['client_uuid'],
                            'status'      => 'duplicate',
                            'invoice_no'  => $existing->invoice_no,
                            'id'          => $existing->id,
                        ];
                        continue;
                    }
                }

                $occurredAt = isset($txData['occurred_at'])
                    ? $this->toAppTime($txData['occurred_at'])
                    : now();

                if (abs($occurredAt->diffInHours(now())) > 24) {
                    $results[] = [
                        'client_uuid' => $txData['client_uuid'] ?? null,
                        'status'      => 'failed',
                        'reason'      => 'Waktu transaksi tidak boleh berbeda lebih dari 24 jam dari waktu server.',
                    ];
                    continue;
                }

                [$tx, $warnings] = $this->sales->create($txData, $occurredAt, $request->user()->id, true);
                $results[] = [
                    'client_uuid' => $txData['client_uuid'] ?? null,
                    'status'      => 'accepted',
                    'id'          => $tx->id,
                    'invoice_no'  => $tx->invoice_no,
                    'total'       => $tx->total,
                    'warnings'    => $warnings,
                ];
            } catch (ValidationException $e) {
                $results[] = [
                    'client_uuid' => $txData['client_uuid'] ?? null,
                    'status'      => 'failed',
                    'reason'      => collect($e->errors())->flatten()->first(),
                ];
            } catch (\Throwable $e) {
                report($e);
                $results[] = [
                    'client_uuid' => $txData['client_uuid'] ?? null,
                    'status'      => 'failed',
                    'reason'      => 'Kesalahan server saat menyimpan transaksi. Hubungi admin.',
                ];
            }
        }

        return response()->json(['data' => $results]);
    }

    // ─── Private helpers ──────────────────────────────────────────────────────

    /**
     * Waktu dari perangkat dikirim dalam ISO-8601 dengan zona (mis. UTC "…Z" dari toISOString()).
     * Konversi ke zona waktu aplikasi sebelum disimpan, karena kolom DATETIME/TIMESTAMP
     * menyimpan jam apa adanya tanpa zona. Tanpa ini transaksi tercatat 7 jam lebih awal (WIB).
     */
    private function toAppTime(string $value): Carbon
    {
        return Carbon::parse($value)->setTimezone(config('app.timezone'));
    }

    /**
     * Kasir tidak boleh melihat informasi HPP/laba.
     */
    private function formatForViewer(Transaction $t, Request $request): array
    {
        $data = $this->formatTransaction($t);
        if ($request->user()->role !== 'kasir') {
            return $data;
        }
        unset($data['total_cogs'], $data['gross_profit']);
        $data['items'] = collect($data['items'])->map(fn($i) => collect($i)->except(['unit_cost', 'line_cogs', 'line_profit', 'recipe_version_id'])->all())->all();
        return $data;
    }

    private function formatTransaction(Transaction $t): array
    {
        return [
            'id'             => $t->id,
            'invoice_no'     => $t->invoice_no,
            'client_uuid'    => $t->client_uuid,
            'user_name'      => $t->user?->name,
            'table_label'    => $t->table_label,
            'subtotal'       => $t->subtotal,
            'tax_amount'     => $t->tax_amount,
            'total'          => $t->total,
            'payment_method' => $t->payment_method,
            'paid_amount'    => $t->paid_amount,
            'change_amount'  => $t->change_amount,
            'total_cogs'     => $t->total_cogs,
            'gross_profit'   => $t->gross_profit,
            'status'         => $t->status,
            'is_offline'     => $t->is_offline,
            'occurred_at'    => $t->occurred_at,
            'items'          => $t->relationLoaded('items') ? $t->items->map(fn($i) => [
                'id'             => $i->id,
                'product_id'     => $i->product_id,
                'item_type'      => $i->item_type,
                'parent_item_id' => $i->parent_item_id,
                'recipe_version_id' => $i->recipe_version_id,
                'product_name'   => $i->product_name,
                'qty'          => $i->qty,
                'unit_price'   => $i->unit_price,
                'unit_cost'    => $i->unit_cost,
                'line_total'   => $i->line_total,
                'line_cogs'    => $i->line_cogs,
                'line_profit'  => $i->line_profit,
            ]) : [],
        ];
    }
}
