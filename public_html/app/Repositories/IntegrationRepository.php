<?php

namespace App\Repositories;

use App\Models\Integration;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Cache;

class IntegrationRepository extends BaseRepository
{
    public const CACHE_TTL_SECONDS = 300;

    /** Paid-ads connections — never organic posting channels. */
    public const ADS_IDENTIFIERS = ['meta_ads', 'tiktok_ads', 'linkedin_ads', 'google_ads', 'twitter_ads'];

    /** Messaging inbox connections — never organic posting channels. */
    public const MESSAGING_IDENTIFIERS = ['messenger', 'instagram_dm', 'whatsapp'];

    /**
     * Read-only analytics connections. Not posting channels, but they DO belong
     * in Page Insights — which is why the insights layer filters on ads and
     * messaging specifically rather than on NON_ORGANIC_IDENTIFIERS.
     */
    public const INSIGHTS_IDENTIFIERS = [
        'facebook_page_insights', 'instagram_page_insights', 'threads_page_insights',
        'youtube_page_insights', 'linkedin_page_insights', 'tiktok_page_insights',
        'twitter_page_insights',
    ];

    /** Connections excluded from the organic composer/channel list. */
    public const NON_ORGANIC_IDENTIFIERS = [
        'meta_ads', 'tiktok_ads', 'linkedin_ads', 'google_ads', 'twitter_ads',
        'messenger', 'instagram_dm', 'whatsapp',
        'facebook_page_insights', 'instagram_page_insights', 'threads_page_insights',
        'youtube_page_insights', 'linkedin_page_insights', 'tiktok_page_insights',
        'twitter_page_insights',
    ];

    public function __construct(Integration $model)
    {
        parent::__construct($model);
    }

    public function forOrganization(string $orgId): Collection
    {
        return Cache::remember(
            self::cacheKey($orgId),
            self::CACHE_TTL_SECONDS,
            // Exclude the paid-ads and messaging connections — they are not
            // organic posting channels and must never appear in the composer/
            // channel list. The ads feature reads its connections directly via
            // AdsService::connection(); the inbox reads messaging ones directly.
            fn () => Integration::where('organization_id', $orgId)
                ->whereNotIn('identifier', self::NON_ORGANIC_IDENTIFIERS)
                ->get(),
        );
    }

    public static function cacheKey(string $orgId): string
    {
        return "integrations:org:{$orgId}";
    }

    public static function forgetOrgCache(string $orgId): void
    {
        Cache::forget(self::cacheKey($orgId));
    }

    public function forCustomer(string $customerId): Collection
    {
        return Integration::where('customer_id', $customerId)->get();
    }

    public function findByIdentifierAndOrg(string $identifier, string $orgId): ?Integration
    {
        return Integration::where('identifier', $identifier)
            ->where('organization_id', $orgId)
            ->first();
    }
}
