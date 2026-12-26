<?php

namespace App\Models;

use App\Casts\EncryptedString;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Integration extends BaseModel
{
    use SoftDeletes;

    protected $keyType   = 'string';
    public $incrementing = false;

    protected $fillable = [
        'id',
        'customer_id',
        'organization_id',
        'name',
        'identifier',
        'provider_identifier',
        'refresh_token',
        'access_token',
        'token_expiration',
        'refresh_token_expiration',
        'username',
        'additional_settings',
        'disabled',
        'profile_picture',
        'posting_times',
        'inBetweenSteps',
    ];

    // Never expose secrets via API responses
    protected $hidden = [
        'access_token',
        'refresh_token',
        'additional_settings',
    ];

    protected function casts(): array
    {
        return [
            'refresh_token'             => EncryptedString::class,
            'access_token'              => EncryptedString::class,
            'token_expiration'          => 'datetime',
            'refresh_token_expiration'  => 'datetime',
            'additional_settings'       => 'array',
            'posting_times'             => 'array',
            'disabled'                  => 'boolean',
            'inBetweenSteps'            => 'boolean',
        ];
    }

    protected static function booted(): void
    {
        // IDs for integrations are CUID strings — set externally, not auto-generated here.
        // Cache invalidation: any write to an Integration row flushes the org's cached list.
        $forget = function (Integration $i): void {
            if ($i->organization_id) {
                \App\Repositories\IntegrationRepository::forgetOrgCache($i->organization_id);
                // Also drop the Paid Ads page's aggregated ad-account list so a
                // disabled/disconnected Meta connection's accounts vanish immediately.
                \Illuminate\Support\Facades\Cache::forget('ads:accounts:'.$i->organization_id);
            }
        };
        static::saved($forget);
        static::deleted($forget);
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    public function customer(): BelongsTo
    {
        return $this->belongsTo(Customer::class);
    }

    public function posts(): HasMany
    {
        return $this->hasMany(Post::class);
    }

    public function plugs(): HasMany
    {
        return $this->hasMany(Plug::class);
    }

    public function webhooks(): BelongsToMany
    {
        return $this->belongsToMany(Webhook::class, 'integrations_webhooks');
    }
}
