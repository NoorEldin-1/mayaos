<?php

namespace App\Support;

use Illuminate\Support\Str;

class Cuid
{
    /**
     * Generate a CUID-compatible string (25 chars, starts with 'c').
     * Format: c + timestamp (base36) + fingerprint + random
     */
    public static function generate(): string
    {
        $timestamp   = base_convert((string) (int) (microtime(true) * 1000), 10, 36);
        $fingerprint = base_convert(substr(md5(gethostname() . getmypid()), 0, 4), 16, 36);
        $random      = Str::random(10);

        return 'c' . str_pad($timestamp, 8, '0', STR_PAD_LEFT) . $fingerprint . $random;
    }
}
