<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

class SocialMediaAgency extends BaseModel
{
    use SoftDeletes;

    protected $table = 'social_media_agency';

    protected $fillable = [
        'user_id',
        'name',
        'logo_id',
        'website',
        'slug',
        'social_links',
        'description',
        'approved',
    ];

    protected function casts(): array
    {
        return [
            'social_links' => 'array',
            'approved'     => 'boolean',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function logo(): BelongsTo
    {
        return $this->belongsTo(Media::class, 'logo_id');
    }
}
