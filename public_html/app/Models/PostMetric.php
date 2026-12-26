<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PostMetric extends BaseModel
{
    protected $fillable = [
        'post_id',
        'integration_id',
        'reach',
        'impressions',
        'likes',
        'comments',
        'shares',
        'clicks',
        'fetched_at',
    ];

    protected function casts(): array
    {
        return [
            'reach'       => 'integer',
            'impressions' => 'integer',
            'likes'       => 'integer',
            'comments'    => 'integer',
            'shares'      => 'integer',
            'clicks'      => 'integer',
            'fetched_at'  => 'datetime',
        ];
    }

    public function post(): BelongsTo
    {
        return $this->belongsTo(Post::class);
    }
}
