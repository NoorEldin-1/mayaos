<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Conversation extends BaseModel
{
    /**
     * The fixed preset labels a conversation can be marked with. A conversation
     * may carry several at once (stored as a JSON array in `labels`). The inbox
     * marking bar and the list filter both use exactly this set.
     */
    public const LABELS = [
        'lead',
        'interested',
        'not_interested',
        'customer',
        'vip',
        'follow_up',
        'closed',
        'spam',
    ];

    /** Supported messaging channels. */
    public const CHANNELS = ['whatsapp', 'messenger', 'instagram'];

    protected $fillable = [
        'id',
        'organization_id',
        'integration_id',
        'channel',
        'contact_id',
        'contact_name',
        'contact_avatar',
        'labels',
        'unread_count',
        'last_message_at',
        'last_message_preview',
        'window_expires_at',
        'meta',
    ];

    protected function casts(): array
    {
        return [
            'labels'            => 'array',
            'meta'              => 'array',
            'unread_count'      => 'integer',
            'last_message_at'   => 'datetime',
            'window_expires_at' => 'datetime',
        ];
    }

    public function integration(): BelongsTo
    {
        return $this->belongsTo(Integration::class);
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    public function messages(): HasMany
    {
        return $this->hasMany(Message::class)->orderBy('created_at');
    }

    /**
     * Whether the platform's free-reply (24h) window is still open. Drives the
     * header "Active / Inactive" pill. Outbound sends outside this window may be
     * rejected by Meta (we still attempt them and surface any error).
     */
    public function isWindowOpen(): bool
    {
        return $this->window_expires_at !== null
            && $this->window_expires_at->isFuture();
    }
}
