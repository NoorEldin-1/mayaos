<?php

namespace App\Models;

use App\Casts\EncryptedString;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class OAuthApp extends BaseModel
{
    use SoftDeletes;

    protected $table = 'oauth_apps';

    protected $fillable = [
        'organization_id',
        'name',
        'description',
        'redirect_url',
        'client_id',
        'client_secret',
    ];

    protected $hidden = ['client_secret'];

    protected function casts(): array
    {
        return [
            'client_secret' => EncryptedString::class,
        ];
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    public function authorizations(): HasMany
    {
        return $this->hasMany(OAuthAuthorization::class);
    }
}
