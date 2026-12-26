<?php

namespace App\Integrations\Support;

use RuntimeException;

/**
 * A Facebook call failed specifically because the token was expired or
 * revoked (Graph error 190 / 401 / 403) — as opposed to a permission or
 * content problem. Publishing catches exactly this to attempt one
 * self-heal (re-deriving Page tokens from the user token) before giving up,
 * which repairs the common case where authorizing a SECOND Facebook
 * connection invalidated the first one's Page tokens.
 */
class FacebookTokenInvalid extends RuntimeException
{
}
