<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PageMetric extends BaseModel
{
    protected $fillable = [
        'integration_id',
        'account_key',
        'organization_id',
        'date',
        'followers',
        'reach',
        'impressions',
        'engagement',
        'profile_views',
        'counters',
        'fetched_at',
    ];

    protected function casts(): array
    {
        return [
            'date'          => 'date',
            'followers'     => 'integer',
            'reach'         => 'integer',
            'impressions'   => 'integer',
            'engagement'    => 'integer',
            'profile_views' => 'integer',
            'counters'      => 'array',
            'fetched_at'    => 'datetime',
        ];
    }

    public function integration(): BelongsTo
    {
        return $this->belongsTo(Integration::class);
    }
}
