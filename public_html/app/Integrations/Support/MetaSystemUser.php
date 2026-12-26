<?php

namespace App\Integrations\Support;

use Illuminate\Support\Facades\Http;

/**
 * Helpers for Facebook Login for Business configurations that issue a
 * system-user access token (SUAT) instead of a user token.
 *
 * A SUAT belongs to the client's business portfolio, never expires, and
 * keeps every asset ever shared with the app ("Previously shared"). A new
 * login adds to it and never narrows what other cards can reach, which is
 * why the Meta cards are moving to it.
 */
final class MetaSystemUser
{
    /** debug_token type of a token: USER, PAGE, SYSTEM_USER… (null if unknown). */
    public static function tokenType(string $graphBase, string $token, string $appToken): ?string
    {
        $type = Http::timeout(20)->get($graphBase.'/debug_token', [
            'input_token'  => $token,
            'access_token' => $appToken,
        ])->json('data.type');

        return is_string($type) ? $type : null;
    }

    /**
     * Pages the system user can act on, each with its own Page token:
     * /me/accounts first, then the system user's assigned Pages, whose token
     * is read from the Page node.
     *
     * @return list<array{id:string,name:?string,access_token:string,picture:mixed}>
     */
    public static function pages(string $graphBase, string $token): array
    {
        $fields = 'id,name,access_token,picture';
        $pages = [];

        $url = $graphBase.'/me/accounts';
        $query = ['fields' => $fields, 'limit' => 100, 'access_token' => $token];
        while ($url) {
            $resp = Http::timeout(30)->get($url, $query)->json();
            foreach ($resp['data'] ?? [] as $page) {
                if (! empty($page['id']) && ! empty($page['access_token'])) {
                    $pages[(string) $page['id']] = $page;
                }
            }
            $url = $resp['paging']['next'] ?? null;
            $query = [];
        }

        $assigned = Http::timeout(30)->get($graphBase.'/me/assigned_pages', [
            'fields' => 'id', 'limit' => 100, 'access_token' => $token,
        ]);
        foreach ($assigned->json('data') ?? [] as $row) {
            $id = (string) ($row['id'] ?? '');
            if ($id === '' || isset($pages[$id])) {
                continue;
            }
            $page = Http::timeout(30)->get($graphBase.'/'.$id, ['fields' => $fields, 'access_token' => $token])->json();
            if (! empty($page['access_token'])) {
                $pages[$id] = $page;
            }
        }

        return array_values(array_map(fn (array $p) => [
            'id'           => (string) $p['id'],
            'name'         => $p['name'] ?? null,
            'access_token' => (string) $p['access_token'],
            'picture'      => $p['picture'] ?? null,
        ], $pages));
    }
}
