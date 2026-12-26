<?php

namespace App\Enums;

enum ShortLinkPreference: string
{
    case NO    = 'NO';
    case ALL   = 'ALL';
    case MIXED = 'MIXED';
}
