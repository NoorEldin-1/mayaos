<?php

namespace App\Integrations\Support;

use App\Models\Integration;
use App\Repositories\IntegrationRepository;
use Illuminate\Http\Client\Pool;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * Meta keeps ONE grant per (app, Facebook user). Every Facebook-Login connect
 * (Facebook Page, Page Insights, Messenger, Instagram, Instagram Page Insights,
 * Instagram DM) replaces the Pages / Instagram accounts ticked for each
 * permission in its configuration, so a later login can silently cut access
 * a sibling card relies on.
 *
 * This reads the live grant (debug_token granular_scopes) for every Meta card
 * of an organization and flags — in additional_settings.meta_access_lost — the
 * cards whose Page or Instagram account is no longer in it. A card that passes
 * has the flag cleared, so a repairing login heals the badge automatically.
 */
final class MetaGrantCheck
{
    public const IDENTIFIERS = [
        'facebook', 'facebook_page_insights', 'messenger',
        'instagram', 'instagram_page_insights', 'instagram_dm',
    ];

    /** Permission → which of the card's targets it must list. */
    private const NEEDS = [
        'facebook' => [
            'page' => ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
        ],
        'facebook_page_insights' => [
            'page' => ['pages_show_list', 'pages_read_engagement'],
        ],
        'messenger' => [
            'page' => ['pages_show_list', 'pages_messaging', 'pages_manage_metadata'],
        ],
        'instagram' => [
            'instagram' => ['instagram_basic', 'instagram_content_publish'],
            'page'      => ['pages_show_list', 'pages_read_engagement'],
        ],
        'instagram_page_insights' => [
            'instagram' => ['instagram_basic', 'instagram_manage_insights'],
            'page'      => ['pages_show_list', 'pages_read_engagement'],
        ],
        'instagram_dm' => [
            'instagram' => ['instagram_basic', 'instagram_manage_messages'],
            'page'      => ['pages_show_list', 'pages_manage_metadata'],
        ],
    ];

    /**
     * Check every Meta card of the organization and update its flag.
     *
     * @return list<Integration> the cards that currently lack access
     */
    public function run(string $orgId): array
    {
        $cards = Integration::where('organization_id', $orgId)
            ->whereIn('identifier', self::IDENTIFIERS)
            ->get();

        $plans = [];
        foreach ($cards as $card) {
            $plan = $this->plan($card);
            if ($plan !== null) {
                $plans[] = [$card, $plan];
            }
        }

        if ($plans === []) {
            return [];
        }

        $grants = $this->grants(array_map(fn ($p) => $p[1], $plans));
        $broken = [];
        $changed = false;

        foreach ($plans as [$card, $plan]) {
            $grant = $grants[$plan['key']] ?? null;
            if ($grant === null) {
                continue; // Meta did not answer — never flag on a network error.
            }

            $missing = $this->missing($card->identifier, $plan, $grant);
            $changed = $this->flag($card, $missing) || $changed;

            if ($missing !== []) {
                $broken[] = $card;
            }
        }

        if ($changed) {
            IntegrationRepository::forgetOrgCache($orgId);
        }

        return $broken;
    }

    /**
     * What the stored flag says for a card: the kinds of access it lost
     * ('page', 'instagram', 'token'), or null when it is fine.
     *
     * @return list<string>|null
     */
    public static function lostFor(Integration $integration): ?array
    {
        $lost = ($integration->additional_settings ?? [])['meta_access_lost'] ?? null;

        return is_array($lost) && ($lost['missing'] ?? []) !== [] ? array_values($lost['missing']) : null;
    }

    /**
     * The user token, app credentials and targets to check for one card, or
     * null when the card is not a Facebook-Login card (e.g. a legacy
     * Instagram-Login connection).
     *
     * @return array{key:string,token:string,app:string,page:?string,instagram:?string}|null
     */
    private function plan(Integration $card): ?array
    {
        $settings = $card->additional_settings ?? [];
        $isInstagram = str_starts_with($card->identifier, 'instagram');

        if ($isInstagram && ($settings['login'] ?? null) !== 'facebook') {
            return null;
        }

        $token = match ($card->identifier) {
            'facebook', 'facebook_page_insights' => (string) $card->access_token,
            default => (string) ($settings['user_token'] ?? ''),
        };

        $page = match ($card->identifier) {
            'facebook', 'facebook_page_insights' => $settings['selected_page_id'] ?? null,
            'messenger' => $card->provider_identifier,
            default => $settings['page_id'] ?? null,
        };

        $app = $this->appToken($card->identifier);

        if ($token === '' || $app === null) {
            return null;
        }

        return [
            'key'       => hash('sha256', $app.'|'.$token),
            'token'     => $token,
            'app'       => $app,
            'page'      => filled($page) ? (string) $page : null,
            'instagram' => $isInstagram ? (string) $card->provider_identifier : null,
        ];
    }

