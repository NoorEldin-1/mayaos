<?php

namespace App\Enums;

enum EmailProvider: string
{
    case RESEND = 'resend';
    case SMTP   = 'smtp';
    case LOG    = 'log';
}
