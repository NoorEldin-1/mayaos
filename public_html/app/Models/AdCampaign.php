<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class AdCampaign extends BaseModel
{
    use SoftDeletes;

    protected $fillable = [
        'organization_id',
        'integration_id',
        'ad_account_id',
        'provider',
        'name',
        'objective',
        'buying_type',
        'daily_budget',
        'lifetime_budget',
        'bid_strategy',
        'special_ad_categories',
        'status',
        'effective_status',
        'remote_id',
        'error',
    ];

    protected function casts(): array
    {
        return [
            'special_ad_categories' => 'array',
            'daily_budget'          => 'integer',
            'lifetime_budget'       => 'integer',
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

    public function adSets(): HasMany
    {
        return $this->hasMany(AdSet::class);
    }
}
