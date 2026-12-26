<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

class Ad extends BaseModel
{
    use SoftDeletes;

    protected $fillable = [
        'ad_set_id',
        'organization_id',
        'name',
        'creative',
        'remote_creative_id',
        'remote_id',
        'status',
        'effective_status',
        'error',
    ];

    protected function casts(): array
    {
        return [
            'creative' => 'array',
        ];
    }

    public function adSet(): BelongsTo
    {
        return $this->belongsTo(AdSet::class);
    }
}
