<?php

namespace App\Services;

use App\Integrations\Providers\GoogleAdsIntegration;
use App\Models\Ad;
use App\Models\AdCampaign;
use App\Models\AdSet;
use App\Models\Integration;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * Thin wrapper over the Google Ads API (REST) for creating and managing paid ad
 * objects across all four supported campaign types — VIDEO (YouTube in-stream),
 * SEARCH, DISPLAY and PERFORMANCE_MAX — plus status + reporting. Branded in-app
 * as the "Google Ads Manager" — GoogleAdsManagerController's counterpart to
 * TikTokAdsService.
 *
 * The general shape (campaign → campaign budget → ad group → ad) is shared by
 * VIDEO/SEARCH/DISPLAY; PERFORMANCE_MAX is structurally different — no ad group
 * at all, just a campaign → asset group → asset-group assets. Every method below
 * branches on `$campaign->objective` (one of VIDEO|SEARCH|DISPLAY|PERFORMANCE_MAX,
 * stored as Google's own `advertising_channel_type` value) to pick the right
 * fields/endpoints for that type. The VIDEO branch is untouched from the original
 * single-type implementation.
 *
 * Four things differ from Meta/TikTok and are handled here rather than leaking
 * upward:
 *
 *   1. Auth — access tokens expire in ~1 hour and MUST be refreshed via
 *      refresh_token. Every request proactively refreshes first when the stored
 *      token is at/after expiry (GoogleAdsIntegration::ensureFreshToken).
 *   2. Every call needs THREE credentials at once: the bearer token, the
 *      platform-level developer-token header, and the platform's MCC
 *      login-customer-id header — see headers() below.
 *   3. Creation is via `:mutate` endpoints (campaignBudgets, campaigns, adGroups,
 *      adGroupCriteria, assets, adGroupAds, assetGroups, assetGroupAssets), not
 *      simple POST-with-fields — each takes an `operations` array and returns
 *      `results[].resourceName`, from which the trailing numeric id is extracted
 *      and stored as remote_id.
 *   4. Money — Google Ads uses "micros" (1 currency unit = 1,000,000 micros). Our
 *      schema stores minor units (cents) to match Meta/TikTok, so every amount is
 *      converted at the edges (1 cent = 10,000 micros).
 *
 * All objects are created PAUSED — nothing spends until the user explicitly
 * launches the campaign. Status is toggled between Google's ENABLED/PAUSED
 * (mapped from our ACTIVE/PAUSED vocabulary); delete sets status REMOVED, since
 * Google Ads objects can never be hard-deleted.
 *
 * FIELD VERIFICATION: every GAQL/mutate field name and enum value used below
 * (advertisingChannelType values, ad_group.type values, campaign bidding-strategy
 * field names, asset.type/imageAsset.data, asset_group + asset_group_asset shapes
 * and AssetFieldType enum values, AdImageAsset/AdTextAsset shapes) was checked
 * against https://developers.google.com/google-ads/api/fields/v24/<resource> and
 * the matching RPC reference pages while building this. The one exception is
 * PERFORMANCE_MAX's bidding strategy: the v24 `campaign` fields page confirms
 * `maximizeConversionValue` (empty target_roas = spend-based) as a valid,
 * non-deprecated field, but whether Google Ads' API actually accepts a brand-new
 * Performance Max campaign with NO conversion actions configured on the account
 * is NOT verified against a live account — flag this before going live. See the
 * inline comment at createCampaign()'s PERFORMANCE_MAX branch.
 */
class GoogleAdsService
{
    /** Metrics pulled for campaign reporting via GAQL. cost_micros is converted to spend in insights(). */
    private const REPORT_FIELDS = [
        'metrics.impressions', 'metrics.clicks', 'metrics.cost_micros',
        'metrics.video_views', 'metrics.ctr', 'metrics.average_cpv',
    ];

    /** ad_group.type per campaign type — confirmed enum values, v24 AdGroupTypeEnum. */
    private const AD_GROUP_TYPE = [
        'VIDEO'   => 'VIDEO_TRUE_VIEW_IN_STREAM',
        'SEARCH'  => 'SEARCH_STANDARD',
        'DISPLAY' => 'DISPLAY_STANDARD',
    ];

    public function __construct(
        private readonly GoogleAdsIntegration $provider,
    ) {}

    // ── Campaign ──────────────────────────────────────────────────────────────

    /**
     * Create the campaign budget + campaign object on Google Ads and store its
     * remote id. Branches on `$campaign->objective` (VIDEO|SEARCH|DISPLAY|
     * PERFORMANCE_MAX, matching `advertisingChannelType`) to pick the right
     * bidding strategy — all four values verified against the v24
     * AdvertisingChannelTypeEnum and the v24 `campaign` fields page.
     */
    public function createCampaign(Integration $integration, AdCampaign $campaign): AdCampaign
    {
        $customerId = $this->customerId($campaign->ad_account_id);
        $type       = $campaign->objective ?: 'VIDEO';

        $budgetMicros = $this->toMicros($campaign->daily_budget ?: $campaign->lifetime_budget ?: 0);
        abort_if($budgetMicros <= 0, 422, 'A daily budget is required for a Google Ads campaign.');

        $budgetResp = $this->mutate($integration, $customerId, 'campaignBudgets', [[
            'create' => [
                'name'             => $campaign->name.' — Budget — '.substr(bin2hex(random_bytes(4)), 0, 8),
                'amountMicros'     => (string) $budgetMicros,
                'deliveryMethod'   => 'STANDARD',
                'explicitlyShared' => false,
            ],
        ]]);

        $budgetResourceName = $budgetResp['results'][0]['resourceName'] ?? null;
        abort_if($budgetResourceName === null, 502, 'Google Ads did not return a campaign budget.');

        // Bidding strategy per type — field names confirmed against the v24
        // `campaign` fields page (campaign.target_cpv, campaign.manual_cpc,
        // campaign.maximize_conversion_value all present and non-deprecated
        // there; campaign.target_spend IS deprecated, so it is deliberately not
        // used for anything, matching Google's own guidance).
        //
        // PERFORMANCE_MAX: maximizeConversionValue with no target_roas is a
        // valid, documented field shape (spend-based Maximize Conversion Value),
        // but NOT verified end-to-end against a live account with no conversion
        // actions configured — see class docblock.
        $biddingField = match ($type) {
            'SEARCH', 'DISPLAY' => 'manualCpc',
            'PERFORMANCE_MAX'   => 'maximizeConversionValue',
            default             => 'targetCpv', // VIDEO
        };

        $campaignResp = $this->mutate($integration, $customerId, 'campaigns', [[
            'create' => array_filter([
                'name'                   => $campaign->name,
                'advertisingChannelType' => $type,
                'status'                 => $this->toRemoteStatus($campaign->status),
                'campaignBudget'         => $budgetResourceName,
                $biddingField            => (object) [],
            ], fn ($v) => $v !== null),
        ]]);

        $resourceName = $campaignResp['results'][0]['resourceName'] ?? null;

        $campaign->update([
            'remote_id' => $resourceName ? $this->resourceId($resourceName) : null,
            'error'     => null,
        ]);

        return $campaign->fresh();
    }

    /** Mirror the campaigns that exist on this Google Ads customer account right now. */
    public function campaigns(Integration $integration, string $adAccountId, int $pageSize = 100): array
    {
        $customerId = $this->customerId($adAccountId);

        $data = $this->search($integration, $customerId, 'SELECT campaign.id, campaign.name, campaign.status, '
            .'campaign.advertising_channel_type, campaign.campaign_budget, campaign_budget.amount_micros, '
            .'campaign.start_date_time, campaign.end_date_time FROM campaign ORDER BY campaign.id DESC LIMIT '.$pageSize);

        return collect($data['results'] ?? [])
            ->map(function (array $row) {
                $c      = $row['campaign'] ?? [];
                $budget = $row['campaignBudget'] ?? [];

                return [
                    'id'               => (string) ($c['id'] ?? ''),
                    'name'             => (string) ($c['name'] ?? ''),
                    'status'           => $this->fromRemoteStatus($c['status'] ?? null),
                    'effective_status' => null,
                    'objective'        => $c['advertisingChannelType'] ?? null,
                    'buying_type'      => null,
                    'daily_budget'     => $this->fromMicros($budget['amountMicros'] ?? null),
                    'lifetime_budget'  => null,
                    'created_time'     => null,
                    'updated_time'     => null,
                ];
            })
            ->filter(fn (array $c) => $c['id'] !== '')
            ->values()
            ->all();
    }

    // ── Ad group (Meta's/TikTok's "ad set") ──────────────────────────────────

    /**
     * Create the ad group (VIDEO/SEARCH/DISPLAY) or, for PERFORMANCE_MAX, the
     * Asset Group — PMax has no ad group concept at all (v24 `campaign` fields
     * page confirms `advertising_channel_type: PERFORMANCE_MAX`; the v24
     * `asset_group` fields page confirms `campaign`, `name`, `final_urls`,
     * `status` as its create-time fields, no ad-group parent). Budget lives on
     * the campaign for every Google Ads type here (no ad-group-level budget), so
     * `$set->daily_budget` is not used.
     *
     * For SEARCH, keyword criteria (`$set->targeting['keywords']`, each
     * `['text' => ..., 'match_type' => BROAD|PHRASE|EXACT]`) are created via
     * `adGroupCriteria:mutate` right after the ad group — field names confirmed
     * against the v24 `ad_group_criterion` fields page
     * (ad_group_criterion.keyword.text / .match_type) and KeywordMatchTypeEnum.
     */
    public function createAdSet(Integration $integration, AdSet $set): AdSet
    {
        $campaign   = $set->campaign;
        $customerId = $this->customerId($campaign->ad_account_id);
        $targeting  = $set->targeting ?? [];
        $type       = $campaign->objective ?: 'VIDEO';

        abort_if($campaign->remote_id === null, 422, 'The parent campaign has not been created on Google Ads yet.');

        if ($type === 'PERFORMANCE_MAX') {
            $finalUrls = array_filter([$targeting['final_url'] ?? null]);
            abort_if($finalUrls === [], 422, 'A final URL is required for a Performance Max asset group.');

            $resp = $this->mutate($integration, $customerId, 'assetGroups', [[
                'create' => [
                    'campaign'  => "customers/{$customerId}/campaigns/{$campaign->remote_id}",
                    'name'      => $set->name,
                    'finalUrls' => array_values($finalUrls),
                    'status'    => $this->toRemoteStatus($set->status),
                ],
            ]]);

            $resourceName = $resp['results'][0]['resourceName'] ?? null;

            $set->update([
                'remote_id' => $resourceName ? $this->resourceId($resourceName) : null,
                'error'     => null,
            ]);

            return $set->fresh();
        }

        // cpvBidMicros only applies to VIDEO (Target CPV); cpcBidMicros to
        // SEARCH/DISPLAY (Manual CPC) — both confirmed on the v24 `ad_group`
        // fields page (ad_group.cpv_bid_micros / ad_group.cpc_bid_micros).
        $bidMicros = isset($targeting['cpv_bid']) || isset($targeting['cpc_bid'])
            ? $this->toMicros((int) round(((float) ($targeting['cpv_bid'] ?? $targeting['cpc_bid'])) * 100))
            : null;
        $bidField = $type === 'VIDEO' ? 'cpvBidMicros' : 'cpcBidMicros';

        $resp = $this->mutate($integration, $customerId, 'adGroups', [[
            'create' => array_filter([
                'campaign'   => "customers/{$customerId}/campaigns/{$campaign->remote_id}",
                'name'       => $set->name,
                'status'     => $this->toRemoteStatus($set->status),
                'type'       => self::AD_GROUP_TYPE[$type] ?? self::AD_GROUP_TYPE['VIDEO'],
                $bidField    => $bidMicros !== null ? (string) $bidMicros : null,
            ], fn ($v) => $v !== null),
        ]]);

        $resourceName = $resp['results'][0]['resourceName'] ?? null;
        $adGroupId    = $resourceName ? $this->resourceId($resourceName) : null;

        $set->update([
            'remote_id' => $adGroupId,
            'error'     => null,
        ]);

        // SEARCH: attach keyword criteria to the freshly created ad group.
        if ($type === 'SEARCH' && $adGroupId !== null && ! empty($targeting['keywords'])) {
            $operations = collect($targeting['keywords'])
                ->filter(fn ($k) => ! empty($k['text'] ?? null))
                ->map(fn ($k) => [
                    'create' => [
                        'adGroup' => "customers/{$customerId}/adGroups/{$adGroupId}",
                        'keyword' => [
                            'text'      => $k['text'],
                            'matchType' => strtoupper($k['match_type'] ?? 'BROAD'),
                        ],
                    ],
                ])
                ->values()
                ->all();

            if ($operations !== []) {
                $this->mutate($integration, $customerId, 'adGroupCriteria', $operations);
            }
        }

        return $set->fresh();
    }

    // ── Ad (video responsive ad) ─────────────────────────────────────────────

    /**
     * Create the ad (VIDEO/SEARCH/DISPLAY) or, for PERFORMANCE_MAX, the
     * asset-group assets — branches on the parent campaign's `objective`.
     *
     * `$ad->creative` shapes per type:
     *   VIDEO:            ['video_id', 'headlines'[], 'descriptions'[], 'final_url', 'call_to_action']
     *   SEARCH:            ['headlines'[], 'descriptions'[], 'final_url']
     *   DISPLAY:           ['headlines'[], 'long_headline', 'descriptions'[], 'business_name',
     *                       'marketing_image_url', 'logo_image_url', 'final_url']
     *   PERFORMANCE_MAX:   same shape as DISPLAY (final_url is read from the asset
     *                      group's targeting instead — see createAdSet — since PMax
     *                      needs it at asset-GROUP creation time, before this runs)
     */
    public function createAd(Integration $integration, Ad $ad): Ad
    {
        $set        = $ad->adSet;
        $campaign   = $set->campaign;
        $customerId = $this->customerId($campaign->ad_account_id);
        $spec       = $ad->creative ?? [];
        $type       = $campaign->objective ?: 'VIDEO';

        return match ($type) {
            'SEARCH'          => $this->createSearchAd($integration, $ad, $set, $customerId, $spec),
            'DISPLAY'         => $this->createDisplayAd($integration, $ad, $set, $customerId, $spec),
            'PERFORMANCE_MAX' => $this->createAssetGroupAssets($integration, $ad, $set, $customerId, $spec),
            default           => $this->createVideoAd($integration, $ad, $set, $customerId, $spec),
        };
    }

    /**
     * The original VIDEO responsive ad. Unlike Meta/TikTok, the video and
     * call-to-action must first exist as Asset resources (type YOUTUBE_VIDEO /
     * CALL_TO_ACTION) before the ad can reference them. Field shape
     * (`videoResponsiveAd.videos`/`callToActions` referencing Asset resource
     * names) — unchanged from the original implementation.
     */
    private function createVideoAd(Integration $integration, Ad $ad, AdSet $set, string $customerId, array $spec): Ad
    {
        abort_if($set->remote_id === null, 422, 'The parent ad group has not been created on Google Ads yet.');
        abort_if(empty($spec['video_id']), 422, 'A YouTube video id is required for a video ad.');

        $videoAsset = $this->createAsset($integration, $customerId, [
            'type'              => 'YOUTUBE_VIDEO',
            'youtubeVideoAsset' => ['youtubeVideoId' => $spec['video_id']],
        ]);

        $ctaAsset = null;
        if (! empty($spec['call_to_action'])) {
            $ctaAsset = $this->createAsset($integration, $customerId, [
                'type'               => 'CALL_TO_ACTION',
                'callToActionAsset'  => ['callToAction' => $spec['call_to_action']],
            ]);
        }

        $headlines    = collect($spec['headlines'] ?? [])->filter()->map(fn ($h) => ['text' => $h])->values()->all();
        $descriptions = collect($spec['descriptions'] ?? [])->filter()->map(fn ($d) => ['text' => $d])->values()->all();

        $resp = $this->mutate($integration, $customerId, 'adGroupAds', [[
            'create' => [
                'adGroup' => "customers/{$customerId}/adGroups/{$set->remote_id}",
                'status'  => $this->toRemoteStatus($ad->status),
                'ad'      => array_filter([
                    'finalUrls'         => array_filter([$spec['final_url'] ?? null]),
                    'videoResponsiveAd' => array_filter([
                        'headlines'     => $headlines ?: null,
                        'descriptions'  => $descriptions ?: null,
                        'videos'        => [['asset' => $videoAsset]],
                        'callToActions' => $ctaAsset ? [['asset' => $ctaAsset]] : null,
                    ], fn ($v) => $v !== null),
                ], fn ($v) => $v !== null && $v !== []),
            ],
        ]]);

        $resourceName = $resp['results'][0]['resourceName'] ?? null;

        $ad->update([
            'remote_id'          => $resourceName ? $this->resourceId($resourceName) : null,
            'remote_creative_id' => $videoAsset,
            'error'              => null,
        ]);

        return $ad->fresh();
    }

    /**
     * Responsive Search Ad. Field shape confirmed against the v24
     * `ad_group_ad` fields page: `ad.responsiveSearchAd.headlines`/`.descriptions`
     * are arrays of AdTextAsset (`{text}` — confirmed on the AdTextAsset RPC
     * reference), plus `ad.finalUrls`.
     */
    private function createSearchAd(Integration $integration, Ad $ad, AdSet $set, string $customerId, array $spec): Ad
    {
        abort_if($set->remote_id === null, 422, 'The parent ad group has not been created on Google Ads yet.');

        $headlines    = collect($spec['headlines'] ?? [])->filter()->map(fn ($h) => ['text' => $h])->values()->all();
        $descriptions = collect($spec['descriptions'] ?? [])->filter()->map(fn ($d) => ['text' => $d])->values()->all();

        $resp = $this->mutate($integration, $customerId, 'adGroupAds', [[
            'create' => [
                'adGroup' => "customers/{$customerId}/adGroups/{$set->remote_id}",
                'status'  => $this->toRemoteStatus($ad->status),
                'ad'      => array_filter([
                    'finalUrls'          => array_filter([$spec['final_url'] ?? null]),
                    'responsiveSearchAd' => array_filter([
                        'headlines'    => $headlines ?: null,
                        'descriptions' => $descriptions ?: null,
                    ], fn ($v) => $v !== null),
                ], fn ($v) => $v !== null && $v !== []),
            ],
        ]]);

        $resourceName = $resp['results'][0]['resourceName'] ?? null;

        $ad->update([
            'remote_id' => $resourceName ? $this->resourceId($resourceName) : null,
            'error'     => null,
        ]);

        return $ad->fresh();
    }

    /**
     * Responsive Display Ad. Image assets must exist first (Asset resources,
     * type IMAGE, uploaded as raw base64 bytes via `imageAsset.data` — confirmed
     * "mutate only" field on the ImageAsset RPC reference; there is no
     * image-upload pipeline in this app, so an already-hosted image URL is
     * fetched server-side and base64-encoded here). Field shape
     * (`ad.responsiveDisplayAd.headlines`/`.descriptions` as AdTextAsset arrays,
     * `.longHeadline` as a single AdTextAsset, `.businessName` as a plain string,
     * `.marketingImages`/`.logoImages` as AdImageAsset arrays referencing Asset
     * resource names via `.asset`) confirmed against the v24 `ad_group_ad`
     * fields page and the AdImageAsset RPC reference.
     */
    private function createDisplayAd(Integration $integration, Ad $ad, AdSet $set, string $customerId, array $spec): Ad
    {
        abort_if($set->remote_id === null, 422, 'The parent ad group has not been created on Google Ads yet.');
        abort_if(empty($spec['marketing_image_url']), 422, 'A marketing image URL is required for a display ad.');
        abort_if(empty($spec['logo_image_url']), 422, 'A logo image URL is required for a display ad.');

        $marketingImageAsset = $this->createImageAssetFromUrl($integration, $customerId, $spec['marketing_image_url']);
        $logoImageAsset       = $this->createImageAssetFromUrl($integration, $customerId, $spec['logo_image_url']);

        $headlines    = collect($spec['headlines'] ?? [])->filter()->map(fn ($h) => ['text' => $h])->values()->all();
        $descriptions = collect($spec['descriptions'] ?? [])->filter()->map(fn ($d) => ['text' => $d])->values()->all();

        $resp = $this->mutate($integration, $customerId, 'adGroupAds', [[
            'create' => [
                'adGroup' => "customers/{$customerId}/adGroups/{$set->remote_id}",
                'status'  => $this->toRemoteStatus($ad->status),
                'ad'      => array_filter([
                    'finalUrls'           => array_filter([$spec['final_url'] ?? null]),
                    'responsiveDisplayAd' => array_filter([
                        'headlines'      => $headlines ?: null,
                        'descriptions'   => $descriptions ?: null,
                        'longHeadline'   => ! empty($spec['long_headline']) ? ['text' => $spec['long_headline']] : null,
                        'businessName'   => $spec['business_name'] ?? null,
                        'marketingImages' => [['asset' => $marketingImageAsset]],
                        'logoImages'       => [['asset' => $logoImageAsset]],
                    ], fn ($v) => $v !== null),
                ], fn ($v) => $v !== null && $v !== []),
            ],
        ]]);

        $resourceName = $resp['results'][0]['resourceName'] ?? null;

        $ad->update([
            'remote_id'          => $resourceName ? $this->resourceId($resourceName) : null,
            'remote_creative_id' => $marketingImageAsset,
            'error'              => null,
        ]);

        return $ad->fresh();
    }

    /**
     * PERFORMANCE_MAX has no "ad" object — instead, text/image Asset resources
     * are created and linked to the Asset Group via `assetGroupAssets:mutate`,
     * each with a `fieldType` (HEADLINE/DESCRIPTION/LONG_HEADLINE/BUSINESS_NAME/
     * MARKETING_IMAGE/LOGO — all confirmed against the v24 AssetFieldTypeEnum and
     * the `asset_group_asset` fields page, which confirms `asset`, `asset_group`,
     * `field_type` as the create-time fields).
     */
    private function createAssetGroupAssets(Integration $integration, Ad $ad, AdSet $set, string $customerId, array $spec): Ad
    {
        abort_if($set->remote_id === null, 422, 'The parent asset group has not been created on Google Ads yet.');
        abort_if(empty($spec['marketing_image_url']), 422, 'A marketing image URL is required for a Performance Max asset group.');
        abort_if(empty($spec['logo_image_url']), 422, 'A logo image URL is required for a Performance Max asset group.');

        $assetGroup = "customers/{$customerId}/assetGroups/{$set->remote_id}";

        $textAsset = fn (string $text) => $this->createAsset($integration, $customerId, [
            'type'      => 'TEXT',
            'textAsset' => ['text' => $text],
        ]);

        $operations = [];

        foreach (collect($spec['headlines'] ?? [])->filter() as $headline) {
            $operations[] = ['create' => ['assetGroup' => $assetGroup, 'asset' => $textAsset($headline), 'fieldType' => 'HEADLINE']];
        }
        foreach (collect($spec['descriptions'] ?? [])->filter() as $description) {
            $operations[] = ['create' => ['assetGroup' => $assetGroup, 'asset' => $textAsset($description), 'fieldType' => 'DESCRIPTION']];
        }
        if (! empty($spec['long_headline'])) {
            $operations[] = ['create' => ['assetGroup' => $assetGroup, 'asset' => $textAsset($spec['long_headline']), 'fieldType' => 'LONG_HEADLINE']];
        }
        if (! empty($spec['business_name'])) {
            $operations[] = ['create' => ['assetGroup' => $assetGroup, 'asset' => $textAsset($spec['business_name']), 'fieldType' => 'BUSINESS_NAME']];
        }

        $marketingImageAsset = $this->createImageAssetFromUrl($integration, $customerId, $spec['marketing_image_url']);
        $operations[] = ['create' => ['assetGroup' => $assetGroup, 'asset' => $marketingImageAsset, 'fieldType' => 'MARKETING_IMAGE']];

        $logoImageAsset = $this->createImageAssetFromUrl($integration, $customerId, $spec['logo_image_url']);
        $operations[] = ['create' => ['assetGroup' => $assetGroup, 'asset' => $logoImageAsset, 'fieldType' => 'LOGO']];

        abort_if($operations === [], 422, 'At least one headline, description or image is required for a Performance Max asset group.');

        $resp = $this->mutate($integration, $customerId, 'assetGroupAssets', $operations);

        $ad->update([
            'remote_id'          => (string) count($resp['results'] ?? []),
            'remote_creative_id' => $marketingImageAsset,
            'error'              => null,
        ]);

        return $ad->fresh();
    }

    /** Create an Asset resource (video, call-to-action, or text) and return its resourceName. */
    private function createAsset(Integration $integration, string $customerId, array $fields): string
    {
        $resp = $this->mutate($integration, $customerId, 'assets', [['create' => $fields]]);

        $resourceName = $resp['results'][0]['resourceName'] ?? null;
        abort_if($resourceName === null, 502, 'Google Ads did not return the created asset.');

        return $resourceName;
    }

    /**
     * Fetch an already-hosted image URL server-side and upload it as an IMAGE
     * Asset (`asset.type = IMAGE`, `asset.imageAsset.data` = raw base64 bytes —
     * both confirmed against the v24 `asset` fields page / ImageAsset RPC
     * reference, which explicitly marks `data` "mutate only"). Returns the
     * created Asset's resourceName.
     */
    private function createImageAssetFromUrl(Integration $integration, string $customerId, string $url): string
    {
        $response = Http::get($url);
        abort_if($response->failed(), 422, "Could not download the image at {$url} to upload to Google Ads.");

        return $this->createAsset($integration, $customerId, [
            'type'       => 'IMAGE',
            'imageAsset' => ['data' => base64_encode($response->body())],
        ]);
    }

    // ── Status + reporting ────────────────────────────────────────────────────

    /** Flip a campaign between ENABLED/PAUSED (or REMOVED for delete). */
    public function setCampaignStatus(Integration $integration, string $adAccountId, string $campaignId, string $status): void
    {
        $customerId = $this->customerId($adAccountId);

        $this->mutate($integration, $customerId, 'campaigns', [[
            'update'     => [
                'resourceName' => "customers/{$customerId}/campaigns/{$campaignId}",
                'status'       => $this->toRemoteStatus($status),
            ],
            'updateMask' => 'status',
        ]]);
    }

    public function setAdGroupStatus(Integration $integration, string $adAccountId, string $adGroupId, string $status): void
    {
        $customerId = $this->customerId($adAccountId);

        $this->mutate($integration, $customerId, 'adGroups', [[
            'update'     => [
                'resourceName' => "customers/{$customerId}/adGroups/{$adGroupId}",
                'status'       => $this->toRemoteStatus($status),
            ],
            'updateMask' => 'status',
        ]]);
    }

    /**
     * Read performance metrics for a campaign via GAQL, shaped to match
     * MetaAdsService::insights/TikTokAdsService::insights so the frontend renders
     * all providers with one code path. cost_micros is converted to major currency
     * units (spend).
     */
    public function insights(Integration $integration, string $adAccountId, string $campaignId, ?string $since = null, ?string $until = null): array
    {
        $customerId = $this->customerId($adAccountId);
        $from       = $since ?? now()->subDays(30)->toDateString();
        $to         = $until ?? now()->toDateString();

        $query = 'SELECT '.implode(', ', self::REPORT_FIELDS)
            ." FROM campaign WHERE campaign.id = {$campaignId} AND segments.date BETWEEN '{$from}' AND '{$to}'";

        $data = $this->search($integration, $customerId, $query);
        $row  = collect($data['results'] ?? [])->first();

        if (! $row) {
            return [];
        }

        $m = $row['metrics'] ?? [];

        return array_filter([
            'impressions' => isset($m['impressions']) ? (int) $m['impressions'] : null,
            'clicks'      => isset($m['clicks']) ? (int) $m['clicks'] : null,
            'video_views' => isset($m['videoViews']) ? (int) $m['videoViews'] : null,
            'spend'       => isset($m['costMicros']) ? round(((int) $m['costMicros']) / 1_000_000, 2) : null,
            'ctr'         => $m['ctr'] ?? null,
            'cpv'         => isset($m['averageCpv']) ? round(((float) $m['averageCpv']) / 1_000_000, 4) : null,
        ], fn ($v) => $v !== null);
    }

    // ── Conversions ───────────────────────────────────────────────────────────

    /** Our schema stores minor units (cents); Google Ads wants micros (1 unit = 1,000,000 micros). */
    private function toMicros(int $minorCents): int
    {
        return $minorCents * 10_000;
    }

    /** @return int|null minor units (cents) */
    private function fromMicros($micros): ?int
    {
        return $micros === null ? null : (int) round(((int) $micros) / 10_000);
    }

    /** ACTIVE/PAUSED/DELETED (our vocabulary, shared with Meta/TikTok) → Google's ENABLED/PAUSED/REMOVED. */
    private function toRemoteStatus(?string $status): string
    {
        return match (strtoupper((string) $status)) {
            'ACTIVE'  => 'ENABLED',
            'DELETED' => 'REMOVED',
            default   => 'PAUSED',
        };
    }

    private function fromRemoteStatus(?string $status): string
    {
        return match (strtoupper((string) $status)) {
            'ENABLED' => 'ACTIVE',
            'REMOVED' => 'DELETED',
            default   => 'PAUSED',
        };
    }

    /** Google Ads identifies customer accounts by a bare numeric id (no dashes). */
    private function customerId(string $adAccountId): string
    {
        $digits = preg_replace('/\D/', '', $adAccountId);

        return $digits === '' ? $adAccountId : $digits;
    }

    /** Extract the trailing numeric id from a resourceName like "customers/123/campaigns/456". */
    private function resourceId(string $resourceName): string
    {
        return (string) last(explode('/', $resourceName));
    }

    // ── Transport ─────────────────────────────────────────────────────────────

    private function request(Integration $integration): PendingRequest
    {
        // Proactively refresh — Google Ads access tokens expire in ~1 hour, unlike
        // TikTok/Meta's long-lived ones.
        $fresh = $this->provider->ensureFreshToken($integration);

        if (! $fresh->access_token) {
            throw new \RuntimeException('The Google Ads connection has no access token. Reconnect Google Ads.');
        }

        $headers = array_filter([
            'developer-token'   => config('services.google_ads.developer_token'),
            'login-customer-id' => $this->customerId((string) config('services.google_ads.login_customer_id')),
        ]);

        return Http::withToken($fresh->access_token)->withHeaders($headers)->asJson();
    }

    /** POST a `:mutate` endpoint. @return array<string,mixed> */
    private function mutate(Integration $integration, string $customerId, string $resource, array $operations): array
    {
        $version = $this->apiVersion();

        $resp = $this->request($integration)
            ->post("https://googleads.googleapis.com/{$version}/customers/{$customerId}/{$resource}:mutate", [
                'operations' => $operations,
            ]);

        return $this->unwrap($resp);
    }

    /** POST a GAQL query to googleAds:search. @return array<string,mixed> */
    private function search(Integration $integration, string $customerId, string $query): array
    {
        $version = $this->apiVersion();

        $resp = $this->request($integration)
            ->post("https://googleads.googleapis.com/{$version}/customers/{$customerId}/googleAds:search", [
                'query' => $query,
            ]);

        return $this->unwrap($resp);
    }

    /**
     * Google Ads REST errors come back as
     * {"error":{"code":...,"message":"...","details":[{"errors":[{"errorCode":{...},"message":"..."}]}]}}.
     * Throws with the top-level message plus the first nested error detail, when present.
     */
    private function unwrap(Response $resp): array
    {
        $body = $resp->json() ?? [];

        if ($resp->failed()) {
            $message = $body['error']['message'] ?? 'Unknown Google Ads API error.';
            $nested  = data_get($body, 'error.details.0.errors.0.message');

            if ($nested && $nested !== $message) {
                $message .= ' — '.$nested;
            }

            throw new \RuntimeException("Google Ads API error: {$message}");
        }

        return $body;
    }

    private function apiVersion(): string
    {
        $version = (string) config('services.google_ads.api_version', 'v20');

        return str_starts_with($version, 'v') ? $version : 'v'.$version;
    }
}
