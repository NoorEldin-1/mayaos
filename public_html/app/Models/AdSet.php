<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class AdSet extends BaseModel
{
    use SoftDeletes;

    protected $fillable = [
        'ad_campaign_id',
        'organization_id',
        'name',
        'daily_budget',
        'lifetime_budget',
        'rf_prediction_id',
        'frequency_cap',
        'billing_event',
        'optimization_goal',
        'bid_strategy',
        'publisher_platforms',
        'targeting',
        'start_time',
        'end_time',
        'status',
        'effective_status',
        'remote_id',
        'error',
    ];

    protected function casts(): array
    {
        return [
            'daily_budget'        => 'integer',
            'lifetime_budget'     => 'integer',
            'frequency_cap'       => 'integer',
            'publisher_platforms' => 'array',
            'targeting'           => 'array',
            'start_time'          => 'datetime',
            'end_time'            => 'datetime',
        ];
    }

    public function campaign(): BelongsTo
    {
        return $this->belongsTo(AdCampaign::class, 'ad_campaign_id');
    }

    public function ads(): HasMany
    {
        return $this->hasMany(Ad::class);
    }
}
