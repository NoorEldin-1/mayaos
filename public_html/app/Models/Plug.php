<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Plug extends BaseModel
{
    protected $fillable = [
        'organization_id',
        'plug_function',
        'data',
        'integration_id',
        'activated',
    ];

    protected function casts(): array
    {
        return [
            'data'      => 'array',
            'activated' => 'boolean',
        ];
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    public function integration(): BelongsTo
    {
        return $this->belongsTo(Integration::class);
    }
}
