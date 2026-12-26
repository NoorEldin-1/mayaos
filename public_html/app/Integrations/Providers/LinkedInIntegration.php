<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Models\Integration;
use Illuminate\Http\Client\RequestException;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;

class LinkedInIntegration extends AbstractIntegration
{
    private const AUTH_URL     = 'https://www.linkedin.com/oauth/v2/authorization';
    private const TOKEN_URL    = 'https://www.linkedin.com/oauth/v2/accessToken';
    private const USERINFO_URL = 'https://api.linkedin.com/v2/userinfo';
    private const POSTS_URL    = 'https://api.linkedin.com/v2/ugcPosts';
    private const ASSETS_URL   = 'https://api.linkedin.com/v2/assets?action=registerUpload';

    private const MAX_IMAGES = 9; // LinkedIn carousel limit

    public function identifier(): string { return 'linkedin'; }
    public function name(): string { return 'LinkedIn'; }

    protected function callbackUrl(): string
    {
        return config('app.url') . '/integrations/callback/linkedin';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('linkedin_oauth_state', $state);

        return self::AUTH_URL . '?' . http_build_query([
            'response_type' => 'code',
            'client_id'     => config('services.linkedin.client_id'),
            'redirect_uri'  => $this->callbackUrl(),
            'scope'         => 'openid profile email w_member_social',
            'state'         => $state,
        ]);
    }

    public function handleCallback(array $params): array
    {
        $tokenResp = Http::asForm()->post(self::TOKEN_URL, [
            'grant_type'    => 'authorization_code',
            'code'          => $params['code'],
            'redirect_uri'  => $this->callbackUrl(),
            'client_id'     => config('services.linkedin.client_id'),
            'client_secret' => config('services.linkedin.client_secret'),
        ])->throw()->json();

        $user = Http::withToken($tokenResp['access_token'])
            ->get(self::USERINFO_URL)
            ->throw()
            ->json();

        return [
            'name'                => $user['name'],
            'username'            => $user['email'] ?? $user['sub'],
            'profile_picture'     => $user['picture'] ?? null,
            'provider_identifier' => $user['sub'],
            'access_token'        => $tokenResp['access_token'],
            'refresh_token'       => $tokenResp['refresh_token'] ?? null,
            'token_expiration'    => isset($tokenResp['expires_in'])
                ? now()->addSeconds($tokenResp['expires_in'])->toDateTimeString()
                : null,
            'refresh_token_expiration' => isset($tokenResp['refresh_token_expires_in'])
                ? now()->addSeconds($tokenResp['refresh_token_expires_in'])->toDateTimeString()
                : null,
        ];
    }

