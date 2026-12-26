<?php

return [
    'provider' => env('SHORT_LINK_PROVIDER', 'none'),

    'dub' => [
        'api_key'    => env('DUB_API_KEY'),
        'project_id' => env('DUB_PROJECT_ID'),
    ],

    'bitly' => [
        'api_key' => env('BITLY_API_KEY'),
    ],
];
