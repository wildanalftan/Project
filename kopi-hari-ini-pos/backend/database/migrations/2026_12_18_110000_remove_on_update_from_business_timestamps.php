<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Perbaikan: pada MariaDB/MySQL dengan explicit_defaults_for_timestamp = OFF (default XAMPP
 * dan banyak shared hosting), kolom TIMESTAMP NOT NULL pertama di tabel otomatis diberi
 * "ON UPDATE CURRENT_TIMESTAMP". Akibatnya setiap UPDATE menimpa waktu bisnis:
 *  - transactions.occurred_at  -> waktu transaksi offline berubah menjadi waktu sinkron
 *  - stock_batches.received_at -> urutan FIFO rusak setiap batch terpakai
 * Migrasi ini menghapus atribut ON UPDATE tanpa mengubah data.
 */
return new class extends Migration
{
    private array $columns = [
        'transactions'    => 'occurred_at',
        'stock_batches'   => 'received_at',
        'restocks'        => 'received_at',
        'stock_movements' => 'occurred_at',
    ];

    public function up(): void
    {
        if (!in_array(DB::getDriverName(), ['mysql', 'mariadb'], true)) {
            return; // SQLite/PostgreSQL tidak memiliki perilaku ini
        }

        foreach ($this->columns as $table => $column) {
            DB::statement("ALTER TABLE `{$table}` MODIFY `{$column}` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP");
        }
    }

    public function down(): void
    {
        // Tidak dikembalikan: perilaku ON UPDATE adalah bug.
    }
};
