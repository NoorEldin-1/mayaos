<?php

namespace App\Models;

use App\Casts\EncryptedString;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

class ThirdParty extends BaseModel
{
    use SoftDeletes;

    protected $table = 'third_party';

    protected $fillable = [
        'organization_id',
        'identifier',
        'name',
        'internal_id',
        'api_key',
    ];

    protected function casts(): array
    {
        return [
            'api_key' => EncryptedString::class,
        ];
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }
}
