<?php

namespace App\Services;

use App\Models\OperatingExpense;
use App\Models\Product;
use App\Models\Transaction;
use App\Models\TransactionItem;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

class ReportService
{
    public function __construct(private StockService $stock) {}

    /**
     * Dashboard summary: today's metrics and comparisons.
     */
    public function getDashboardData(string $period = 'today'): array
    {
        [$from, $to]         = $this->getPeriodRange($period);
        [$prevFrom, $prevTo] = $this->getPreviousPeriodRange($period);

        $current  = $this->getPeriodMetrics($from, $to);
        $previous = $this->getPeriodMetrics($prevFrom, $prevTo);

        $revenueGrowth = $previous['revenue'] > 0
            ? round(($current['revenue'] - $previous['revenue']) / $previous['revenue'] * 100, 1)
            : ($current['revenue'] > 0 ? 100.0 : 0.0);

        $last7Days        = $this->getLast7DaysSeries();
        $topItems         = $this->getTopProducts($from, $to, 10);
        $paymentBreakdown = $this->getPaymentBreakdown($from, $to);

        // Stok hanya dimiliki bahan baku; menu mengikuti ketersediaan bahan resepnya.
        $totalActive = Product::bahan()->where('is_active', true)->count();
        $skuHabis    = Product::bahan()->where('is_active', true)->where('stock_qty', '<=', 0)->count();
        $skuMenipis  = Product::bahan()->where('is_active', true)
            ->whereRaw('stock_qty > 0 AND stock_qty <= low_stock_threshold')
            ->count();

        $stockSummary = [
            'total_sku'   => $totalActive,
            'sku_aman'    => max(0, $totalActive - $skuHabis - $skuMenipis),
            'sku_menipis' => $skuMenipis,
            'sku_habis'   => $skuHabis,
        ];

        $lowStockProducts = Product::bahan()->where('is_active', true)
            ->whereRaw('stock_qty <= low_stock_threshold')
            ->orderBy('stock_qty')
            ->limit(10)
            ->get()
            ->map(fn($p) => [
                'id'                  => $p->id,
                'sku'                 => $p->sku,
                'name'                => $p->name,
                'unit'                => $p->unit,
                'stock_qty'           => $p->stock_qty,
                'low_stock_threshold' => $p->low_stock_threshold,
                'stock_status'        => $p->getStockStatus(),
            ])
            ->toArray();

        return [
            'period'             => $period,
            'current'            => $current,
            'previous'           => $previous,
            'revenue_growth'     => $revenueGrowth,
            'last_7_days'        => $last7Days,
            'top_products'       => $topItems,
            'payment_breakdown'  => $paymentBreakdown,
            'inventory_value'    => $this->stock->getTotalInventoryValue(),
            'stock_summary'      => $stockSummary,
            'low_stock_products' => $lowStockProducts,
        ];
    }

    /**
     * Monthly profit & loss report.
     */
    public function getProfitLoss(int $year, int $month): array
    {
        $from = Carbon::create($year, $month, 1)->startOfDay();
        $to   = $from->copy()->endOfMonth()->endOfDay();

        $revenue = (int) Transaction::where('status', 'completed')
            ->whereBetween('occurred_at', [$from, $to])
            ->sum('subtotal');

        $totalCogs = (int) Transaction::where('status', 'completed')
            ->whereBetween('occurred_at', [$from, $to])
            ->sum('total_cogs');

        $grossProfit = $revenue - $totalCogs;

        // Pajak yang dipungut (titipan, tidak termasuk omzet/laba)
        $totalTax = (int) Transaction::where('status', 'completed')
            ->whereBetween('occurred_at', [$from, $to])
            ->sum('tax_amount');

        $period    = $from->format('Y-m-01');
        $expenses  = OperatingExpense::where('period', $period)->get();
        $totalExp  = $expenses->sum('amount');

        $netProfit    = $grossProfit - $totalExp;
        $netMargin    = $revenue > 0 ? round($netProfit / $revenue * 100, 1) : 0;
        $grossMargin  = $revenue > 0 ? round($grossProfit / $revenue * 100, 1) : 0;

        // 6-month gross margin trend
        $trendData = [];
        for ($i = 5; $i >= 0; $i--) {
            $mFrom = Carbon::create($year, $month, 1)->subMonths($i)->startOfDay();
            $mTo   = $mFrom->copy()->endOfMonth()->endOfDay();
            $mRev  = (int) Transaction::where('status', 'completed')
                ->whereBetween('occurred_at', [$mFrom, $mTo])
                ->sum('subtotal');
            $mCogs = (int) Transaction::where('status', 'completed')
                ->whereBetween('occurred_at', [$mFrom, $mTo])
                ->sum('total_cogs');
            $mMargin = $mRev > 0 ? round(($mRev - $mCogs) / $mRev * 100, 1) : 0;
            $trendData[] = [
                'month'        => $mFrom->format('Y-m'),
                'label'        => $mFrom->locale('id')->isoFormat('MMM YYYY'),
                'revenue'      => $mRev,
                'cogs'         => $mCogs,
                'gross_margin' => $mMargin,
            ];
        }

        return [
            'period'        => $from->format('Y-m'),
            'label'         => $from->locale('id')->isoFormat('MMMM YYYY'),
            'revenue'       => $revenue,
            'total_tax'     => $totalTax,
            'total_cogs'    => $totalCogs,
            'gross_profit'  => $grossProfit,
            'gross_margin'  => $grossMargin,
            'expenses'      => $expenses->map(fn($e) => [
                'id'       => $e->id,
                'category' => $e->category,
                'note'     => $e->note,
                'amount'   => $e->amount,
            ]),
            'total_expenses'=> $totalExp,
            'net_profit'    => $netProfit,
            'net_margin'    => $netMargin,
            'margin_trend'  => $trendData,
            'inventory_value' => $this->stock->getTotalInventoryValue(),
        ];
    }

