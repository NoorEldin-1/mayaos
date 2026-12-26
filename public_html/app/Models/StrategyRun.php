<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;

class StrategyRun extends BaseModel
{
    protected $fillable = [
        'organization_id',
        'marketing_strategy_id',
        'user_id',
        'type',
        'status',
        'summary',
        'data',
        'posts_created',
        'error',
    ];

    protected function casts(): array
    {
        return [
            'data'          => 'array',
            'posts_created' => 'integer',
        ];
    }

    public function strategy(): BelongsTo
    {
        return $this->belongsTo(MarketingStrategy::class, 'marketing_strategy_id');
    }
}
