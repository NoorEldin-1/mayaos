<?php

namespace App\Integrations\Support;

use Illuminate\Http\Client\Response;
use Illuminate\Support\Carbon;
use RuntimeException;

/**
 * A page-insights fetch failed for a reason worth telling the user about.
 *
 * Providers previously returned null on any failure, which made three very
 * different situations indistinguishable: the platform throttled us, the token
 * was revoked, or the account genuinely has no data. The first two are
 * actionable and the third is not — and only the first should stop us calling
 * again for a while. This carries the distinction up to the service, which
 * opens a circuit breaker on `throttled` rather than hammering a closed door.
 */
class InsightsUnavailable extends RuntimeException
{
    public const THROTTLED = 'throttled';
    public const AUTH      = 'auth';
    public const PLATFORM  = 'platform';

    public function __construct(
        public readonly string $reason,
        string $message,
        public readonly ?Carbon $retryAt = null,
    ) {
        parent::__construct($message);
    }

    /**
     * Classify a failed HTTP response, or null when it is not a failure we can
     * meaningfully explain (the caller then falls back to returning null).
     */
    public static function fromResponse(Response $response, string $platform): ?self
    {
        if ($response->successful()) {
            return null;
        }

        // Meta answers almost everything with HTTP 400 and an error.code — a
        // revoked token and a rate limit are both 400, so the status alone says
        // nothing. Classify on the code.
        $metaCode = (int) $response->json('error.code', 0);

        if ($metaCode > 0) {
            // 190 invalid/expired token (subcode 460 = password changed),
            // 102 session invalid, 10 and the 200s = permission withdrawn.
            if (in_array($metaCode, [190, 102, 10], true) || ($metaCode >= 200 && $metaCode <= 299)) {
                return new self(self::AUTH, self::authMessage($response, $platform));
            }

            // 4 app limit, 17 user limit, 32 page limit, 613 custom rate limit,
            // 80000-range = business-use-case limits.
            if (in_array($metaCode, [4, 17, 32, 613], true) || ($metaCode >= 80000 && $metaCode <= 80999)) {
                return new self(self::THROTTLED, self::throttleMessage($response, $platform), self::retryAt($response));
            }
        }

        // Google reports quota exhaustion as 403, not 429 — treating that as an
        // auth failure would tell the user to reconnect a perfectly good account.
        $googleReason = (string) $response->json('error.errors.0.reason', '');

        if (in_array($googleReason, ['quotaExceeded', 'rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded'], true)) {
            return new self(
                self::THROTTLED,
                "{$platform}'s daily API quota for this app is used up. It resets at midnight Pacific Time.",
                Carbon::now()->addHour(),
            );
        }

        if (in_array($response->status(), [401, 403], true)) {
            return new self(self::AUTH, self::authMessage($response, $platform));
        }

        if ($response->status() === 429) {
            return new self(self::THROTTLED, self::throttleMessage($response, $platform), self::retryAt($response));
        }

        if ($response->status() >= 500) {
            return new self(self::PLATFORM, "{$platform} is having trouble responding. This usually clears on its own.");
        }

        return null;
    }

    private static function authMessage(Response $response, string $platform): string
    {
        // Meta's subcode 460 means the account holder changed their password,
        // which silently invalidates every Page token issued to that user.
        // Saying so turns a baffling failure into an obvious one.
        if ((int) $response->json('error.error_subcode', 0) === 460) {
            return "{$platform} invalidated this connection because the account password was changed. "
                .'Reconnect the account to restore insights.';
        }

        return "{$platform} rejected the stored credentials. Disconnect and reconnect this account to restore insights.";
    }

    private static function throttleMessage(Response $response, string $platform): string
    {
        // LinkedIn meters demographic reports with a differential-privacy budget
        // that is separate from its rate limits, and says so in the error code.
        if ($response->json('code') === 'TABLE_MAX_PRIVACY_COST_EXCEEDED') {
            return "{$platform} limits how often audience demographics can be queried. "
                .'The figures shown are the last ones retrieved.';
        }

        return "{$platform} is rate limiting this app. The figures shown are the last ones retrieved.";
    }

    private static function retryAt(Response $response): ?Carbon
    {
        // LinkedIn states the exact moment its privacy budget refreshes.
        $millis = (int) $response->json('errorDetails.nextRefreshTimeMillis', 0);
        if ($millis > 0) {
            return Carbon::createFromTimestamp((int) ($millis / 1000));
        }

        $retryAfter = $response->header('Retry-After');
        if (is_numeric($retryAfter)) {
            return Carbon::now()->addSeconds((int) $retryAfter);
        }

        // Meta puts the wait, in minutes, inside its usage header.
        $usage = json_decode((string) $response->header('x-business-use-case-usage'), true);
        if (is_array($usage)) {
            foreach ($usage as $entries) {
                $minutes = (int) ($entries[0]['estimated_time_to_regain_access'] ?? 0);
                if ($minutes > 0) {
                    return Carbon::now()->addMinutes($minutes);
                }
            }
        }

        // LinkedIn names the window in the message. A DAY throttle will not
        // clear in an hour — it rolls over at midnight UTC — so retrying sooner
        // just spends attempts on a guaranteed rejection.
        if (str_contains((string) $response->json('message'), 'DAY limit')) {
            return Carbon::now('UTC')->addDay()->startOfDay();
        }

        // No stated reset. Meta's windows are rolling, so an hour is a safe,
        // cheap default.
        return Carbon::now()->addHour();
    }
}
