<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Integrations\Contracts\MessagingProvider;
use App\Integrations\IntegrationManager;
use App\Integrations\Providers\BlueskyIntegration;
use App\Integrations\Providers\WhatsAppIntegration;
use App\Models\Integration;
use App\Models\Organization;
use App\Integrations\Support\MetaGrantCheck;
use App\Repositories\IntegrationRepository;
use App\Services\IntegrationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Log;

class IntegrationController extends Controller
{
    public function __construct(
        private readonly IntegrationService $integrationService,
        private readonly IntegrationManager $manager,
    ) {}

    /**
     * Connections for the organization.
     *
     * `?organic=1` returns social posting channels only — no paid-ads or
     * messaging connections. Callers that offer a channel to post to (composer,
     * calendar, strategy) must pass it; the Integrations page, which manages
     * every connection type, must not.
     */
    public function index(Request $request): JsonResponse
    {
        $org = $this->currentOrg();

        // Organic channels are what the repository returns by default — it
        // already excludes the non-organic identifiers.
        $integrations = $this->integrationService->forOrganization($org->id);

        if (! $request->boolean('organic')) {
            $integrations = $integrations->concat(
                Integration::where('organization_id', $org->id)
                    ->whereIn('identifier', array_merge(
                        IntegrationRepository::ADS_IDENTIFIERS,
                        IntegrationRepository::MESSAGING_IDENTIFIERS,
                        IntegrationRepository::INSIGHTS_IDENTIFIERS,
                    ))
                    ->get()
            );
        }

        return response()->json(
            $integrations
                ->map(fn (Integration $integration) => $this->integrationPayload($integration))
                ->values()
        );
    }

    public function show(string $id): JsonResponse
    {
        $org = $this->currentOrg();
        $integration = $this->integrationService->findOrFail($id);

        abort_unless($integration->organization_id === $org->id, 404);

        return response()->json($this->integrationPayload($integration));
    }

    public function redirect(string $identifier): RedirectResponse
    {
        $provider = $this->manager->get($identifier);

        try {
            return redirect($provider->redirectUrl());
        } catch (\RuntimeException $e) {
            // e.g. the platform app's keys are not configured yet.
            return redirect('/integrations')->with('error', $e->getMessage());
        }
    }

    /**
     * One card per NEW Page in a Facebook authorization — the same fan-out for
     * the posting connection and the insights connection.
     *
     * Pages that already have a card OF THE SAME TYPE are excluded — they are
     * in the grant only because Meta requires re-selecting them on every
     * same-account authorization. None remaining is an error rather than a
     * silent duplicate. Each card keeps the full grant in its settings, so the
     * per-card Publishing Page selector keeps working.
     *
     * @param  array<string,mixed>  $data
     */
    private function createFacebookPageConnections(string $orgId, string $identifier, array $data): RedirectResponse
    {
        $already = Integration::where('organization_id', $orgId)
            ->where('identifier', $identifier)
            ->get()
            ->map(fn (Integration $i) => (string) ($i->additional_settings['selected_page_id'] ?? $i->username))
            ->filter()
            ->all();

        $candidates = collect($data['additional_settings']['pages'] ?? [])
            ->filter(fn (array $page) => ! in_array((string) ($page['id'] ?? ''), $already, true))
            ->values();

        $label = $this->manager->get($identifier)->name();

        if ($candidates->isEmpty()) {
            return redirect('/integrations')->with(
                'error',
                "Every Page in that authorization already has a {$label} connection — nothing new to add. "
                .'Remove an existing card first if you meant to replace it.'
            );
        }

        $names = [];

        foreach ($candidates as $page) {
            $this->integrationService->createWithCuid(array_merge(
                $this->applyInsightsPage($data, [
                    'page_id' => (string) $page['id'],
                    'name'    => (string) ($page['name'] ?? $page['id']),
                    'picture' => data_get($page, 'picture.data.url')
                        ?: (is_string($page['picture'] ?? null) ? $page['picture'] : null),
                ]),
                ['organization_id' => $orgId, 'identifier' => $identifier],
            ));

            $names[] = (string) ($page['name'] ?? $page['id']);
        }

        IntegrationRepository::forgetOrgCache($orgId);

        return redirect('/integrations')->with(
            'success',
            count($names) === 1
                ? "{$label} connected for {$names[0]}."
                : "{$label} connected for ".count($names).' Pages: '.implode(', ', $names).'.'
        );
    }