    /**
     * HPP per product summary for a period.
     */
    public function getHppSummary(Carbon $from, Carbon $to): array
    {
        $items = TransactionItem::with('product')
            ->whereHas('transaction', fn($q) => $q->where('status', 'completed')
                ->whereBetween('occurred_at', [$from, $to]))
            ->select(
                'product_id',
                'product_name',
                'item_type',
                DB::raw('SUM(qty) as total_qty'),
                DB::raw('SUM(line_total) as total_revenue'),
                DB::raw('SUM(line_cogs) as total_cogs'),
                DB::raw('SUM(line_profit) as total_profit'),
            )
            ->groupBy('product_id', 'product_name', 'item_type')
            ->orderByDesc('total_revenue')
            ->get();

        $totalRevenue = (int) Transaction::where('status', 'completed')
            ->whereBetween('occurred_at', [$from, $to])
            ->sum('subtotal');
        $totalCogs    = (int) Transaction::where('status', 'completed')
            ->whereBetween('occurred_at', [$from, $to])
            ->sum('total_cogs');
        $grossProfit  = $totalRevenue - $totalCogs;
        $avgMargin    = $totalRevenue > 0
            ? round($grossProfit / $totalRevenue * 100, 1)
            : 0;

        // Margin menu & add-on berdasarkan resep aktif dan HPP bahan saat ini
        $recipes = app(RecipeService::class);
        $activeProducts = Product::with(['category', 'activeRecipe.items.ingredient'])->sellable()->where('is_active', true)
            ->orderBy('name')->get()
            ->map(function (Product $p) use ($recipes) {
                $hpp = $recipes->versionCost($p->activeRecipe);
                $av  = $recipes->availability($p->activeRecipe);
                return [
                    'id'              => $p->id,
                    'type'            => $p->type,
                    'sku'             => $p->sku,
                    'name'            => $p->name,
                    'unit'            => $p->unit,
                    'selling_price'   => $p->selling_price,
                    'current_cost'    => $hpp,
                    'profit_per_unit' => round($p->selling_price - $hpp, 2),
                    'margin_percent'  => $p->selling_price > 0 ? round(($p->selling_price - $hpp) / $p->selling_price * 100, 1) : 0,
                    'recipe_version'  => $p->activeRecipe?->version,
                    'stock_status'    => $av['status'],
                    'portions'        => $av['portions'],
                ];
            })
            ->sortByDesc('margin_percent')
            ->values();

        // Valuasi persediaan = bahan baku
        $ingredients = Product::bahan()->where('is_active', true)->orderBy('name')->get()
            ->map(fn(Product $p) => [
                'id'                  => $p->id,
                'sku'                 => $p->sku,
                'name'                => $p->name,
                'unit'                => $p->unit,
                'current_cost'        => $p->current_cost,
                'stock_qty'           => $p->stock_qty,
                'low_stock_threshold' => $p->low_stock_threshold,
                'stock_status'        => $p->getStockStatus(),
                'inventory_value'     => (int) round(max(0, $p->stock_qty) * $p->current_cost),
            ])
            ->sortByDesc('inventory_value')
            ->values();

        return [
            'period'          => ['from' => $from->toDateString(), 'to' => $to->toDateString()],
            'hpp_method'      => \App\Models\Setting::getValue('hpp_method', 'weighted_average'),
            'inventory_value' => $this->stock->getTotalInventoryValue(),
            'summary'         => [
                'total_revenue' => $totalRevenue,
                'total_cogs'    => $totalCogs,
                'gross_profit'  => $grossProfit,
                'avg_margin'    => $avgMargin,
            ],
            'products' => $items->map(function ($item) {
                // Rata-rata periode (resep & HPP bahan dapat berubah di tengah periode)
                $qty       = max((float) $item->total_qty, 0.001);
                $unitCost  = (int) round($item->total_cogs / $qty);
                $unitPrice = (int) round($item->total_revenue / $qty);
                $margin    = $item->total_revenue > 0 ? round($item->total_profit / $item->total_revenue * 100, 1) : 0;
                return [
                    'product_id'      => $item->product_id,
                    'product_name'    => $item->product_name,
                    'item_type'       => $item->item_type,
                    'total_qty'       => (float) $item->total_qty,
                    'unit_cost'       => $unitCost,
                    'unit_price'      => $unitPrice,
                    'profit_per_unit' => $unitPrice - $unitCost,
                    'margin'          => $margin,
                    'total_revenue'   => (int) $item->total_revenue,
                    'total_cogs'      => (int) $item->total_cogs,
                    'total_profit'    => (int) $item->total_profit,
                ];
            }),
            'active_products' => $activeProducts,
            'ingredients'     => $ingredients,
        ];
    }

