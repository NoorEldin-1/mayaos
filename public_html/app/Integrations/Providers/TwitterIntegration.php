<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Models\Integration;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

class TwitterIntegration extends AbstractIntegration
{
    protected const AUTH_URL  = 'https://x.com/i/oauth2/authorize';
    protected const TOKEN_URL = 'https://api.x.com/2/oauth2/token';
    protected const USER_URL  = 'https://api.x.com/2/users/me';
    private const TWEET_URL = 'https://api.x.com/2/tweets';

    // v2 chunked media upload: {base}/initialize, {base}/{id}/append,
    // {base}/{id}/finalize, and GET {base}?media_id= for processing status.
    private const MEDIA_URL = 'https://api.x.com/2/media/upload';

    // media.write is required by every /2/media/upload endpoint. Connections made
    // before it was added can still post text but must reconnect to attach media.
    private const SCOPES = 'tweet.read tweet.write users.read media.write offline.access';

    // X recommends segments of at most 5 MB (server maximum 8 MB).
    private const CHUNK_BYTES = 4 * 1024 * 1024;

    // Per-post limits: up to 4 photos, OR exactly one video / animated GIF.
    private const MAX_IMAGES      = 4;
    private const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
    private const MAX_GIF_BYTES   = 15 * 1024 * 1024;

    // How long to wait for X to finish processing an uploaded video.
    private const PROCESSING_TIMEOUT_SECS = 300;

    private const MIME_TYPES = [
        'jpg'  => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'png'  => 'image/png',
        'gif'  => 'image/gif',
        'webp' => 'image/webp',
        'mp4'  => 'video/mp4',
        'm4v'  => 'video/mp4',
        'mov'  => 'video/quicktime',
    ];

    public function identifier(): string { return 'twitter'; }
    public function name(): string { return 'Twitter / X'; }

    protected function callbackUrl(): string
    {
        return config('app.url') . '/integrations/callback/' . $this->identifier();
    }

    /*
     * OAuth hooks. X keeps ONE live OAuth 2.0 grant per (developer app, X user):
     * a new authorization revokes that user's earlier tokens for the same app.
     * Connections that may target the same X account side by side (posting,
     * Page Insights, Ads) therefore each use their own developer app, selected
     * by overriding these.
     */
    protected function clientId(): ?string
    {
        return config('services.twitter.client_id');
    }

    protected function clientSecret(): ?string
    {
        return config('services.twitter.client_secret');
    }

    protected function oauthScopes(): string
    {
        return self::SCOPES;
    }

    /** Session key prefix, so two X connect flows in one browser don't collide. */
    protected function sessionPrefix(): string
    {
        return $this->identifier() === 'twitter' ? 'twitter' : $this->identifier();
    }

    protected function userFields(): string
    {
        return 'profile_image_url,name,username';
    }

    public function redirectUrl(): string
    {
        if (! $this->clientId() || ! $this->clientSecret()) {
            throw new RuntimeException($this->name().' is not set up yet: its X developer app keys are missing.');
        }

        $verifier  = bin2hex(random_bytes(32));
        $challenge = rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=');
        $state     = bin2hex(random_bytes(16));

        Session::put($this->sessionPrefix().'_pkce_verifier', $verifier);
        Session::put($this->sessionPrefix().'_pkce_state', $state);

        return self::AUTH_URL . '?' . http_build_query([
            'response_type'         => 'code',
            'client_id'             => $this->clientId(),
            'redirect_uri'          => $this->callbackUrl(),
            'scope'                 => $this->oauthScopes(),
            'state'                 => $state,
            'code_challenge'        => $challenge,
            'code_challenge_method' => 'S256',
        ]);
    }

    public function handleCallback(array $params): array
    {
        // Pull both values up front so neither outlives this attempt.
        $expected = Session::pull($this->sessionPrefix().'_pkce_state');
        $verifier = Session::pull($this->sessionPrefix().'_pkce_verifier', '');

        // Reject callbacks this browser session didn't start — otherwise a crafted
        // link could attach someone else's X account to the victim's workspace.
        if (! $expected || ! isset($params['state']) || ! hash_equals($expected, (string) $params['state'])) {
            throw new RuntimeException('Invalid OAuth state. Please try connecting again.');
        }

        $tokenResp = Http::asForm()
            ->withBasicAuth((string) $this->clientId(), (string) $this->clientSecret())
            ->post(self::TOKEN_URL, [
                'code'          => $params['code'],
                'grant_type'    => 'authorization_code',
                'redirect_uri'  => $this->callbackUrl(),
                'code_verifier' => $verifier,
            ])
            ->throw()
            ->json();

        $userResp = Http::withToken($tokenResp['access_token'])
            ->get(self::USER_URL, ['user.fields' => $this->userFields()])
            ->throw()
            ->json();

        $user = $userResp['data'];

        return [
            'name'                => $user['name'],
            'username'            => $user['username'],
            'profile_picture'     => $user['profile_image_url'] ?? null,
            'provider_identifier' => $user['id'],
            'access_token'        => $tokenResp['access_token'],
            'refresh_token'       => $tokenResp['refresh_token'] ?? null,
            'token_expiration'    => isset($tokenResp['expires_in'])
                ? now()->addSeconds($tokenResp['expires_in'])->toDateTimeString()
                : null,
        ];
    }