    /** Username, or the name when the username is a numeric Page id (Facebook, Messenger). */
    private function displayName(array $account): string
    {
        $username = (string) ($account['username'] ?? '');

        return $username !== '' && ! ctype_digit($username)
            ? $username
            : (string) ($account['name'] ?? $account['provider_identifier'] ?? '');
    }

    /**
     * Optional provider hook run after a card is created or refreshed (e.g.
     * Instagram DM subscribing the account to the webhook). A failure there
     * is logged and never fails the connection itself.
     */
    private function afterCardSaved(string $identifier, Integration $card): void
    {
        $provider = $this->manager->get($identifier);
        if (! method_exists($provider, 'afterCardSaved')) {
            return;
        }

        try {
            $provider->afterCardSaved($card);
        } catch (\Throwable $e) {
            Log::warning('integrations.after_save_failed', ['identifier' => $identifier, 'card' => $card->id, 'error' => $e->getMessage()]);
        }
    }

    /**
     * One card per account in a multi-account authorization (Instagram via
     * Unified login). Existing cards — including soft-deleted ones — for the
     * same account are refreshed, so reconnecting never duplicates.
     *
     * @param  array<int, array<string,mixed>>  $accounts
     */
    private function upsertAccountConnections(string $orgId, string $identifier, array $accounts): RedirectResponse
    {
        $label = $this->manager->get($identifier)->name();
        $added = [];
        $refreshed = [];

        foreach ($accounts as $account) {
            $existing = Integration::withTrashed()
                ->where('organization_id', $orgId)
                ->where('identifier', $identifier)
                ->where('provider_identifier', (string) ($account['provider_identifier'] ?? ''))
                ->first();

            $display = $this->displayName($account);

            if ($existing) {
                if ($existing->trashed()) {
                    $existing->restore();
                }
                $existing->fill($account);
                $existing->disabled = false;
                $existing->save();
                $this->afterCardSaved($identifier, $existing);
                $refreshed[] = $display;

                continue;
            }

            $card = $this->integrationService->createWithCuid(array_merge($account, [
                'organization_id' => $orgId,
                'identifier'      => $identifier,
            ]));
            $this->afterCardSaved($identifier, $card);
            $added[] = $display;
        }

        IntegrationRepository::forgetOrgCache($orgId);

        $parts = [];
        if ($added) {
            $parts[] = "{$label} connected for ".implode(', ', $added).'.';
        }
        if ($refreshed) {
            $parts[] = 'Reconnected: '.implode(', ', $refreshed).'.';
        }

        return redirect('/integrations')->with('success', implode(' ', $parts));
    }

