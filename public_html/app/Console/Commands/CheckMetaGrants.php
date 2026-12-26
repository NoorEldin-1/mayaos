<?php

namespace App\Console\Commands;

use App\Integrations\Support\MetaGrantCheck;
use App\Models\Integration;
use Illuminate\Console\Command;

/**
 * Daily sweep of the shared Meta grant: flags Facebook / Messenger / Instagram
 * cards whose Page or Instagram account was dropped (by a later Meta login, or
 * by the user removing access in Facebook's Business integrations settings),
 * and clears the flag once access is back.
 */
class CheckMetaGrants extends Command
{
    protected $signature   = 'integrations:check-meta-grants';
    protected $description = 'Flag Meta connections that lost access to their Page or Instagram account';

    public function handle(MetaGrantCheck $check): int
    {
        $orgs = Integration::whereIn('identifier', MetaGrantCheck::IDENTIFIERS)
            ->distinct()
            ->pluck('organization_id');

        $broken = 0;
        foreach ($orgs as $orgId) {
            try {
                $broken += count($check->run((string) $orgId));
            } catch (\Throwable $e) {
                $this->warn("Org {$orgId}: {$e->getMessage()}");
            }
        }

        $this->info("Checked {$orgs->count()} organization(s); {$broken} Meta connection(s) need reconnecting.");

        return self::SUCCESS;
    }
}
