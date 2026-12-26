<x-email-layout title="Verify your email">
    <h2 style="color:#ffffff;font-size:22px;font-weight:600;margin:0 0 12px;line-height:1.3;">Confirm your email</h2>
    <p style="color:#cccccc;line-height:1.6;font-size:15px;margin:0 0 16px;">
        Click the button below to verify your email address and finish setting up your Kha Marketing account.
    </p>

    <p style="margin:24px 0;">
        <a href="{{ $url }}" style="background:#2563eb;color:#ffffff;padding:14px 28px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:600;font-size:14px;">
            Verify email
        </a>
    </p>

    <p style="color:#999999;line-height:1.6;font-size:13px;margin:24px 0 0;">
        This link expires in {{ config('auth.verification.expire', 60) }} minutes. If you didn't create a Kha Marketing account, you can safely ignore this email.
    </p>

    <div style="margin-top:24px;padding-top:16px;border-top:1px solid #252525;">
        <p style="color:#666666;font-size:12px;line-height:1.5;margin:0;word-break:break-all;">
            Button not working? Paste this URL into your browser:<br>
            <span style="color:#999999;">{{ $url }}</span>
        </p>
    </div>
</x-email-layout>
