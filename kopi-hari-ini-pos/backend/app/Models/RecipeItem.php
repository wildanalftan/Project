<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class RecipeItem extends Model
{
    protected $fillable = ['recipe_version_id', 'ingredient_id', 'qty'];

    protected function casts(): array
    {
        return ['qty' => 'float'];
    }

    public function version()
    {
        return $this->belongsTo(RecipeVersion::class, 'recipe_version_id');
    }

    public function ingredient()
    {
        return $this->belongsTo(Product::class, 'ingredient_id');
    }
}
