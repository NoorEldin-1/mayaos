<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Integration;
use App\Models\Organization;
use App\Services\AdsManagerService;
use App\Services\AiCampaignService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;

/**
 * Backend for the /ads-manager tab (Ads Manager popup flow).
 *
 * Kept separate from AdsController on purpose: that controller owns the in-app
 * campaign builder and its local AdCampaign rows. This one is a thin read-only
 * mirror of the ad account on Meta, so the tab can show campaigns the user
 * created directly inside the Ads Manager popup.
 */
class AdsManagerController extends Controller
{
    /** Meta-family connections that can own ad accounts, in ads-capability preference order. */
    private const META_IDENTIFIERS = ['meta_ads', 'facebook', 'instagram', 'threads'];

    public function __construct(private readonly AdsManagerService $adsManager) {}

    /**
     * Live campaigns on the ad account, straight from Meta (includes campaigns
     * created inside Ads Manager itself). ?ad_account_id= overrides the org's
     * selected account.
     */
    public function campaigns(Request $request): JsonResponse
    {
        $data = $request->validate(['ad_account_id' => ['nullable', 'string']]);

        $adAccountId = $data['ad_account_id'] ?? $this->selectedAccountId();
        abort_if($adAccountId === null, 422, 'No ad account selected.');

        $conns = $this->metaConnections();
        abort_if($conns->isEmpty(), 422, 'Connect a Meta account first.');

        // Any connected Meta login whose token can read the account will do —
        // try them in ads-capability preference order.
        $lastError = null;
        foreach ($conns as $conn) {
            try {
                return response()->json([
                    'ad_account_id' => $adAccountId,
                    'campaigns'     => $this->adsManager->remoteCampaigns($conn, $adAccountId),
                ]);
            } catch (\Throwable $e) {
                $lastError = $e->getMessage();
            }
        }

        abort(422, $lastError ?? 'None of the connected Meta logins can read this ad account.');
    }

    /**
     * Pause or launch a campaign that lives on Meta (by its Meta campaign id).
     * Works on any campaign the connected tokens can manage — including ones
     * created directly inside the Ads Manager popup.
     */
    public function setStatus(Request $request, string $campaignId): JsonResponse
    {
        $data = $request->validate(['status' => ['required', 'in:ACTIVE,PAUSED']]);

        $conns = $this->metaConnections();
        abort_if($conns->isEmpty(), 422, 'Connect a Meta account first.');

        $lastError = null;
        foreach ($conns as $conn) {
            try {
                $this->adsManager->setStatus($conn, $campaignId, $data['status']);

                return response()->json(['id' => $campaignId, 'status' => $data['status']]);
            } catch (\Throwable $e) {
                $lastError = $e->getMessage();
            }
        }

        abort(422, $lastError ?? 'None of the connected Meta logins can manage this campaign.');
    }

    /** Performance metrics for a campaign on Meta (empty object when it never delivered). */
    public function insights(string $campaignId): JsonResponse
    {
        $conns = $this->metaConnections();
        abort_if($conns->isEmpty(), 422, 'Connect a Meta account first.');

        $lastError = null;
        foreach ($conns as $conn) {
            try {
                return response()->json($this->adsManager->insights($conn, $campaignId));
            } catch (\Throwable $e) {
                $lastError = $e->getMessage();
            }
        }

        abort(422, $lastError ?? 'None of the connected Meta logins can read this campaign.');
    }

    /** Delete a campaign on Meta (Meta keeps it as DELETED; it stops delivering and leaves the list). */
    public function destroy(string $campaignId): JsonResponse
    {
        $conns = $this->metaConnections();
        abort_if($conns->isEmpty(), 422, 'Connect a Meta account first.');

        $lastError = null;
        foreach ($conns as $conn) {
            try {
                $this->adsManager->setStatus($conn, $campaignId, 'DELETED');

                return response()->json(['id' => $campaignId, 'status' => 'DELETED']);
            } catch (\Throwable $e) {
                $lastError = $e->getMessage();
            }
        }

        abort(422, $lastError ?? 'None of the connected Meta logins can manage this campaign.');
    }

    /**
     * Draft a campaign spec with Claude from a natural-language brief. Returns
     * the spec for the user to review/edit — nothing is created on Meta here.
     * The only context passed is the ad account currency (needed to interpret
     * budgets); everything else comes from the prompt or the review-card fields.
     */
    public function aiDraft(Request $request, AiCampaignService $ai): JsonResponse
    {
        abort_unless($ai->enabled(), 422, 'AI campaign drafting is not configured. Add ANTHROPIC_API_KEY to the server environment.');

        $data = $request->validate(['prompt' => ['required', 'string', 'min:10', 'max:2000']]);

        $conn    = $this->metaConnections()->first();
        $account = collect(($conn?->additional_settings ?? [])['ad_accounts'] ?? [])
            ->first(fn (array $a) => (string) ($a['id'] ?? '') === (string) $this->selectedAccountId());

        $context = array_filter([
            'account_currency' => $account['currency'] ?? null,
        ]);

        try {
            return response()->json($ai->draftCampaign($data['prompt'], $context));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    /**
     * Facebook Pages available across the connected Meta logins — for the
     * Page picker in the AI review card. Fetched live from Meta, deduped by id.
     */
    public function pages(): JsonResponse
    {
        $conns = $this->metaConnections();
        abort_if($conns->isEmpty(), 422, 'Connect a Meta account first.');

        $merged = [];
        foreach ($conns as $conn) {
            foreach ($this->adsManager->pages($conn) as $page) {
                $merged[$page['id']] ??= $page;
            }
        }

        return response()->json(array_values($merged));
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    /** Live (non-disabled) Meta connections with a token, in ads preference order. */
    private function metaConnections(): Collection
    {
        $order = array_flip(self::META_IDENTIFIERS);

        return Integration::where('organization_id', $this->currentOrg()->id)
            ->whereIn('identifier', self::META_IDENTIFIERS)
            ->get()
            ->filter(fn (Integration $i) => (bool) $i->access_token && ! $i->disabled)
            ->sortBy(fn (Integration $i) => $order[$i->identifier] ?? 99)
            ->values();
    }

    /** The org's default selected ad account (stored on the primary Meta connection). */
    private function selectedAccountId(): ?string
    {
        $primary = $this->metaConnections()->first();

        return ($primary?->additional_settings ?? [])['selected_ad_account_id'] ?? null;
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');

        return $org;
    }
}
