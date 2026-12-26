<?php

namespace App\Models;

class AdFormDraft extends BaseModel
{
    protected $fillable = [
        'user_id',
        'organization_id',
        'data',
    ];

    protected function casts(): array
    {
        return [
            'data' => 'array',
        ];
    }
}
