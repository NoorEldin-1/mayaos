<?php

namespace App\Services;

use App\Models\Integration;
use Illuminate\Support\Facades\Http;

/**
 * Read-only companion to the Ads Manager popup flow (the /ads-manager tab).
 *
 * Deliberately separate from MetaAdsService: that service powers the in-app
 * campaign builder (create/launch/pause on our own AdCampaign rows), while this
 * one only MIRRORS what exists on the ad account on Meta — including campaigns
 * created directly inside Ads Manager, which our local tables never see.
 */
class AdsManagerService
{
    /**
     * All campaigns currently on the ad account, straight from Meta.
     *
     * @return array<int,array<string,mixed>>
     */
    public function remoteCampaigns(Integration $integration, string $adAccountId): array
    {
        $resp = Http::get($this->acctUrl($adAccountId, '/campaigns'), [
            'fields'       => 'id,name,status,effective_status,objective,buying_type,daily_budget,lifetime_budget,created_time,updated_time',
            'limit'        => 100,
            'access_token' => $this->token($integration),
        ]);

        if ($resp->failed()) {
            $err  = $resp->json('error') ?? [];
            $msg  = $err['error_user_msg'] ?? $err['message'] ?? 'Unknown Meta API error';
            $code = $err['code'] ?? $resp->status();

            throw new \RuntimeException("Meta Ads API error ({$code}): {$msg}");
        }

        return collect($resp->json('data') ?? [])
            ->map(fn (array $c) => [
                'id'               => (string) ($c['id'] ?? ''),
                'name'             => (string) ($c['name'] ?? ''),
                'status'           => (string) ($c['status'] ?? ''),
                'effective_status' => $c['effective_status'] ?? null,
                'objective'        => $c['objective'] ?? null,
                'buying_type'      => $c['buying_type'] ?? null,
                'daily_budget'     => isset($c['daily_budget']) ? (int) $c['daily_budget'] : null,
                'lifetime_budget'  => isset($c['lifetime_budget']) ? (int) $c['lifetime_budget'] : null,
                'created_time'     => $c['created_time'] ?? null,
                'updated_time'     => $c['updated_time'] ?? null,
            ])
            ->filter(fn (array $c) => $c['id'] !== '')
            ->values()
            ->all();
    }

    /**
     * Performance metrics for a campaign on Meta (empty when it has never delivered).
     *
     * @return array<string,mixed>
     */
    public function insights(Integration $integration, string $campaignId): array
    {
        $resp = Http::get($this->graphUrl('/'.$campaignId.'/insights'), [
            'fields'       => 'impressions,reach,clicks,spend,cpc,ctr,cpm',
            'access_token' => $this->token($integration),
        ]);

        if ($resp->failed()) {
            $err  = $resp->json('error') ?? [];
            $msg  = $err['error_user_msg'] ?? $err['message'] ?? 'Unknown Meta API error';
            $code = $err['code'] ?? $resp->status();

            throw new \RuntimeException("Meta Ads API error ({$code}): {$msg}");
        }

        return $resp->json('data.0') ?? [];
    }

    /** Flip a campaign on Meta between ACTIVE and PAUSED. */
    public function setStatus(Integration $integration, string $campaignId, string $status): void
    {
        $resp = Http::asForm()->post($this->graphUrl('/'.$campaignId), [
            'status'       => $status,
            'access_token' => $this->token($integration),
        ]);

        if ($resp->failed()) {
            $err  = $resp->json('error') ?? [];
            $msg  = $err['error_user_msg'] ?? $err['message'] ?? 'Unknown Meta API error';
            $code = $err['code'] ?? $resp->status();

            throw new \RuntimeException("Meta Ads API error ({$code}): {$msg}");
        }
    }

    /**
     * Facebook Pages the connection's token can see — for the ad-creative Page picker.
     *
     * @return array<int,array{id:string,name:string}>
     */
    public function pages(Integration $integration): array
    {
        $resp = Http::get($this->graphUrl('/me/accounts'), [
            'fields'       => 'id,name',
            'limit'        => 100,
            'access_token' => $this->token($integration),
        ]);

        if ($resp->failed()) {
            return []; // token without pages permission contributes nothing
        }

        return collect($resp->json('data') ?? [])
            ->map(fn (array $p) => ['id' => (string) ($p['id'] ?? ''), 'name' => (string) ($p['name'] ?? '')])
            ->filter(fn (array $p) => $p['id'] !== '')
            ->values()
            ->all();
    }

    private function token(Integration $integration): string
    {
        $token = $integration->access_token;
        if (! $token) {
            throw new \RuntimeException('The Meta connection has no access token. Reconnect it on the Integrations page.');
        }

        return $token;
    }

    /** Build an /act_<id>/<edge> URL, tolerating ids with or without the act_ prefix. */
    private function acctUrl(string $adAccountId, string $edge): string
    {
        $acct = str_starts_with($adAccountId, 'act_') ? $adAccountId : 'act_'.$adAccountId;

        return $this->graphUrl('/'.$acct.$edge);
    }

    private function graphUrl(string $path = ''): string
    {
        return 'https://graph.facebook.com/'.$this->graphVersion().$path;
    }

    private function graphVersion(): string
    {
        $version = (string) config('services.meta_ads.graph_version', 'v22.0');

        return str_starts_with($version, 'v') ? $version : 'v'.$version;
    }
}
