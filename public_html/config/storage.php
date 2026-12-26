<?php

return [
    'provider' => env('STORAGE_PROVIDER', 'local'),

    'local' => [
        'disk' => 'public',
    ],

    's3' => [
        'key'      => env('AWS_ACCESS_KEY_ID'),
        'secret'   => env('AWS_SECRET_ACCESS_KEY'),
        'region'   => env('AWS_DEFAULT_REGION', 'us-east-1'),
        'bucket'   => env('AWS_BUCKET', 'kha-marketing-media'),
        'endpoint' => env('AWS_ENDPOINT'),
        'url'      => env('AWS_URL'),
        'path_style_endpoint' => env('AWS_USE_PATH_STYLE_ENDPOINT', false),
    ],

    'cloudflare' => [
        'key'      => env('CLOUDFLARE_R2_KEY'),
        'secret'   => env('CLOUDFLARE_R2_SECRET'),
        'bucket'   => env('CLOUDFLARE_R2_BUCKET', 'kha-marketing-media'),
        'endpoint' => env('CLOUDFLARE_R2_ENDPOINT'),
        'url'      => env('CLOUDFLARE_R2_URL'),
    ],
];
