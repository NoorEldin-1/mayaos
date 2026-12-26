<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;

class UsedCode extends BaseModel
{
    protected $table = 'used_codes';

    protected $fillable = [
        'organization_id',
        'code',
    ];

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }
}
