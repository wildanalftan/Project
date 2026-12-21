<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('transactions', function (Blueprint $table) {
            $table->bigInteger('gross_profit')->change();
        });

        Schema::table('transaction_items', function (Blueprint $table) {
            $table->bigInteger('line_profit')->change();
        });
    }

    public function down(): void
    {
        Schema::table('transactions', function (Blueprint $table) {
            $table->unsignedBigInteger('gross_profit')->change();
        });

        Schema::table('transaction_items', function (Blueprint $table) {
            $table->unsignedBigInteger('line_profit')->change();
        });
    }
};