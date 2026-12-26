<?php

namespace App\Models;

class PopularPost extends BaseModel
{
    protected $table = 'popular_posts';

    protected $fillable = [
        'category',
        'topic',
        'content',
        'hook',
    ];
}
