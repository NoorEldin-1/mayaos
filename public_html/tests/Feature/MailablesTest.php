<?php

namespace Tests\Feature;

use App\Mail\WelcomeMail;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class MailablesTest extends TestCase
{
    use RefreshDatabase;

    public function test_welcome_mail_renders_with_user_name(): void
    {
        $user = User::factory()->create(['name' => 'Bob', 'email' => 'bob@ex.com']);
        $mail = new WelcomeMail($user);

        $rendered = $mail->render();
        $envelope = $mail->envelope();

        $this->assertSame('Welcome to Kha Marketing 🚀', $envelope->subject);
        $this->assertStringContainsString('Bob', $rendered);
        $this->assertStringContainsString('Connect an account', $rendered);
    }
}
