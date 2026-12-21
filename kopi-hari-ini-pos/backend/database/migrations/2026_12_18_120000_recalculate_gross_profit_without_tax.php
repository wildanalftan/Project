<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Perbaikan DEF-03: laba kotor transaksi sebelumnya dihitung dari total (termasuk pajak).
 * Migrasi ini menghitung ulang gross_profit = subtotal - total_cogs untuk semua transaksi lama.
 * Pajak (tax_amount) tetap tersimpan terpisah sebagai titipan.
 */
return new class extends Migration
{
    public function up(): void
    {
        // occurred_at diset ke dirinya sendiri agar tidak tertimpa ON UPDATE CURRENT_TIMESTAMP
        // pada server MariaDB/MySQL lama (lihat migrasi 2026_12_18_110000).
        DB::table('transactions')->update([
            'gross_profit' => DB::raw($this->diff('subtotal')),
            'occurred_at'  => DB::raw('occurred_at'),
        ]);
    }

    public function down(): void
    {
        DB::table('transactions')->update([
            'gross_profit' => DB::raw($this->diff('total')),
            'occurred_at'  => DB::raw('occurred_at'),
        ]);
    }

    private function diff(string $column): string
    {
        // Kolom unsigned di MySQL/MariaDB perlu di-cast agar hasil negatif tidak error
        return in_array(DB::getDriverName(), ['mysql', 'mariadb'], true)
            ? "CAST({$column} AS SIGNED) - CAST(total_cogs AS SIGNED)"
            : "{$column} - total_cogs";
    }
};
