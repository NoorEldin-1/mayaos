<?php

namespace App\Integrations\Contracts;

use App\Models\Integration;

/**
 * A provider whose publish call only *starts* the publish: the platform keeps
 * processing the media afterwards and can still reject it.
 *
 * When publish() returns before the platform confirms, it lists the ids to
 * re-check under 'verify'. VerifyPublishedPostJob then polls publishStatus()
 * and flips the post to ERROR if the platform ultimately refuses it.
 */
interface VerifiesPublish
{
    /**
     * @return array{state: 'complete'|'failed'|'processing', reason?: string}
     */
    public function publishStatus(Integration $integration, string $publishId): array;
}