    /**
     * Unified login (system-user token): the token lists every account ever
     * shared with the app, so it can't tell us what was ticked in this login.
     * Cards that already exist get the fresh token; accounts without a card
     * wait for the user to choose (GET/POST /api/integrations/pending), so a
     * card the user removed never comes back on its own.
     *
     * @param  array<int, array<string,mixed>>  $accounts
     */
    private function stagePendingAccounts(string $orgId, string $identifier, array $accounts): RedirectResponse
    {
        $label = $this->manager->get($identifier)->name();
        $refreshed = [];
        $pending = [];

        foreach ($accounts as $account) {
            $card = Integration::where('organization_id', $orgId)
                ->where('identifier', $identifier)
                ->where('provider_identifier', (string) ($account['provider_identifier'] ?? ''))
                ->first();

            if ($card) {
                $card->fill($account);
                $card->save();
                $this->afterCardSaved($identifier, $card);
                $refreshed[] = $this->displayName($account);
            } elseif (! in_array((string) ($account['provider_identifier'] ?? ''), (array) config('services.meta_hidden_accounts', []), true)) {
                // Accounts hidden by the admin (META_HIDDEN_ACCOUNTS) are never offered.
                $pending[] = $account;
            }
        }

        IntegrationRepository::forgetOrgCache($orgId);

        if ($pending !== []) {
            Cache::put(
                $this->pendingKey($orgId),
                Crypt::encryptString(json_encode(['identifier' => $identifier, 'accounts' => $pending])),
                now()->addMinutes(30),
            );
        }

        $message = $refreshed
            ? "{$label} reconnected: ".implode(', ', $refreshed).'.'
            : "{$label}: signed in.";

        return redirect('/integrations')->with('success', $pending ? $message.' Choose which new accounts to add.' : $message);
    }

    /** Accounts from the last Unified login that are waiting for the user's choice. */
    public function pendingAccounts(): JsonResponse
    {
        $org = $this->currentOrg();
        $pending = $this->readPending($org->id);

        if ($pending === null) {
            return response()->json(null);
        }

        $removed = Integration::onlyTrashed()
            ->where('organization_id', $org->id)
            ->where('identifier', $pending['identifier'])
            ->pluck('provider_identifier')
            ->map(fn ($id) => (string) $id)
            ->all();

        return response()->json([
            'identifier' => $pending['identifier'],
            'label'      => $this->manager->get($pending['identifier'])->name(),
            'accounts'   => array_map(fn (array $a) => [
                'id'                 => (string) $a['provider_identifier'],
                // Facebook Pages' "username" is the numeric Page id: show the name only.
                'username'           => ctype_digit((string) ($a['username'] ?? '')) ? null : ($a['username'] ?? null),
                'name'               => $a['name'] ?? null,
                'picture'            => $a['profile_picture'] ?? null,
                'previously_removed' => in_array((string) $a['provider_identifier'], $removed, true),
            ], $pending['accounts']),
        ]);
    }

    /** Add cards for the accounts the user ticked; forget the rest. */
    public function confirmPendingAccounts(Request $request): JsonResponse
    {
        $org = $this->currentOrg();
        $ids = array_map('strval', (array) $request->input('ids', []));
        $pending = $this->readPending($org->id);
        Cache::forget($this->pendingKey($org->id));

        if ($pending === null) {
            return response()->json(['message' => 'Nothing to add — connect again.'], 410);
        }

        $chosen = array_values(array_filter(
            $pending['accounts'],
            fn (array $a) => in_array((string) $a['provider_identifier'], $ids, true),
        ));

        if ($chosen === []) {
            return response()->json(['message' => 'No accounts added.']);
        }

        $response = $this->upsertAccountConnections($org->id, $pending['identifier'], $chosen);

        // The message is shown in the window's place; don't also flash it to the next page load.
        $message = (string) $response->getSession()?->pull('success');

        return response()->json(['message' => $message]);
    }

    public function discardPendingAccounts(): JsonResponse
    {
        Cache::forget($this->pendingKey($this->currentOrg()->id));

        return response()->json(['message' => 'Discarded.']);
    }

    private function pendingKey(string $orgId): string
    {
        return 'integrations:pending:'.$orgId.':'.auth()->id();
    }

    /** @return array{identifier:string,accounts:array<int,array<string,mixed>>}|null */
    private function readPending(string $orgId): ?array
    {
        $raw = Cache::get($this->pendingKey($orgId));
        if (! is_string($raw)) {
            return null;
        }

        try {
            $data = json_decode(Crypt::decryptString($raw), true);
        } catch (\Throwable) {
            return null;
        }

        return is_array($data) && isset($data['identifier'], $data['accounts']) ? $data : null;
    }

