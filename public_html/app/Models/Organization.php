<?php

namespace App\Models;

use App\Enums\ShortLinkPreference;
use App\Enums\SubscriptionTier;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;
use Laravel\Cashier\Billable;

class Organization extends BaseModel
{
    use Billable, SoftDeletes;

    protected $fillable = [
        'name',
        'description',
        'website',
        'shortlink',
        'content_idea',
        'subscription_tier',
        'subscription_expires_at',
        // Cashier columns
        'stripe_id',
        'pm_type',
        'pm_last_four',
        'trial_ends_at',
    ];

    protected function casts(): array
    {
        return [
            'shortlink'               => ShortLinkPreference::class,
            'subscription_tier'       => SubscriptionTier::class,
            'subscription_expires_at' => 'datetime',
            'trial_ends_at'           => 'datetime',
        ];
    }

    /** Cashier expects this method to identify the billing email. */
    public function stripeEmail(): ?string
    {
        return $this->owner()?->email;
    }

    /** Cashier expects this method to identify the customer name. */
    public function stripeName(): ?string
    {
        return $this->name;
    }

    public function users(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'user_organizations')
            ->withPivot('role', 'disabled')
            ->withTimestamps()
            ->using(UserOrganization::class);
    }

    public function owner(): ?User
    {
        return $this->users()
            ->wherePivot('role', \App\Enums\Role::SUPERADMIN->value)
            ->wherePivot('disabled', false)
            ->first()
            ?? $this->users()->first();
    }

    public function integrations(): HasMany
    {
        return $this->hasMany(Integration::class);
    }

    public function posts(): HasMany
    {
        return $this->hasMany(Post::class);
    }

    public function customers(): HasMany
    {
        return $this->hasMany(Customer::class);
    }

    public function tags(): HasMany
    {
        return $this->hasMany(Tag::class);
    }

    public function comments(): HasMany
    {
        return $this->hasMany(Comment::class);
    }

    public function subscription(): HasOne
    {
        return $this->hasOne(Subscription::class);
    }

    public function credits(): HasMany
    {
        return $this->hasMany(Credit::class);
    }

    public function signatures(): HasMany
    {
        return $this->hasMany(Signature::class);
    }

    public function sets(): HasMany
    {
        return $this->hasMany(PostSet::class);
    }

    public function webhooks(): HasMany
    {
        return $this->hasMany(Webhook::class);
    }

    public function plugs(): HasMany
    {
        return $this->hasMany(Plug::class);
    }

    public function autoposts(): HasMany
    {
        return $this->hasMany(Autopost::class);
    }

    public function thirdParties(): HasMany
    {
        return $this->hasMany(ThirdParty::class);
    }

    public function oauthApps(): HasMany
    {
        return $this->hasMany(OAuthApp::class);
    }
}
