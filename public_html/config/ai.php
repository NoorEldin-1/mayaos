<?php

return [
    'enabled' => env('AI_ENABLED', true),

    'openai' => [
        'api_key'      => env('OPENAI_API_KEY'),
        'organization' => env('OPENAI_ORGANIZATION'),
        'model'           => env('OPENAI_MODEL', 'gpt-5.4-mini'),
        'reasoning_model' => env('OPENAI_REASONING_MODEL', 'gpt-5.4-mini'),
        'image_model'     => env('OPENAI_IMAGE_MODEL', 'gpt-image-2'),
        'image_quality'   => env('OPENAI_IMAGE_QUALITY', 'medium'),
        'video_model'     => env('OPENAI_VIDEO_MODEL', 'sora-2'),
        'video_size'      => env('OPENAI_VIDEO_SIZE', '720x1280'), // portrait 9:16 for TikTok/Reels/Shorts
    ],

    'fal' => [
        'api_key' => env('FAL_API_KEY'),
    ],

    // Claude (Anthropic) — powers the AI campaign drafting on the Ads Manager tab.
    // Separate from the OpenAI block above, which powers the organic content features.
    'anthropic' => [
        'api_key' => env('ANTHROPIC_API_KEY'),
        'model'   => env('ANTHROPIC_MODEL', 'claude-opus-4-8'),
    ],
];
