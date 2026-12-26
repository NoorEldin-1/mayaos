<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ExistingPlugData extends BaseModel
{
    protected $table = 'existing_plug_data';

    protected $fillable = [
        'integration_id',
        'method_name',
        'value',
    ];

    public function integration(): BelongsTo
    {
        return $this->belongsTo(Integration::class);
    }
}