    public function publish(Integration $integration, array $postData): array
    {
        $text  = trim((string) ($postData['content'] ?? ''));
        $media = $this->normalizeMedia($postData);

        if ($text === '' && $media === []) {
            throw new RuntimeException('لا يمكن نشر منشور فارغ على X (Twitter). أضف نصاً أو صورة أو فيديو.');
        }

        // Validate the whole set before uploading anything, so an invalid
        // combination fails fast instead of after a long video upload.
        $this->assertMediaCombination($media);

        $payload = [];

        if ($text !== '') {
            $payload['text'] = $text;
        }

        if ($media !== []) {
            $payload['media'] = [
                'media_ids' => array_map(fn (array $item) => $this->uploadMedia($integration, $item), $media),
            ];
        }

        $resp = Http::withToken($integration->access_token)->post(self::TWEET_URL, $payload);

        if ($resp->failed()) {
            $this->throwFriendlyError($resp);
        }

        $data = $resp->json();

        return [
            'id'  => $data['data']['id'],
            'url' => 'https://x.com/i/web/status/' . $data['data']['id'],
        ];
    }

    /**
     * @return list<array{url:string, path:?string, mime:string, kind:'image'|'gif'|'video'}>
     */
    private function normalizeMedia(array $postData): array
    {
        $out = [];

        foreach ((array) ($postData['media'] ?? []) as $entry) {
            $url = is_array($entry) ? ($entry['url'] ?? null) : null;
            if (! $url) {
                continue;
            }

            $ext  = strtolower(pathinfo(parse_url($url, PHP_URL_PATH) ?: '', PATHINFO_EXTENSION));
            $mime = self::MIME_TYPES[$ext] ?? null;

            if ($mime === null) {
                throw new RuntimeException(
                    'نوع الملف غير مدعوم على X (Twitter). الصيغ المدعومة: JPG وPNG وGIF وWEBP للصور، وMP4 وMOV للفيديو.'
                );
            }

            $out[] = [
                'url'  => $url,
                'path' => is_string($entry['path'] ?? null) ? $entry['path'] : null,
                'mime' => $mime,
                'kind' => str_starts_with($mime, 'video/') ? 'video' : ($mime === 'image/gif' ? 'gif' : 'image'),
            ];
        }

        return $out;
    }

    private function assertMediaCombination(array $media): void
    {
        $kinds  = array_count_values(array_column($media, 'kind'));
        $single = ($kinds['video'] ?? 0) + ($kinds['gif'] ?? 0);

        if ($single > 0 && count($media) > 1) {
            throw new RuntimeException(
                'X (Twitter) يسمح بفيديو واحد أو صورة GIF واحدة فقط في المنشور، ولا يمكن دمجها مع صور أخرى.'
            );
        }

        if (($kinds['image'] ?? 0) > self::MAX_IMAGES) {
            throw new RuntimeException('X (Twitter) يسمح بـ 4 صور كحد أقصى في المنشور الواحد.');
        }
    }

