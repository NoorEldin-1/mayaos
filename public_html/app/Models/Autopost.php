<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

class Autopost extends BaseModel
{
    use SoftDeletes;

    // The migration creates the singular `autopost` table; without this the
    // model defaults to `autoposts` and the hourly ProcessAutopostsJob fails.
    protected $table = 'autopost';

    protected $fillable = [
        'organization_id',
        'title',
        'content',
        'on_slot',
        'sync_last',
        'url',
        'last_url',
        'active',
        'add_picture',
        'generate_content',
        'integrations',
    ];

    protected function casts(): array
    {
        return [
            'on_slot'          => 'boolean',
            'sync_last'        => 'boolean',
            'active'           => 'boolean',
            'add_picture'      => 'boolean',
            'generate_content' => 'boolean',
            'integrations'     => 'array',
        ];
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }
}
