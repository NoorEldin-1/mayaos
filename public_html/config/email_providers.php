<?php

return [
    'provider' => env('EMAIL_PROVIDER', 'log'),

    'resend' => [
        'api_key' => env('RESEND_API_KEY'),
        'from'    => env('MAIL_FROM_ADDRESS', 'noreply@kha-marketing.maya-os.com'),
    ],

    'smtp' => [
        'host'       => env('MAIL_HOST'),
        'port'       => env('MAIL_PORT', 587),
        'username'   => env('MAIL_USERNAME'),
        'password'   => env('MAIL_PASSWORD'),
        'encryption' => env('MAIL_ENCRYPTION', 'tls'),
    ],
];
