<?php

namespace App\Models;

use App\Enums\Period;
use App\Enums\SubscriptionTier;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

class Subscription extends BaseModel
{
    use SoftDeletes;

    protected $fillable = [
        'organization_id',
        'identifier',
        'period',
        'type',
        'provider_id',
        'canceling',
        'status',
        'next_cycle',
        'billing_address',
        'total_channels_override',
    ];

    protected function casts(): array
    {
        return [
            'period'          => Period::class,
            'type'            => SubscriptionTier::class,
            'canceling'       => 'boolean',
            'next_cycle'      => 'datetime',
            'billing_address' => 'array',
        ];
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }
}
