<?php

namespace App\Support;

use InvalidArgumentException;

class SsrfGuard
{
    private static array $privateRanges = [
        ['10.0.0.0',     '10.255.255.255'],
        ['172.16.0.0',   '172.31.255.255'],
        ['192.168.0.0',  '192.168.255.255'],
        ['127.0.0.0',    '127.255.255.255'],
        ['169.254.0.0',  '169.254.255.255'],
        ['::1',          '::1'],
        ['fc00::',       'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
    ];

    public static function assertSafe(string $url): void
    {
        $parsed = parse_url($url);

        if (! $parsed || ! isset($parsed['host'])) {
            throw new InvalidArgumentException('Invalid URL.');
        }

        if (! in_array($parsed['scheme'] ?? '', ['http', 'https'], true)) {
            throw new InvalidArgumentException('Only http/https URLs are allowed.');
        }

        $host = $parsed['host'];
        $ip   = gethostbyname($host);

        if ($ip === $host && ! filter_var($ip, FILTER_VALIDATE_IP)) {
            throw new InvalidArgumentException("Cannot resolve host: {$host}");
        }

        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
            throw new InvalidArgumentException("Access to private/reserved IP addresses is not allowed.");
        }
    }

    public static function isSafe(string $url): bool
    {
        try {
            self::assertSafe($url);
            return true;
        } catch (InvalidArgumentException) {
            return false;
        }
    }
}