    // ─── Private helpers ──────────────────────────────────────────────────────

    private function getPeriodRange(string $period): array
    {
        return match ($period) {
            'week'  => [Carbon::now()->startOfWeek(), Carbon::now()->endOfWeek()],
            'month' => [Carbon::now()->startOfMonth(), Carbon::now()->endOfMonth()],
            'year'  => [Carbon::now()->startOfYear(), Carbon::now()->endOfYear()],
            default => [Carbon::today()->startOfDay(), Carbon::today()->endOfDay()],
        };
    }

    private function getPreviousPeriodRange(string $period): array
    {
        return match ($period) {
            'week'  => [Carbon::now()->subWeek()->startOfWeek(), Carbon::now()->subWeek()->endOfWeek()],
            'month' => [Carbon::now()->subMonth()->startOfMonth(), Carbon::now()->subMonth()->endOfMonth()],
            'year'  => [Carbon::now()->subYear()->startOfYear(), Carbon::now()->subYear()->endOfYear()],
            default => [Carbon::yesterday()->startOfDay(), Carbon::yesterday()->endOfDay()],
        };
    }

    private function getPaymentBreakdown(Carbon $from, Carbon $to): array
    {
        $labels = ['tunai' => 'Tunai', 'qris' => 'QRIS', 'kartu' => 'Kartu'];

        return Transaction::where('status', 'completed')
            ->whereBetween('occurred_at', [$from, $to])
            ->select('payment_method', DB::raw('COUNT(*) as tx_count'), DB::raw('SUM(total) as total_amount'))
            ->groupBy('payment_method')
            ->get()
            ->map(fn($row) => [
                'method' => $labels[$row->payment_method] ?? $row->payment_method,
                'key'    => $row->payment_method,
                'count'  => (int) $row->tx_count,
                'total'  => (int) $row->total_amount,
            ])
            ->toArray();
    }

    private function getPeriodMetrics(Carbon $from, Carbon $to): array
    {
        $q = Transaction::where('status', 'completed')->whereBetween('occurred_at', [$from, $to]);

        $revenue      = (int) (clone $q)->sum('subtotal'); // omzet bersih pajak
        $cogs         = (int) (clone $q)->sum('total_cogs');
        $gross        = $revenue - $cogs;
        $count        = (clone $q)->count();
        $avgReceipt   = $count > 0 ? (int) round($revenue / $count) : 0;
        $margin       = $revenue > 0 ? round($gross / $revenue * 100, 1) : 0;

        return [
            'revenue'      => $revenue,
            'total_cogs'   => $cogs,
            'gross_profit' => $gross,
            'margin'       => $margin,
            'tx_count'     => $count,
            'avg_receipt'  => $avgReceipt,
        ];
    }

    private function getLast7DaysSeries(): array
    {
        $series = [];
        for ($i = 6; $i >= 0; $i--) {
            $day  = Carbon::today()->subDays($i);
            $from = $day->copy()->startOfDay();
            $to   = $day->copy()->endOfDay();

            $revenue = (int) Transaction::where('status', 'completed')
                ->whereBetween('occurred_at', [$from, $to])
                ->sum('subtotal');
            $cogs    = (int) Transaction::where('status', 'completed')
                ->whereBetween('occurred_at', [$from, $to])
                ->sum('total_cogs');

            $series[] = [
                'date'    => $day->format('Y-m-d'),
                'label'   => $day->locale('id')->isoFormat('ddd D/M'),
                'revenue' => $revenue,
                'cogs'    => $cogs,
                'profit'  => $revenue - $cogs,
            ];
        }
        return $series;
    }

    private function getTopProducts(Carbon $from, Carbon $to, int $limit = 10): array
    {
        return TransactionItem::whereHas(
                'transaction',
                fn($q) => $q->where('status', 'completed')->whereBetween('occurred_at', [$from, $to])
            )
            ->where('item_type', 'menu')
            ->select(
                'product_id',
                'product_name',
                DB::raw('SUM(qty) as total_qty'),
                DB::raw('SUM(line_total) as total_revenue')
            )
            ->groupBy('product_id', 'product_name')
            ->orderByDesc('total_revenue')
            ->limit($limit)
            ->get()
            ->map(fn($i) => [
                'product_id'   => $i->product_id,
                'product_name' => $i->product_name,
                'total_qty'    => (float) $i->total_qty,
                'total_revenue'=> (int) $i->total_revenue,
            ])
            ->toArray();
    }
}
