<?php

namespace Database\Seeders;

use App\Models\Product;
use App\Models\Setting;
use App\Models\StockMovement;
use App\Models\Transaction;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

class TransactionSeeder extends Seeder
{
    private array $products = [];
    private array $kasirIds = [];
    private float $taxPercent = 10;

    private array $morningPeak = [7, 8, 9, 10, 11];
    private array $afternoonPeak = [14, 15, 16, 17, 18];
    private array $slowHours = [12, 13, 19, 20];

    public function run(): void
    {
        $this->taxPercent = (float) Setting::getValue('tax_percent', 10);

        $this->products = Product::where('is_active', true)
            ->where('stock_qty', '>', 0)
            ->where('selling_price', '<=', 35000)
            ->get()
            ->toArray();

        $this->kasirIds = User::where('role', 'kasir')
            ->where('is_active', true)
            ->pluck('id')
            ->toArray();

        if (empty($this->kasirIds)) {
            $this->kasirIds = [User::where('role', 'admin')->first()->id];
        }

        $today = Carbon::today();
        $startOf = $today->copy()->subMonths(6)->startOfMonth();

        $invoiceCounter = [];
        $driver = DB::getDriverName();
        if ($driver === 'mysql') {
            DB::statement('SET FOREIGN_KEY_CHECKS=0');
        }

        for ($day = $startOf->copy(); $day->lte($today); $day->addDay()) {
            $isToday = $day->isSameDay($today);
            $isWeekend = $day->isWeekend();
            $txCount = $isToday ? 142 : ($isWeekend ? rand(90, 125) : rand(70, 105));

            $dayTransactions = [];
            $dayItems = [];

            for ($i = 0; $i < $txCount; $i++) {
                $occurredAt = $this->randomOccurredAt($day);
                $kasirId = $this->kasirIds[array_rand($this->kasirIds)];
                $dayKey = $occurredAt->format('md');

                $invoiceCounter[$dayKey] = ($invoiceCounter[$dayKey] ?? 0) + 1;
                $invoiceNo = 'TRX-' . $dayKey . '-' . str_pad((string) $invoiceCounter[$dayKey], 4, '0', STR_PAD_LEFT);

                // Keep today's demo average ~Rp 20.000/tx (total ~Rp 2.840.000 for 142 tx)
                $itemCount = $isToday ? 1 : rand(1, 3);
                $itemProducts = $this->pickRandomProducts($itemCount);

                $subtotal = 0;
                $totalCogs = 0;
                $txItems = [];

                foreach ($itemProducts as $prod) {
                    $qty = $isToday ? 1 : rand(1, 2);
                    $lineTotal = $prod['selling_price'] * $qty;
                    $lineCogs = $prod['current_cost'] * $qty;
                    $lineProfit = $lineTotal - $lineCogs;

                    $subtotal += $lineTotal;
                    $totalCogs += $lineCogs;

                    $txItems[] = [
                        'product_id'   => $prod['id'],
                        'product_name' => $prod['name'],
                        'qty'          => $qty,
                        'unit_price'   => $prod['selling_price'],
                        'unit_cost'    => $prod['current_cost'],
                        'line_total'   => $lineTotal,
                        'line_cogs'    => $lineCogs,
                        'line_profit'  => $lineProfit,
                        'created_at'   => $occurredAt,
                        'updated_at'   => $occurredAt,
                    ];
                }

                $taxAmount = (int) round($subtotal * $this->taxPercent / 100);
                $total = $subtotal + $taxAmount;
                $grossProfit = $subtotal - $totalCogs; // laba kotor tanpa pajak
                $payMethods = ['tunai', 'qris', 'kartu'];
                $method = $payMethods[array_rand($payMethods)];
                $paidAmount = $method === 'tunai'
                    ? (int) (ceil($total / 5000) * 5000)
                    : $total;

                $dayTransactions[] = [
                    'invoice_no'     => $invoiceNo,
                    'client_uuid'    => null,
                    'user_id'        => $kasirId,
                    'table_label'    => rand(0, 1) ? 'Meja ' . rand(1, 10) : null,
                    'subtotal'       => $subtotal,
                    'tax_amount'     => $taxAmount,
                    'total'          => $total,
                    'payment_method' => $method,
                    'paid_amount'    => $paidAmount,
                    'change_amount'  => max(0, $paidAmount - $total),
                    'total_cogs'     => $totalCogs,
                    'gross_profit'   => $grossProfit,
                    'status'         => 'completed',
                    'is_offline'     => false,
                    'occurred_at'    => $occurredAt,
                    'synced_at'      => null,
                    'created_at'     => $occurredAt,
                    'updated_at'     => $occurredAt,
                ];

                $dayItems[] = $txItems;
            }

            // Insert this day's transactions and map exact generated IDs
            $firstIdBefore = (int) (DB::table('transactions')->max('id') ?? 0);
            DB::table('transactions')->insert($dayTransactions);
            $insertedIds = DB::table('transactions')
                ->where('id', '>', $firstIdBefore)
                ->orderBy('id')
                ->pluck('id')
                ->toArray();

            $flatItems = [];
            foreach ($insertedIds as $idx => $txId) {
                if (!isset($dayItems[$idx])) {
                    continue;
                }
                foreach ($dayItems[$idx] as $item) {
                    $item['transaction_id'] = $txId;
                    $flatItems[] = $item;
                }
            }

            foreach (array_chunk($flatItems, 500) as $chunk) {
                DB::table('transaction_items')->insert($chunk);
            }
        }

        if ($driver === 'mysql') {
            DB::statement('SET FOREIGN_KEY_CHECKS=1');
        }

        $this->seedTodayStockMovements();
    }

