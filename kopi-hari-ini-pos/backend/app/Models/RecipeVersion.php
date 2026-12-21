<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * Satu versi resep menu/add-on. Versi tidak pernah diubah setelah disimpan;
 * perubahan resep selalu membuat versi baru (riwayat HPP transaksi lama tetap sah).
 */
class RecipeVersion extends Model
{
    protected $fillable = ['product_id', 'version', 'note', 'created_by'];

    protected function casts(): array
    {
        return ['version' => 'integer'];
    }

    public function product()
    {
        return $this->belongsTo(Product::class);
    }

    public function items()
    {
        return $this->hasMany(RecipeItem::class);
    }

    public function creator()
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}