    public function publish(Integration $integration, array $postData): array
    {
        $token     = $integration->access_token;

        // LinkedIn access tokens last ~60 days and most apps get no refresh
        // token, so an expired/missing token means the user must reconnect.
        // Surface that clearly instead of letting a raw 401 bubble up.
        if (! $token || $integration->token_expiration?->isPast()) {
            throw new \RuntimeException('LinkedIn authorization expired or was revoked. Reconnect the account.');
        }

        $authorUrn = 'urn:li:person:' . $integration->provider_identifier;
        $caption   = (string) ($postData['content'] ?? '');
        $media     = $this->normalizeMedia($postData);

        $shareContent = [
            'shareCommentary'    => ['text' => $caption],
            'shareMediaCategory' => 'NONE',
        ];

        if (! empty($media)) {
            // LinkedIn allows a single video per post and does NOT permit
            // mixing video with images. If any video is present, publish it
            // as a video share; otherwise treat the batch as images.
            $video = null;
            foreach ($media as $item) {
                if ($item['is_video']) { $video = $item; break; }
            }

            if ($video) {
                $assetUrn = $this->uploadVideo($token, $authorUrn, $video['url']);
                $shareContent['shareMediaCategory'] = 'VIDEO';
                $shareContent['media'] = [[
                    'status'      => 'READY',
                    'media'       => $assetUrn,
                    'title'       => ['text' => ''],
                    'description' => ['text' => ''],
                ]];
            } else {
                // LinkedIn requires each image to be registered + binary-uploaded
                // before being referenced in the post body.
                $assetUrns = [];
                foreach (array_slice($media, 0, self::MAX_IMAGES) as $item) {
                    $assetUrns[] = $this->uploadImage($token, $authorUrn, $item['url']);
                }

                if (! empty($assetUrns)) {
                    $shareContent['shareMediaCategory'] = 'IMAGE';
                    $shareContent['media'] = array_map(fn ($urn) => [
                        'status'      => 'READY',
                        'media'       => $urn,
                        'title'       => ['text' => ''],
                        'description' => ['text' => ''],
                    ], $assetUrns);
                }
            }
        }

        $body = [
            'author'          => $authorUrn,
            'lifecycleState'  => 'PUBLISHED',
            'specificContent' => [
                'com.linkedin.ugc.ShareContent' => $shareContent,
            ],
            'visibility' => [
                'com.linkedin.ugc.MemberNetworkVisibility' => 'PUBLIC',
            ],
        ];

        try {
            $resp = Http::withToken($token)
                ->withHeaders(['X-Restli-Protocol-Version' => '2.0.0'])
                ->post(self::POSTS_URL, $body)
                ->throw()
                ->json();
        } catch (RequestException $e) {
            // Token revoked while still inside its expiry window → 401/403.
            if (in_array($e->response?->status(), [401, 403], true)) {
                throw new \RuntimeException('LinkedIn authorization expired or was revoked. Reconnect the account.');
            }
            throw $e;
        }

        $postUrn = $resp['id'] ?? '';
        return [
            'id'  => $postUrn,
            'url' => $postUrn
                ? "https://www.linkedin.com/feed/update/{$postUrn}/"
                : 'https://www.linkedin.com/feed/',
        ];
    }

    /**
     * LinkedIn 3-step image upload:
     *   1. registerUpload → returns uploadUrl + asset URN
     *   2. PUT the binary to uploadUrl with the auth header
     *   3. Reference the asset URN in the post's media array
     */
    private function uploadImage(string $token, string $ownerUrn, string $imageUrl): string
    {
        // Step 1: register
        $reg = Http::withToken($token)
            ->withHeaders(['X-Restli-Protocol-Version' => '2.0.0'])
            ->post(self::ASSETS_URL, [
                'registerUploadRequest' => [
                    'recipes'              => ['urn:li:digitalmediaRecipe:feedshare-image'],
                    'owner'                => $ownerUrn,
                    'serviceRelationships' => [[
                        'relationshipType' => 'OWNER',
                        'identifier'       => 'urn:li:userGeneratedContent',
                    ]],
                ],
            ])
            ->throw()
            ->json();

        $uploadUrl = $reg['value']['uploadMechanism']
            ['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest']['uploadUrl'] ?? null;
        $assetUrn  = $reg['value']['asset'] ?? null;

        if (! $uploadUrl || ! $assetUrn) {
            throw new \RuntimeException('LinkedIn did not return an upload URL for the image.');
        }

        // Step 2: fetch the binary from our storage, then PUT to LinkedIn.
        $binary = Http::timeout(30)->get($imageUrl)->throw()->body();

        Http::withToken($token)
            ->withBody($binary, 'application/octet-stream')
            ->put($uploadUrl)
            ->throw();

        return $assetUrn;
    }