    private function randomOccurredAt(Carbon $day): Carbon
    {
        $rand = rand(0, 100);
        if ($rand < 40) {
            $hour = $this->morningPeak[array_rand($this->morningPeak)];
        } elseif ($rand < 75) {
            $hour = $this->afternoonPeak[array_rand($this->afternoonPeak)];
        } else {
            $hour = $this->slowHours[array_rand($this->slowHours)];
        }

        return $day->copy()->setHour($hour)->setMinute(rand(0, 59))->setSecond(rand(0, 59));
    }

    private function pickRandomProducts(int $count): array
    {
        if (empty($this->products)) {
            return [];
        }
        $keys = array_rand($this->products, min($count, count($this->products)));
        $keys = is_array($keys) ? $keys : [$keys];
        return array_map(fn($k) => $this->products[$k], $keys);
    }

    private function seedTodayStockMovements(): void
    {
        $recentTxs = Transaction::where('occurred_at', '>=', Carbon::yesterday())
            ->orderByDesc('occurred_at')
            ->with('items.product')
            ->get();

        $kasirId = $this->kasirIds[0];
        $movements = [];
        $limit = 201; // + 13 restock movements = 214 total movements

        foreach ($recentTxs as $tx) {
            foreach ($tx->items as $item) {
                if (count($movements) >= $limit) {
                    break 2;
                }
                $product = $item->product;
                if (!$product) {
                    continue;
                }

                $movements[] = [
                    'product_id'     => $product->id,
                    'user_id'        => $kasirId,
                    'type'           => 'sale',
                    'reference_type' => 'Transaction',
                    'reference_id'   => $tx->id,
                    'qty_before'     => $product->stock_qty + $item->qty,
                    'qty_change'     => -$item->qty,
                    'qty_after'      => $product->stock_qty,
                    'cost_before'    => $item->unit_cost,
                    'cost_after'     => $item->unit_cost,
                    'note'           => "Penjualan struk {$tx->invoice_no}",
                    'occurred_at'    => $tx->occurred_at,
                    'created_at'     => $tx->occurred_at,
                    'updated_at'     => $tx->occurred_at,
                ];
            }
        }

        if (!empty($movements)) {
            DB::table('stock_movements')->insert($movements);
        }
    }
}
