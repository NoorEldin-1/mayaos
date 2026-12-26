<?php

namespace App\Models;

use App\Enums\Role;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\Pivot;
use Illuminate\Support\Str;

class UserOrganization extends Pivot
{
    public $incrementing = false;
    protected $keyType   = 'string';
    public $timestamps   = true;

    protected $table = 'user_organizations';

    protected $fillable = [
        'user_id',
        'organization_id',
        'role',
        'disabled',
    ];

    protected function casts(): array
    {
        return [
            'role'     => Role::class,
            'disabled' => 'boolean',
        ];
    }

    protected static function booted(): void
    {
        static::creating(function (self $model) {
            if (empty($model->id)) {
                $model->id = (string) Str::uuid();
            }
        });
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
