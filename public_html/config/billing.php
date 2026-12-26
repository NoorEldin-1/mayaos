<?php

return [
    'enabled' => env('BILLING_ENABLED', false),

    // Currency used by the Paymob gateway. Amounts below are major units
    // (e.g. EGP/USD) and are multiplied by 100 to cents at charge time.
    // NOTE: Stripe prices come from price IDs; these amounts drive Paymob only.
    'paymob_currency' => env('PAYMOB_CURRENCY', 'EGP'),

    'plans' => [
        'STANDARD' => [
            'price_monthly'    => env('STRIPE_STANDARD_MONTHLY', 'price_standard_monthly'),
            'price_yearly'     => env('STRIPE_STANDARD_YEARLY', 'price_standard_yearly'),
            'amount_monthly'   => (float) env('PAYMOB_STANDARD_MONTHLY', 19),
            'amount_yearly'    => (float) env('PAYMOB_STANDARD_YEARLY', 190),
            'channels'         => 5,
            'posts_per_month'  => 400,
            'team_members'     => 0,
            'ai_images'        => 100,
            'webhooks'         => false,
            'analytics'        => false,
        ],
        'PRO' => [
            'price_monthly'    => env('STRIPE_PRO_MONTHLY', 'price_pro_monthly'),
            'price_yearly'     => env('STRIPE_PRO_YEARLY', 'price_pro_yearly'),
            'amount_monthly'   => (float) env('PAYMOB_PRO_MONTHLY', 49),
            'amount_yearly'    => (float) env('PAYMOB_PRO_YEARLY', 490),
            'channels'         => 15,
            'posts_per_month'  => 2000,
            'team_members'     => 3,
            'ai_images'        => 500,
            'webhooks'         => true,
            'analytics'        => true,
        ],
        'TEAM' => [
            'price_monthly'    => env('STRIPE_TEAM_MONTHLY', 'price_team_monthly'),
            'price_yearly'     => env('STRIPE_TEAM_YEARLY', 'price_team_yearly'),
            'amount_monthly'   => (float) env('PAYMOB_TEAM_MONTHLY', 99),
            'amount_yearly'    => (float) env('PAYMOB_TEAM_YEARLY', 990),
            'channels'         => 30,
            'posts_per_month'  => 5000,
            'team_members'     => 10,
            'ai_images'        => 1000,
            'webhooks'         => true,
            'analytics'        => true,
        ],
        'ULTIMATE' => [
            'price_monthly'    => env('STRIPE_ULTIMATE_MONTHLY', 'price_ultimate_monthly'),
            'price_yearly'     => env('STRIPE_ULTIMATE_YEARLY', 'price_ultimate_yearly'),
            'amount_monthly'   => (float) env('PAYMOB_ULTIMATE_MONTHLY', 199),
            'amount_yearly'    => (float) env('PAYMOB_ULTIMATE_YEARLY', 1990),
            'channels'         => 100,
            'posts_per_month'  => -1,
            'team_members'     => -1,
            'ai_images'        => -1,
            'webhooks'         => true,
            'analytics'        => true,
        ],
    ],
];