    /**
     * Stamp connection identity fields from the chosen Page.
     *
     * @param  array<string,mixed>  $data
     * @param  array{page_id:string,name:string,picture:?string}  $page
     * @return array<string,mixed>
     */
    private function applyInsightsPage(array $data, array $page): array
    {
        $data['name']            = $page['name'];
        $data['username']        = $page['page_id'];
        $data['profile_picture'] = $page['picture'] ?? ($data['profile_picture'] ?? null);
        $data['additional_settings']['selected_page_id'] = $page['page_id'];

        return $data;
    }

    public function callback(Request $request, string $identifier): RedirectResponse
    {
        // OAuth provider signalled an error (e.g. user denied authorization)
        if ($request->filled('error')) {
            $description = $request->input('error_description', $request->input('error'));

            return redirect('/integrations')->with('error', "Connection cancelled: {$description}");
        }

        if (! $request->filled('code')) {
            return redirect('/integrations')->with('error', 'Connection failed: missing authorization code.');
        }

        $org = $this->currentOrg();
        $provider = $this->manager->get($identifier);

        try {
            $data = $provider->handleCallback($request->all());

            // System-user token (Unified / system-user configuration): Meta
            // keeps every account or Page ever shared and a login never
            // narrows another card's access, so there's no shared grant to
            // repair. Existing cards are refreshed; the user picks new ones.
            if (isset($data['_accounts']) && is_array($data['_accounts']) && ! empty($data['_system_user'])) {
                return $this->withMetaGrantCheck($org->id, $this->stagePendingAccounts($org->id, $identifier, $data['_accounts']));
            }

            // Facebook keeps ONE grant per app+user: this authorization just
            // replaced it, invalidating the Page tokens held by any sibling
            // Facebook connection (posting vs. insights). Push the fresh user
            // token and Page tokens to those siblings FIRST, so they heal even
            // when the flow below stops to ask a question.
            if (in_array($identifier, ['facebook', 'facebook_page_insights'], true)) {
                $this->syncFacebookSiblings($org->id, $identifier, $data);
            }

            // X likewise keeps one live grant per (app, X user): this login just
            // revoked the tokens held by any other connection of the same type
            // for this X account (another workspace), so hand them the new grant.
            if ($provider instanceof \App\Integrations\Providers\TwitterIntegration) {
                $provider->shareGrant((string) ($data['provider_identifier'] ?? ''), $data);
            }

            // A same-account authorization must re-include the already-connected
            // Pages (Meta replaces the grant), so newly ticked and re-ticked
            // Pages arrive mixed together. Every NEW Page gets its own card —
            // posting and insights alike; already-connected ones are skipped, so
            // ticking them again — which Meta requires — never duplicates.
            if (in_array($identifier, ['facebook', 'facebook_page_insights'], true)) {
                return $this->withMetaGrantCheck($org->id, $this->createFacebookPageConnections($org->id, $identifier, $data));
            }

            // Instagram through Unified login can share several accounts in one
            // authorization: one card each, and an account that already has a
            // card of this type is refreshed in place rather than duplicated.
            if (isset($data['_accounts']) && is_array($data['_accounts'])) {
                $response = $this->upsertAccountConnections($org->id, $identifier, $data['_accounts']);

                return in_array($identifier, MetaGrantCheck::IDENTIFIERS, true)
                    ? $this->withMetaGrantCheck($org->id, $response)
                    : $response;
            }

            // An analytics reconnect must refresh the same TikTok account's
            // credentials instead of creating a duplicate Page Insights card.
            // The identifier remains distinct from `tiktok`, so an account can
            // still be used independently for posting and insights.
            //
            // X reconnects the same way: reconnecting is how an account picks up
            // newly requested scopes (e.g. media.write), and it must keep its
            // card and scheduled posts rather than spawn a duplicate.
            //
            // Threads and Meta Ads too: one card per account. For Meta Ads a
            // reconnect refreshes the token and ad-account list, keeping the
            // ad account the user picked.
            if (in_array($identifier, ['tiktok_page_insights', 'twitter', 'twitter_page_insights', 'twitter_ads', 'meta_ads', 'threads', 'threads_page_insights'], true)) {
                $existing = Integration::withTrashed()
                    ->where('organization_id', $org->id)
                    ->where('identifier', $identifier)
                    ->where('provider_identifier', (string) ($data['provider_identifier'] ?? ''))
                    ->orderByRaw('deleted_at IS NOT NULL')
                    ->orderByDesc('updated_at')
                    ->first();

                if ($existing) {
                    if ($existing->trashed()) {
                        $existing->restore();
                    }

                    if ($identifier === 'meta_ads') {
                        $previous = (array) ($existing->additional_settings ?? []);
                        $kept     = (string) ($previous['selected_ad_account_id'] ?? '');
                        $ids      = array_column((array) ($data['additional_settings']['ad_accounts'] ?? []), 'id');
                        if ($kept !== '' && in_array($kept, $ids, true)) {
                            $data['additional_settings']['selected_ad_account_id'] = $kept;
                        }
                    }

                    $existing->fill($data);
                    $existing->disabled = false;
                    $existing->save();

                    return redirect('/integrations')->with('success', $provider->name().' reconnected successfully.');
                }
            }

            $this->integrationService->createWithCuid(array_merge($data, [
                'organization_id' => $org->id,
                'identifier' => $identifier,
            ]));

            return redirect('/integrations')->with('success', $provider->name().' connected successfully.');
        } catch (\Throwable $e) {
            return redirect('/integrations')->with('error', 'Connection failed: '.$e->getMessage());
        }
    }

