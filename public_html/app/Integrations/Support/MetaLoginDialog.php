<?php

namespace App\Integrations\Support;

/**
 * Builds the query for Meta's OAuth dialog (facebook.com/{v}/dialog/oauth).
 *
 * Apps that only offer Facebook Login for Business (every use-case app created
 * since 2026) reject the `scope` parameter with "Invalid Scopes": permissions
 * live in a Login for Business configuration and the dialog takes its
 * config_id instead. Classic apps keep using scope when no config_id is set.
 */
final class MetaLoginDialog
{
    /** @param array<string,string> $extra extra dialog parameters, e.g. prompt=login */
    public static function query(string $clientId, string $redirectUri, string $state, string $scopes, ?string $configId, array $extra = []): string
    {
        $params = [
            'client_id'     => $clientId,
            'redirect_uri'  => $redirectUri,
            'state'         => $state,
            'response_type' => 'code',
        ];

        if (filled($configId)) {
            $params['config_id'] = $configId;
            $params['override_default_response_type'] = 'true';
        } else {
            $params['scope'] = $scopes;
        }

        return http_build_query($params + $extra);
    }
}
