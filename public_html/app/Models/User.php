<?php

namespace App\Models;

use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Contracts\Auth\MustVerifyEmail;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Str;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable implements MustVerifyEmail
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, Notifiable, SoftDeletes, HasApiTokens;

    public $incrementing = false;
    protected $keyType   = 'string';

    protected $fillable = [
        'name',
        'email',
        'email_verified_at',
        'password',
        'provider_name',
        'provider_id',
        'picture_id',
        'isSuperAdmin',
        'timezone',
        'weekly_digest',
        'show_welcome_screen',
        'trial_period_end',
        'notification_prefs',
    ];

    public const DEFAULT_NOTIFICATION_PREFS = [
        'email' => [
            'post_published' => true,
            'post_failed'    => true,
            'weekly_digest'  => false,
        ],
        'push' => [
            'post_published' => false,
            'post_failed'    => true,
        ],
    ];

    protected $hidden = [
        'password',
        'remember_token',
    ];

    protected function casts(): array
    {
        return [
            'email_verified_at'   => 'datetime',
            'password'            => 'hashed',
            'isSuperAdmin'        => 'boolean',
            'weekly_digest'       => 'boolean',
            'show_welcome_screen' => 'boolean',
            'trial_period_end'    => 'datetime',
            'notification_prefs'  => 'array',
        ];
    }

    public function getEffectiveNotificationPrefs(): array
    {
        return array_replace_recursive(
            self::DEFAULT_NOTIFICATION_PREFS,
            $this->notification_prefs ?? [],
        );
    }

    public function wantsEmail(string $event): bool
    {
        return (bool) ($this->getEffectiveNotificationPrefs()['email'][$event] ?? false);
    }

    public function wantsPush(string $event): bool
    {
        return (bool) ($this->getEffectiveNotificationPrefs()['push'][$event] ?? false);
    }

    protected static function booted(): void
    {
        static::creating(function (self $model) {
            if (empty($model->id)) {
                $model->id = (string) Str::uuid();
            }
        });
    }

    public function picture(): BelongsTo
    {
        return $this->belongsTo(Media::class, 'picture_id');
    }

    public function organizations(): BelongsToMany
    {
        return $this->belongsToMany(Organization::class, 'user_organizations')
            ->withPivot('role', 'disabled')
            ->withTimestamps()
            ->using(UserOrganization::class);
    }

    public function notifications(): HasMany
    {
        return $this->hasMany(UserNotification::class);
    }

    public function comments(): HasMany
    {
        return $this->hasMany(Comment::class);
    }

    public function agency(): HasMany
    {
        return $this->hasMany(SocialMediaAgency::class);
    }

    public function oauthAuthorizations(): HasMany
    {
        return $this->hasMany(OAuthAuthorization::class);
    }

    public function sendPasswordResetNotification($token): void
    {
        $this->notify(new \App\Notifications\ResetPasswordNotification($token));
    }

    public function sendEmailVerificationNotification(): void
    {
        $this->notify(new \App\Notifications\VerifyEmailNotification());
    }
}
