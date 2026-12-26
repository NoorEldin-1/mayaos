<?php

namespace App\Mail;

use App\Models\OrganizationInvitation;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;

class InvitationMail extends Mailable implements ShouldQueue
{
    use Queueable, SerializesModels;

    public function __construct(public OrganizationInvitation $invitation) {}

    public function envelope(): Envelope
    {
        return new Envelope(
            subject: 'You\'ve been invited to ' . $this->invitation->organization->name . ' on Kha Marketing',
        );
    }

    public function content(): Content
    {
        return new Content(
            view: 'emails.invitation',
            with: [
                'invitation'  => $this->invitation,
                'inviter'     => $this->invitation->inviter,
                'orgName'     => $this->invitation->organization->name,
                'role'        => $this->invitation->role->value,
                'acceptUrl'   => url('/invitations/' . $this->invitation->token),
                'expiresAt'   => $this->invitation->expires_at,
            ],
        );
    }
}