    /**
     * debug_token for each distinct token, concurrently.
     *
     * @param  list<array{key:string,token:string,app:string}>  $plans
     * @return array<string, array<string,mixed>> key → debug_token data
     */
    private function grants(array $plans): array
    {
        $unique = [];
        foreach ($plans as $plan) {
            $unique[$plan['key']] = $plan;
        }

        $version = (string) config('services.instagram.graph_version', 'v22.0');
        $version = str_starts_with($version, 'v') ? $version : 'v'.$version;
        $url = "https://graph.facebook.com/{$version}/debug_token";

        $responses = Http::pool(fn (Pool $pool) => array_map(
            fn (array $plan) => $pool->as($plan['key'])->timeout(20)->get($url, [
                'input_token'  => $plan['token'],
                'access_token' => $plan['app'],
            ]),
            array_values($unique),
        ));

        $grants = [];
        foreach ($responses as $key => $response) {
            if ($response instanceof Response && $response->successful() && is_array($response->json('data'))) {
                $grants[$key] = $response->json('data');
            }
        }

        // A system-user token (Unified login) belongs to the client's business
        // portfolio and reports its permissions as covering "all" assets; the
        // Instagram accounts it can really reach are its assigned accounts.
        $systemUser = array_filter(
            $unique,
            fn (array $plan) => ($grants[$plan['key']]['type'] ?? null) === 'SYSTEM_USER',
        );

        if ($systemUser !== []) {
            $assigned = Http::pool(fn (Pool $pool) => array_map(
                fn (array $plan) => $pool->as($plan['key'])->timeout(20)->get(
                    "https://graph.facebook.com/{$version}/me/assigned_instagram_accounts",
                    ['fields' => 'id', 'limit' => 200, 'access_token' => $plan['token']],
                ),
                array_values($systemUser),
            ));

            foreach ($assigned as $key => $response) {
                if ($response instanceof Response && $response->successful()) {
                    $grants[$key]['_assigned_instagram'] = array_map(
                        fn (array $a) => (string) ($a['id'] ?? ''),
                        $response->json('data') ?? [],
                    );
                }
            }

            // Pages likewise: the ones listed on the token itself or assigned
            // to the system user. Unknown (both calls failed) flags nothing.
            $pageCalls = Http::pool(function (Pool $pool) use ($systemUser, $version) {
                $calls = [];
                foreach ($systemUser as $plan) {
                    foreach (['accounts', 'assigned_pages'] as $edge) {
                        $calls[] = $pool->as($plan['key'].'|'.$edge)->timeout(20)->get(
                            "https://graph.facebook.com/{$version}/me/{$edge}",
                            ['fields' => 'id', 'limit' => 200, 'access_token' => $plan['token']],
                        );
                    }
                }

                return $calls;
            });

            foreach ($pageCalls as $name => $response) {
                if (! $response instanceof Response || ! $response->successful()) {
                    continue;
                }
                $key = substr((string) $name, 0, strrpos((string) $name, '|'));
                $grants[$key]['_assigned_pages'] = array_values(array_unique([
                    ...($grants[$key]['_assigned_pages'] ?? []),
                    ...array_map(fn (array $p) => (string) ($p['id'] ?? ''), $response->json('data') ?? []),
                ]));
            }
        }

        return $grants;
    }

    /**
     * @param  array{page:?string,instagram:?string}  $plan
     * @param  array<string,mixed>  $grant
     * @return list<string>
     */
    private function missing(string $identifier, array $plan, array $grant): array
    {
        if (! ($grant['is_valid'] ?? false)) {
            return ['token'];
        }

        $scopes = $grant['scopes'] ?? [];
        $targets = [];
        foreach ($grant['granular_scopes'] ?? [] as $entry) {
            // No target_ids = the permission covers every asset ("all current and future").
            $targets[$entry['scope'] ?? ''] = isset($entry['target_ids'])
                ? array_map('strval', $entry['target_ids'])
                : null;
        }

        $missing = [];

        // System-user token: the account must still be assigned to it. (Its
        // permission list says "all", so the target lists below can't tell.)
        $assigned = $grant['_assigned_instagram'] ?? null;
        if (is_array($assigned) && $plan['instagram'] !== null && ! in_array($plan['instagram'], $assigned, true)) {
            $missing[] = 'instagram';
        }

        $pages = $grant['_assigned_pages'] ?? null;
        if (is_array($pages) && $plan['page'] !== null && ! in_array((string) $plan['page'], $pages, true)) {
            $missing[] = 'page';
        }

        foreach (self::NEEDS[$identifier] ?? [] as $kind => $permissions) {
            if (in_array($kind, $missing, true)) {
                continue;
            }
            $target = $plan[$kind] ?? null;
            if ($target === null) {
                continue;
            }

            foreach ($permissions as $permission) {
                $declined = ! in_array($permission, $scopes, true);
                $list = $targets[$permission] ?? null;

                if ($declined || ($list !== null && ! in_array($target, $list, true))) {
                    $missing[] = $kind;
                    break;
                }
            }
        }

        return $missing;
    }

    /**
     * Store or clear the flag. Returns whether anything changed.
     *
     * @param  list<string>  $missing
     */
    private function flag(Integration $card, array $missing): bool
    {
        $settings = $card->additional_settings ?? [];
        $had = self::lostFor($card);

        if ($missing === []) {
            if ($had === null) {
                return false;
            }
            unset($settings['meta_access_lost']);
        } else {
            if ($had === $missing) {
                return false;
            }
            $settings['meta_access_lost'] = ['missing' => $missing, 'at' => now()->toIso8601String()];
        }

        $card->additional_settings = $settings;
        $card->save();

        return true;
    }

    /** app_id|app_secret for the card's own Meta app (falls back to the Facebook app). */
    private function appToken(string $identifier): ?string
    {
        $keys = array_unique([
            $identifier,
            str_starts_with($identifier, 'instagram') ? 'instagram' : 'facebook',
            'facebook',
        ]);

        foreach ($keys as $key) {
            $id = config("services.{$key}.client_id");
            $secret = config("services.{$key}.client_secret");
            if (filled($id) && filled($secret)) {
                return $id.'|'.$secret;
            }
        }

        return null;
    }
}
