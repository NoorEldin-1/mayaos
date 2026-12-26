<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Mention extends Model
{
    public $timestamps  = false;
    public $incrementing = false;

    protected $primaryKey = null;

    protected $fillable = [
        'name',
        'username',
        'platform',
        'image',
    ];
}