    /**
     * TikTok creator posting capabilities, used by the composer to offer the
     * privacy options TikTok actually permits for this account and to respect
     * the creator's comment/duet/stitch settings. Required by TikTok's Content
     * Posting API guidelines before a post can be composed.
     */
    public function tiktokCreatorInfo(string $id): JsonResponse
    {
        $org = $this->currentOrg();
        $integration = $this->integrationService->findOrFail($id);

        abort_unless($integration->organization_id === $org->id, 404);
        abort_unless($integration->identifier === 'tiktok', 404);

        $provider = $this->manager->forIntegration($integration);

        // Token may have lapsed since the connection was made; refresh before
        // querying so the composer doesn't fail on an expired access token.
        if ($integration->token_expiration?->isPast()) {
            $integration = $provider->refreshToken($integration);
        }

        try {
            return response()->json($provider->creatorInfo($integration));
        } catch (\Throwable $e) {
            // Surface a usable message instead of a 500 — the composer shows
            // this to the user and blocks posting until it resolves.
            return response()->json([
                'message' => $e instanceof \RuntimeException
                    ? $e->getMessage() // already a user-facing reason (e.g. posting limit)
                    : 'TikTok could not confirm this account\'s posting options: ' . $e->getMessage(),
            ], 422);
        }
    }

    public function disable(string $id): JsonResponse
    {
        $org = $this->currentOrg();
        $integration = $this->integrationService->findOrFail($id);

        abort_unless($integration->organization_id === $org->id, 404);

        return response()->json($this->integrationPayload($this->integrationService->disable($id)));
    }

    public function enable(string $id): JsonResponse
    {
        $org = $this->currentOrg();
        $integration = $this->integrationService->findOrFail($id);

        abort_unless($integration->organization_id === $org->id, 404);

        return response()->json($this->integrationPayload($this->integrationService->enable($id)));
    }

    public function destroy(string $id): JsonResponse
    {
        $org = $this->currentOrg();
        $integration = $this->integrationService->findOrFail($id);

        abort_unless($integration->organization_id === $org->id, 404);

        // Messaging connections additionally hold live platform-side state: the
        // account stays subscribed to our webhook, so Meta would keep pushing
        // the customer's private messages at us after the user disconnected.
        // Tear that down first. Everything else (row soft-delete, retained token
        // and conversation history) matches how posting connections behave.
        if (in_array($integration->identifier, IntegrationRepository::MESSAGING_IDENTIFIERS, true)) {
            $provider = $this->manager->get($integration->identifier);
            if ($provider instanceof MessagingProvider) {
                $provider->disconnect($integration);
            }
        }

        $this->integrationService->delete($id);
        $this->purgeDisconnectedData($integration);

        return response()->json(['message' => 'Integration removed.']);
    }