    /**
     * LinkedIn video upload — same register→PUT flow as images but with the
     * video recipe. Crucially, LinkedIn processes the video asynchronously, so
     * we must wait for the asset to become AVAILABLE before referencing it in
     * the post; posting too early yields a caption with no playable video.
     */
    private function uploadVideo(string $token, string $ownerUrn, string $videoUrl): string
    {
        // Step 1: register with the video recipe.
        $reg = Http::withToken($token)
            ->withHeaders(['X-Restli-Protocol-Version' => '2.0.0'])
            ->post(self::ASSETS_URL, [
                'registerUploadRequest' => [
                    'recipes'              => ['urn:li:digitalmediaRecipe:feedshare-video'],
                    'owner'                => $ownerUrn,
                    'serviceRelationships' => [[
                        'relationshipType' => 'OWNER',
                        'identifier'       => 'urn:li:userGeneratedContent',
                    ]],
                ],
            ])
            ->throw()
            ->json();

        $uploadUrl = $reg['value']['uploadMechanism']
            ['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest']['uploadUrl'] ?? null;
        $assetUrn  = $reg['value']['asset'] ?? null;

        if (! $uploadUrl || ! $assetUrn) {
            throw new \RuntimeException('LinkedIn did not return an upload URL for the video.');
        }

        // Step 2: fetch the binary from our storage, then PUT to LinkedIn.
        $binary = Http::timeout(120)->get($videoUrl)->throw()->body();

        Http::withToken($token)
            ->timeout(120)
            ->withBody($binary, 'application/octet-stream')
            ->put($uploadUrl)
            ->throw();

        // Step 3: wait for LinkedIn to finish processing the asset.
        $this->waitForAssetReady($token, $assetUrn);

        return $assetUrn;
    }

    /**
     * Poll the asset until its recipe status is AVAILABLE. LinkedIn video
     * processing usually completes within seconds for short clips.
     */
    private function waitForAssetReady(string $token, string $assetUrn): void
    {
        $assetId = substr($assetUrn, strrpos($assetUrn, ':') + 1);
        $url     = 'https://api.linkedin.com/v2/assets/' . $assetId;

        for ($attempt = 0; $attempt < 15; $attempt++) {
            $status = Http::withToken($token)
                ->withHeaders(['X-Restli-Protocol-Version' => '2.0.0'])
                ->get($url)
                ->throw()
                ->json();

            $recipeStatus = $status['recipes'][0]['status'] ?? null;

            if ($recipeStatus === 'AVAILABLE') {
                return;
            }
            if ($recipeStatus === 'PROCESSING_FAILED') {
                throw new \RuntimeException('LinkedIn could not process the video. Try a different format or a shorter clip.');
            }

            sleep(3);
        }

        throw new \RuntimeException('LinkedIn is still processing the video. Please try posting again in a moment.');
    }

    private function normalizeMedia(array $postData): array
    {
        $raw = $postData['media'] ?? [];
        $out = [];
        foreach ($raw as $entry) {
            $url = $entry['url'] ?? null;
            if (! $url) continue;

            $path  = parse_url($url, PHP_URL_PATH) ?: '';
            $ext   = strtolower(pathinfo($path, PATHINFO_EXTENSION));
            $isVid = isset($entry['is_video'])
                ? (bool) $entry['is_video']
                : in_array($ext, ['mp4', 'mov', 'm4v', 'avi'], true);

            $out[] = ['url' => $url, 'is_video' => $isVid];
        }
        return $out;
    }

    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->refresh_token) {
            return $integration;
        }

        try {
            $tokenResp = Http::asForm()->post(self::TOKEN_URL, [
                'grant_type'    => 'refresh_token',
                'refresh_token' => $integration->refresh_token,
                'client_id'     => config('services.linkedin.client_id'),
                'client_secret' => config('services.linkedin.client_secret'),
            ])->throw()->json();
        } catch (RequestException $e) {
            // Refresh token expired or revoked — reconnection is the only fix.
            throw new \RuntimeException('LinkedIn authorization expired or was revoked. Reconnect the account.');
        }

        return tap($integration)->update([
            'access_token'     => $tokenResp['access_token'],
            'refresh_token'    => $tokenResp['refresh_token'] ?? $integration->refresh_token,
            'token_expiration' => isset($tokenResp['expires_in'])
                ? now()->addSeconds($tokenResp['expires_in'])->toDateTimeString()
                : null,
        ]);
    }

    public function pageInsightsRequirement(): ?string
    {
        return 'LinkedIn page insights need the Community Management API (r_organization_social + rw_organization_admin), which requires LinkedIn partner approval. This connection also posts as a member rather than a company page.';
    }
}
