<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Webhook extends BaseModel
{
    use SoftDeletes;

    protected $fillable = [
        'organization_id',
        'name',
        'url',
    ];

    protected function casts(): array
    {
        return [];
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    public function integrations(): BelongsToMany
    {
        return $this->belongsToMany(Integration::class, 'integrations_webhooks');
    }
}
