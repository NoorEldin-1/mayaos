<?php

namespace App\Enums;

enum SubscriptionTier: string
{
    case FREE     = 'FREE';
    case STANDARD = 'STANDARD';
    case PRO      = 'PRO';
    case TEAM     = 'TEAM';
    case ULTIMATE = 'ULTIMATE';
}
