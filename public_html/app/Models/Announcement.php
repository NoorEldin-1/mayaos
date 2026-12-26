<?php

namespace App\Models;

use App\Enums\AnnouncementColor;

class Announcement extends BaseModel
{
    protected $fillable = [
        'title',
        'description',
        'color',
    ];

    protected function casts(): array
    {
        return [
            'color' => AnnouncementColor::class,
        ];
    }
}
