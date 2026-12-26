<?php

namespace App\Mail;

use Illuminate\Bus\Queueable;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;

// Sent synchronously (not queued) so the code arrives while the user is
// still on the verification screen.
class RegistrationOtpMail extends Mailable
{
    use Queueable, SerializesModels;

    // Named $appTheme because the base Mailable already declares $theme
    // (used for markdown mail themes).
    public function __construct(public string $code, public string $appTheme = 'dark')
    {
    }

    public function envelope(): Envelope
    {
        return new Envelope(
            subject: "{$this->code} is your Kha Marketing verification code",
        );
    }

    public function content(): Content
    {
        return new Content(
            view: 'emails.registration-otp',
            with: [
                'code'  => $this->code,
                'theme' => $this->appTheme,
            ],
        );
    }
}
