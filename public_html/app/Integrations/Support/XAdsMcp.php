<?php

namespace App\Integrations\Support;

use Illuminate\Support\Facades\Http;

/**
 * Minimal client for X's Ads MCP server (https://ads-api.x.com/mcp).
 *
 * X's "Ads Starter" plan grants Ads access ONLY through this MCP server: the
 * REST Ads API (ads-api.x.com/12/...) answers 403 UNAUTHORIZED_CLIENT_APPLICATION
 * for such apps. The MCP exposes the same Ads API operations as tools, called
 * with JSON-RPC `tools/call` and the user's OAuth 2.0 token (ads.read/ads.write).
 * Each tool returns the underlying Ads API JSON ({data, next_cursor, ...}) as a
 * text content block, which is decoded here. The server is stateless, so no
 * initialize handshake/session is needed per call.
 */
class XAdsMcp
{
    public const URL = 'https://ads-api.x.com/mcp';

    /** Thrown for a 401 so callers can refresh the token and retry once. */
    public const UNAUTHORIZED = 401;

    /**
     * Call one MCP tool and return the decoded Ads API payload.
     *
     * @param  array<string,mixed>  $args
     * @return array<string,mixed>
     */
    public static function call(string $token, string $tool, array $args = []): array
    {
        $resp = Http::withToken($token)
            ->withHeaders(['Accept' => 'application/json, text/event-stream'])
            ->timeout(45)
            ->asJson()
            ->post(self::URL, [
                'jsonrpc' => '2.0',
                'id'      => random_int(1, PHP_INT_MAX),
                'method'  => 'tools/call',
                'params'  => [
                    'name'      => $tool,
                    'arguments' => $args === [] ? new \stdClass : self::clean($args),
                ],
            ]);

        if ($resp->status() === 401) {
            throw new \RuntimeException('X rejected the Ads login (401).', self::UNAUTHORIZED);
        }
        if ($resp->failed()) {
            throw new \RuntimeException("X Ads MCP error (HTTP {$resp->status()}).");
        }

        // Streamable HTTP may answer as an SSE frame ("data: {...}").
        $body = $resp->body();
        if (preg_match('/^data: (.*)$/m', $body, $m)) {
            $body = $m[1];
        }
        $rpc = json_decode($body, true);

        if (isset($rpc['error'])) {
            throw new \RuntimeException('X Ads MCP: '.($rpc['error']['message'] ?? 'request failed').'.');
        }

        $result = $rpc['result'] ?? [];
        $text   = collect($result['content'] ?? [])->firstWhere('type', 'text')['text'] ?? '';
        $json   = json_decode((string) $text, true);

        if (! empty($result['isError'])) {
            throw new \RuntimeException(self::errorMessage(is_array($json) ? $json : [], (string) $text));
        }

        return is_array($json) ? $json : [];
    }

    /** X's own error text, with the two setup problems explained. */
    private static function errorMessage(array $json, string $raw): string
    {
        $reason = (string) ($json['reason'] ?? '');

        if ($reason === 'client-not-enrolled') {
            return 'X Ads is not enabled for the Kha Marketing Ads developer app. In console.x.com, connect the '
                .'"Ads" plan (Ads Starter) to that app, then try again.';
        }

        $errors = collect((array) ($json['errors'] ?? []))
            ->map(fn ($e) => is_array($e)
                ? trim(($e['message'] ?? '').(isset($e['parameter']) ? " ({$e['parameter']})" : ''))
                : (string) $e)
            ->filter()
            ->implode(' ');

        $msg = $errors !== '' ? $errors
            : (string) ($json['detail'] ?? $json['title'] ?? $json['message'] ?? '');

        if ($msg === '') {
            $msg = mb_strimwidth(trim($raw), 0, 300, '…') ?: 'Unknown error.';
        }

        return 'X Ads: '.$msg;
    }

    /** Drop nulls; MCP tools validate types, so booleans stay booleans. */
    private static function clean(array $args): array
    {
        return array_filter($args, fn ($v) => $v !== null && $v !== '');
    }
}
