<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ErrorLog extends BaseModel
{
    protected $table = 'errors';

    protected $fillable = [
        'message',
        'platform',
        'organization_id',
        'post_id',
        'body',
    ];

    protected function casts(): array
    {
        return [
            'body' => 'array',
        ];
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    public function post(): BelongsTo
    {
        return $this->belongsTo(Post::class);
    }
}