    /**
     * Disconnecting deletes what we hold for the account, as the privacy
     * policy states: the OAuth tokens immediately (the soft-deleted row is
     * kept only so post history still names its channel; a reconnect writes
     * fresh tokens), and the account's stored insights snapshots once no
     * remaining connection anywhere still reports on that same account.
     */
    private function purgeDisconnectedData(Integration $integration): void
    {
        Integration::withTrashed()->whereKey($integration->id)->update([
            'access_token'             => null,
            'refresh_token'            => null,
            'token_expiration'         => null,
            'refresh_token_expiration' => null,
        ]);

        if (! $this->manager->has($integration->identifier)) {
            return;
        }

        $provider = $this->manager->forIntegration($integration);
        if (! $provider instanceof \App\Integrations\AbstractIntegration) {
            return;
        }

        $accountKey = $provider->insightsAccountKey($integration);

        $stillReported = Integration::query()
            ->where('id', '!=', $integration->id)
            ->where('provider_identifier', $integration->provider_identifier)
            ->get()
            ->contains(function (Integration $other) use ($accountKey) {
                if (! $this->manager->has($other->identifier)) {
                    return false;
                }
                $p = $this->manager->forIntegration($other);

                return $p instanceof \App\Integrations\AbstractIntegration
                    && $p->insightsAccountKey($other) === $accountKey;
            });

        if (! $stillReported) {
            \App\Models\PageMetric::where('account_key', $accountKey)->delete();
            \Illuminate\Support\Facades\Cache::forget('insights:last-extras:'.$accountKey);
        }
    }

    public function blueskyConnect(Request $request): JsonResponse
    {
        $data = $request->validate([
            'handle' => ['required', 'string'],
            'app_password' => ['required', 'string'],
        ]);

        $org = $this->currentOrg();
        $provider = $this->manager->get('bluesky');

        /** @var BlueskyIntegration $provider */
        $integrationData = $provider->connectWithCredentials($data['handle'], $data['app_password']);

        $integration = $this->integrationService->createWithCuid(array_merge($integrationData, [
            'organization_id' => $org->id,
            'identifier' => 'bluesky',
        ]));

        return response()->json($integration, 201);
    }

    /**
     * Config for the self-hosted WhatsApp Embedded Signup popup (FB JS SDK).
     * The Meta-hosted onboarding link completes without redirecting back to
     * redirect_uri, so the popup + client-side capture is the reliable path.
     */
    public function whatsappSignupConfig(): JsonResponse
    {
        return response()->json([
            'app_id'        => (string) config('services.whatsapp.client_id'),
            'config_id'     => (string) config('services.whatsapp.config_id'),
            'graph_version' => (string) config('services.whatsapp.graph_version', 'v22.0'),
        ]);
    }

