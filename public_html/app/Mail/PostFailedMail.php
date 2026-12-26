<?php

namespace App\Mail;

use App\Models\Post;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;

class PostFailedMail extends Mailable implements ShouldQueue
{
    use Queueable, SerializesModels;

    public function __construct(public Post $post)
    {
    }

    public function envelope(): Envelope
    {
        return new Envelope(
            subject: '⚠️ Post publishing failed',
        );
    }

    public function content(): Content
    {
        return new Content(
            view: 'emails.post-failed',
            with: [
                'post'         => $this->post,
                'integration'  => $this->post->integration,
                'errorMessage' => $this->post->error,
            ],
        );
    }
}
