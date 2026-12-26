<?php

namespace App\Enums;

enum Provider: string
{
    case TWITTER   = 'twitter';
    case LINKEDIN  = 'linkedin';
    case FACEBOOK  = 'facebook';
    case INSTAGRAM = 'instagram';
    case YOUTUBE   = 'youtube';
    case TIKTOK    = 'tiktok';
    case PINTEREST = 'pinterest';
    case REDDIT    = 'reddit';
    case THREADS   = 'threads';
    case BLUESKY   = 'bluesky';
    case MASTODON  = 'mastodon';
    case DISCORD   = 'discord';
    case SLACK     = 'slack';
    case TELEGRAM  = 'telegram';
    case GITHUB    = 'github';
    case GOOGLE    = 'google';
}