    /**
     * Finalize the self-hosted Embedded Signup: exchange the popup's code and
     * store the connection. waba_id / phone_number_id come from the popup's
     * WA_EMBEDDED_SIGNUP message event (may be absent if the event was missed).
     */
    public function whatsappFinalize(Request $request): JsonResponse
    {
        $data = $request->validate([
            'code'            => ['required', 'string', 'max:1024'],
            'waba_id'         => ['nullable', 'string', 'max:64'],
            'phone_number_id' => ['nullable', 'string', 'max:64'],
        ]);

        $org      = $this->currentOrg();
        $provider = $this->manager->get('whatsapp');
        abort_unless($provider instanceof WhatsAppIntegration, 500);

        \Log::info('whatsapp.finalize.attempt', [
            'waba_id'         => $data['waba_id'] ?? null,
            'phone_number_id' => $data['phone_number_id'] ?? null,
        ]);

        try {
            $payload = $provider->finalizeEmbeddedSignup(
                $data['code'],
                $data['waba_id'] ?? null,
                $data['phone_number_id'] ?? null,
            );
        } catch (\Throwable $e) {
            \Log::warning('whatsapp.finalize.failed', ['error' => $e->getMessage()]);

            return response()->json(['message' => $e->getMessage()], 422);
        }

        $integration = $this->integrationService->createWithCuid(array_merge($payload, [
            'organization_id' => $org->id,
            'identifier'      => 'whatsapp',
        ]));

        return response()->json($this->integrationPayload($integration), 201);
    }

    public function providers(): JsonResponse
    {
        return response()->json(
            $this->manager->all()
                ->map(fn ($p) => [
                    'identifier' => $p->identifier(),
                    'name' => $p->name(),
                ])->values()
        );
    }

    /**
     * Overwrite sibling Facebook connections' credentials with the grant that
     * was just issued — same organization, same Facebook user only.
     *
     * Page lists are merged by id (fresh entry wins) so a Page granted in an
     * earlier authorization but absent from this one keeps its record; its
     * token is dead either way, but the selection survives for the next
     * authorization to repair.
     *
     * @param  array<string,mixed>  $data  the handleCallback() payload just saved
     */
    private function syncFacebookSiblings(string $orgId, string $identifier, array $data): void
    {
        $fbUser = (string) ($data['provider_identifier'] ?? '');
        $pages  = $data['additional_settings']['pages'] ?? [];

        if ($fbUser === '' || $pages === []) {
            return;
        }

        $siblings = Integration::where('organization_id', $orgId)
            ->whereIn('identifier', ['facebook', 'facebook_page_insights'])
            ->where('identifier', '!=', $identifier)
            ->where('provider_identifier', $fbUser)
            ->get();

        foreach ($siblings as $sibling) {
            $settings = $sibling->additional_settings ?? [];

            $merged = [];
            foreach ([...($settings['pages'] ?? []), ...$pages] as $page) {
                if (! empty($page['id'])) {
                    $merged[$page['id']] = $page;
                }
            }
            $settings['pages'] = array_values($merged);

            $sibling->access_token        = $data['access_token'] ?? $sibling->access_token;
            $sibling->token_expiration    = $data['token_expiration'] ?? $sibling->token_expiration;
            $sibling->additional_settings = $settings;
            $sibling->save();

            IntegrationRepository::forgetOrgCache($orgId);
        }
    }

    /**
     * After a Meta login: re-read the shared grant and flag every Meta card it
     * no longer covers, telling the user right away which ones that login cut
     * off (Meta replaces the ticked Pages / accounts on every login).
     */
    private function withMetaGrantCheck(string $orgId, RedirectResponse $response): RedirectResponse
    {
        try {
            $broken = app(MetaGrantCheck::class)->run($orgId);
        } catch (\Throwable) {
            return $response; // The check is advisory — never fail a connect over it.
        }

        if ($broken === []) {
            return $response;
        }

        $names = collect($broken)
            ->map(fn (Integration $i) => $this->manager->get($i->identifier)->name().' · '.$i->name)
            ->implode(', ');

        return $response->with(
            'warning',
            "This Meta login removed access for: {$names}. Their cards are marked \"Needs reconnect\". "
            .'Connect any Meta card again and tick those Pages and Instagram accounts too, '
            .'or choose "All current and future" Pages and Instagram accounts.'
        );
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');

        return $org;
    }

    private function integrationPayload(Integration $integration): array
    {
        // Every Facebook card is bound to exactly one Page at creation, so
        // there is no page list to expose and nothing to switch.
        return $integration->toArray() + [
            'needs_reconnect' => MetaGrantCheck::lostFor($integration),
        ];
    }
}
