<?php

namespace App\Enums;

enum PostState: string
{
    case QUEUE     = 'QUEUE';
    case PUBLISHED = 'PUBLISHED';
    case ERROR     = 'ERROR';
    case DRAFT     = 'DRAFT';
}
