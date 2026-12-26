<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Credit extends BaseModel
{
    protected $fillable = [
        'organization_id',
        'package_id',
        'quantity',
    ];

    protected function casts(): array
    {
        return [
            'quantity' => 'integer',
        ];
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }
}
