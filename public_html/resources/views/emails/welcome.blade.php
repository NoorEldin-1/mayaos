<x-email-layout title="Welcome to Kha Marketing">
    <h2 style="color:#ffffff;font-size:22px;font-weight:600;margin:0 0 12px;line-height:1.3;">Welcome to Kha Marketing, {{ $user->name }} 👋</h2>
    <p style="color:#cccccc;line-height:1.6;font-size:15px;margin:0 0 16px;">
        We're glad you're here. Kha Marketing lets you plan, generate, and schedule posts across 10+ social networks — powered by AI agents.
    </p>

    <p style="color:#cccccc;line-height:1.6;font-size:15px;margin:16px 0;">
        Get started by connecting your first account:
    </p>

    <p style="margin:24px 0;">
        <a href="{{ config('app.url') }}/integrations" style="background:#2563eb;color:#ffffff;padding:14px 28px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:600;font-size:14px;">
            Connect an account
        </a>
    </p>

    <div style="margin-top:32px;padding-top:24px;border-top:1px solid #252525;">
        <p style="color:#999999;font-size:13px;line-height:1.6;margin:0;">
            <strong style="color:#ffffff;">What's next?</strong><br>
            • Connect Twitter, Instagram, LinkedIn, Facebook + 6 more platforms<br>
            • Schedule posts on a visual calendar<br>
            • Generate captions and images with AI<br>
            • Automate publishing with Plugs &amp; RSS feeds
        </p>
    </div>
</x-email-layout>
