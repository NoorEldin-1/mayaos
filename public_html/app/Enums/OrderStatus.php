<?php

namespace App\Enums;

enum OrderStatus: string
{
    case PENDING   = 'PENDING';
    case APPROVED  = 'APPROVED';
    case REJECTED  = 'REJECTED';
    case COMPLETED = 'COMPLETED';
}
