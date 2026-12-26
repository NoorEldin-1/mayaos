<?php

namespace App\Models;

use App\Casts\EncryptedString;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class OAuthAuthorization extends BaseModel
{
    protected $table = 'oauth_authorizations';

    protected $fillable = [
        'oauth_app_id',
        'user_id',
        'organization_id',
        'access_token',
        'authorization_code',
        'code_expires_at',
        'revoked_at',
    ];

    protected $hidden = ['access_token', 'authorization_code'];

    protected function casts(): array
    {
        return [
            'access_token'    => EncryptedString::class,
            'code_expires_at' => 'datetime',
            'revoked_at'      => 'datetime',
        ];
    }

    public function oauthApp(): BelongsTo
    {
        return $this->belongsTo(OAuthApp::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }
}
