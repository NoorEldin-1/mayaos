<?php

return [
    'provider' => env('NEWSLETTER_PROVIDER', 'none'),

    'beehiiv' => [
        'api_key'         => env('BEEHIIV_API_KEY'),
        'publication_id'  => env('BEEHIIV_PUBLICATION_ID'),
    ],

    'listmonk' => [
        'url'      => env('LISTMONK_URL'),
        'username' => env('LISTMONK_USERNAME'),
        'password' => env('LISTMONK_PASSWORD'),
    ],
];
