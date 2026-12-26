<?php

namespace App\Models;

use App\Enums\PostState;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Post extends BaseModel
{
    use SoftDeletes;

    protected $keyType   = 'string';
    public $incrementing = false;

    protected $fillable = [
        'id',
        'organization_id',
        'strategy_id',
        'source',
        'integration_id',
        'parent_post_id',
        'content',
        'state',
        'published_at',
        'notify',
        'submitted_for_order_approval',
        'release_id',
        'release_url',
        'error',
        'image',
        'settings',
    ];

    protected function casts(): array
    {
        return [
            'state'                        => PostState::class,
            'published_at'                 => 'datetime',
            'notify'                       => 'boolean',
            'submitted_for_order_approval' => 'boolean',
            'image'                        => 'array',
            'settings'                     => 'array',
        ];
    }

    protected static function booted(): void
    {
        // CUID IDs set externally
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    public function integration(): BelongsTo
    {
        return $this->belongsTo(Integration::class);
    }

    public function parentPost(): BelongsTo
    {
        return $this->belongsTo(Post::class, 'parent_post_id');
    }

    public function childPosts(): HasMany
    {
        return $this->hasMany(Post::class, 'parent_post_id');
    }

    public function tags(): BelongsToMany
    {
        return $this->belongsToMany(Tag::class, 'tags_posts');
    }

    public function comments(): HasMany
    {
        return $this->hasMany(Comment::class);
    }

    public function metric(): \Illuminate\Database\Eloquent\Relations\HasOne
    {
        return $this->hasOne(PostMetric::class);
    }
}
