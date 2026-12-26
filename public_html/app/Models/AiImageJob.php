<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;

class AiImageJob extends BaseModel
{
    protected $fillable = [
        'organization_id',
        'user_id',
        'prompt',
        'status',
        'media_id',
        'error',
    ];

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    public function media(): BelongsTo
    {
        return $this->belongsTo(Media::class);
    }
}
