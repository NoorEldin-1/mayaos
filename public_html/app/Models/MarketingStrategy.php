<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class MarketingStrategy extends BaseModel
{
    protected $fillable = [
        'organization_id',
        'brand_name',
        'brand_voice',
        'audience',
        'goals',
        'pillars',
        'channels',
        'weekly_cadence',
        'autopilot',
        'status',
        'image_enabled',
        'image_count',
        'video_enabled',
        'video_count',
        'video_seconds',
        'video_quality',
    ];

    protected function casts(): array
    {
        return [
            'goals'          => 'array',
            'pillars'        => 'array',
            'channels'       => 'array',
            'weekly_cadence' => 'integer',
            'image_enabled'  => 'boolean',
            'image_count'    => 'integer',
            'video_enabled'  => 'boolean',
            'video_count'    => 'integer',
            'video_seconds'  => 'integer',
        ];
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    public function runs(): HasMany
    {
        return $this->hasMany(StrategyRun::class);
    }
}