    /**
     * Upload one file through the v2 chunked flow and return its media id.
     */
    private function uploadMedia(Integration $integration, array $item): string
    {
        [$path, $isTemporary] = $this->localCopy($item);

        try {
            $size  = (int) filesize($path);
            $limit = match ($item['kind']) {
                'image' => self::MAX_IMAGE_BYTES,
                'gif'   => self::MAX_GIF_BYTES,
                default => null,
            };

            if ($limit !== null && $size > $limit) {
                throw new RuntimeException(
                    'حجم الملف أكبر من المسموح على X (Twitter): 5 ميجابايت للصور و15 ميجابايت لصور GIF.'
                );
            }

            // "Post now" runs inside the web request (30s PHP limit); a video
            // upload plus X's processing can take minutes.
            if ($item['kind'] === 'video') {
                @set_time_limit(0);
            }

            $init = $this->mediaClient($integration)->post(self::MEDIA_URL . '/initialize', [
                'media_type'     => $item['mime'],
                'total_bytes'    => $size,
                'media_category' => match ($item['kind']) {
                    'video' => 'tweet_video',
                    'gif'   => 'tweet_gif',
                    default => 'tweet_image',
                },
            ]);
            $this->guardMediaResponse($init);

            $mediaId = (string) ($init->json('data.id') ?? '');
            if ($mediaId === '') {
                throw new RuntimeException('X (Twitter) لم يُرجع معرّف الوسائط عند بدء رفع الملف.');
            }

            $handle = fopen($path, 'rb');
            if ($handle === false) {
                throw new RuntimeException('تعذّرت قراءة ملف الوسائط لرفعه إلى X (Twitter).');
            }

            try {
                for ($segment = 0; ! feof($handle); $segment++) {
                    $chunk = fread($handle, self::CHUNK_BYTES);
                    if ($chunk === false || $chunk === '') {
                        break;
                    }

                    $append = $this->mediaClient($integration)
                        ->attach('media', $chunk, 'segment-' . $segment)
                        ->post(self::MEDIA_URL . "/{$mediaId}/append", ['segment_index' => (string) $segment]);
                    $this->guardMediaResponse($append);
                }
            } finally {
                fclose($handle);
            }

            // FINALIZE takes no body; send() without options avoids posting "[]".
            $finalize = $this->mediaClient($integration)->send('POST', self::MEDIA_URL . "/{$mediaId}/finalize");
            $this->guardMediaResponse($finalize);

            $this->waitForProcessing($integration, $mediaId, $finalize->json('data.processing_info'));

            return $mediaId;
        } finally {
            if ($isTemporary) {
                @unlink($path);
            }
        }
    }

    /**
     * Videos (and GIFs) are processed asynchronously after FINALIZE. A response
     * without processing_info means the media is ready immediately.
     */
    private function waitForProcessing(Integration $integration, string $mediaId, mixed $info): void
    {
        $deadline = time() + self::PROCESSING_TIMEOUT_SECS;

        while (is_array($info) && in_array($info['state'] ?? '', ['pending', 'in_progress'], true)) {
            if (time() >= $deadline) {
                throw new RuntimeException('X (Twitter) لا يزال يعالج الفيديو. حاول النشر مرة أخرى بعد قليل.');
            }

            sleep(max(1, min(10, (int) ($info['check_after_secs'] ?? 2))));

            $status = $this->mediaClient($integration)->get(self::MEDIA_URL, [
                'media_id' => $mediaId,
                'command'  => 'STATUS',
            ]);
            $this->guardMediaResponse($status);

            $info = $status->json('data.processing_info');
        }

        if (is_array($info) && ($info['state'] ?? '') === 'failed') {
            $reason = (string) (data_get($info, 'error.message') ?? data_get($info, 'error.name') ?? '');

            throw new RuntimeException(
                'X (Twitter) رفض معالجة الملف' . ($reason !== '' ? ": {$reason}" : '. تأكد من صيغة الفيديو (MP4 بترميز H.264 وصوت AAC).')
            );
        }
    }

    /**
     * Resolve a media item to a readable local file. Files uploaded through the
     * app live on the public disk, so read them directly rather than fetching
     * our own public URL; anything else is downloaded to a temporary file.
     *
     * @return array{0:string, 1:bool} [path, whether it is a temp copy to delete]
     */
    private function localCopy(array $item): array
    {
        $disk = Storage::disk('public');

        foreach (array_filter([$item['path'], $this->publicDiskPath($item['url'])]) as $relative) {
            if (! str_contains($relative, '..') && $disk->exists($relative)) {
                return [$disk->path($relative), false];
            }
        }

        $tmp  = tempnam(storage_path('app'), 'xmedia_');
        $resp = Http::timeout(120)->sink($tmp)->get($item['url']);

        if ($resp->failed()) {
            @unlink($tmp);
            throw new RuntimeException('تعذّر تحميل ملف الوسائط لرفعه إلى X (Twitter).');
        }

        return [$tmp, true];
    }

    /** "https://host/storage/media/x.jpg" → "media/x.jpg"; null when not a public-disk URL. */
    private function publicDiskPath(string $url): ?string
    {
        $path = rawurldecode((string) parse_url($url, PHP_URL_PATH));

        return str_starts_with($path, '/storage/') ? substr($path, strlen('/storage/')) : null;
    }

    private function mediaClient(Integration $integration): PendingRequest
    {
        return Http::withToken($integration->access_token)->timeout(120);
    }

    private function guardMediaResponse(Response $resp): void
    {
        if ($resp->successful()) {
            return;
        }

        // The usual cause: the account was connected before media.write was
        // requested, so its token can post text but not upload media.
        if ($resp->status() === 403) {
            $detail = (string) ($resp->json('detail') ?? $resp->json('title') ?? '');

            throw new RuntimeException(
                'X (Twitter) رفض رفع الوسائط. إذا كان الحساب مربوطاً قبل إضافة دعم الصور والفيديو، '
                . 'اضغط ربط X من جديد في صفحة الربط لمنح صلاحية رفع الوسائط.'
                . ($detail !== '' ? " ({$detail})" : '')
            );
        }

        $this->throwFriendlyError($resp);
    }

    /**
     * Convert raw X API errors into clear Arabic messages for end users.
     */
    private function throwFriendlyError(Response $resp): never
    {
        $status = $resp->status();
        $body   = $resp->json() ?? [];
        $title  = $body['title']  ?? '';
        $detail = $body['detail'] ?? '';

        if ($status === 402 || $title === 'CreditsDepleted') {
            throw new RuntimeException(
                'رصيد X (Twitter) API نفد أو غير كافٍ للنشر. أضف رصيداً من console.x.com → Billing → Credits ثم حاول مرة أخرى.'
            );
        }
        if ($status === 401) {
            throw new RuntimeException(
                'انتهت صلاحية الربط مع X (Twitter). افصل الحساب وأعد ربطه من جديد.'
            );
        }
        if ($status === 403) {
            throw new RuntimeException(
                'X (Twitter) رفض النشر. تأكد إن صلاحيات التطبيق تشمل tweet.write وإن المحتوى لا يخالف شروط الاستخدام.'
            );
        }
        if ($status === 429) {
            throw new RuntimeException(
                'تجاوزت الحد الأقصى للنشر على X (Twitter). انتظر قليلاً ثم حاول مرة أخرى.'
            );
        }

        $msg = $detail ?: $title ?: "HTTP $status";
        throw new RuntimeException("فشل النشر على X (Twitter): {$msg}");
    }

    /**
     * X refresh tokens are single-use: each refresh returns a new one and the
     * old one stops working. Refreshes are serialized per (connection type,
     * X user) under a lock, a token another worker already renewed is reused,
     * and the new tokens are written to every row sharing this grant.
     */
    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->refresh_token) {
            return $integration;
        }

        $lock = \Illuminate\Support\Facades\Cache::lock($this->grantLockKey($integration), 60);

        return $lock->block(45, function () use ($integration) {
            // Another worker may have refreshed while we waited for the lock.
            $fresh = Integration::find($integration->id);
            if ($fresh && $fresh->refresh_token !== $integration->refresh_token
                && $fresh->token_expiration?->isFuture()) {
                return $integration->setRawAttributes($fresh->getAttributes(), true);
            }

            $tokenResp = Http::asForm()
                ->withBasicAuth((string) $this->clientId(), (string) $this->clientSecret())
                ->post(self::TOKEN_URL, [
                    'grant_type'    => 'refresh_token',
                    'refresh_token' => $integration->refresh_token,
                ])
                ->throw()
                ->json();

            $tokens = [
                'access_token'     => $tokenResp['access_token'],
                'refresh_token'    => $tokenResp['refresh_token'] ?? $integration->refresh_token,
                'token_expiration' => isset($tokenResp['expires_in'])
                    ? now()->addSeconds($tokenResp['expires_in'])->toDateTimeString()
                    : null,
            ];

            $integration->update($tokens);
            $this->shareGrant((string) $integration->provider_identifier, $tokens, $integration->id);

            return $integration;
        });
    }

    /**
     * Copy a freshly issued grant to every other connection of this type for
     * the same X account (e.g. the same account connected in two workspaces):
     * the new grant has just revoked the tokens those rows hold.
     *
     * @param  array<string,mixed>  $tokens
     */
    public function shareGrant(string $xUserId, array $tokens, ?string $exceptId = null): void
    {
        if ($xUserId === '' || empty($tokens['access_token'])) {
            return;
        }

        $siblings = Integration::where('identifier', $this->identifier())
            ->where('provider_identifier', $xUserId)
            ->when($exceptId, fn ($q) => $q->where('id', '!=', $exceptId))
            ->get();

        foreach ($siblings as $sibling) {
            $sibling->update(array_intersect_key($tokens, array_flip(['access_token', 'refresh_token', 'token_expiration'])));
        }
    }

    private function grantLockKey(Integration $integration): string
    {
        return 'x-grant:'.$this->identifier().':'.($integration->provider_identifier ?: $integration->id);
    }

    public function pageInsightsRequirement(): ?string
    {
        return 'Connect "X Page Insights" on the Integrations page to see analytics for this X account.';
    }
}
