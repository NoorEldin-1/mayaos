<x-email-layout title="Reset your password">
    <h2 style="color:#ffffff;font-size:20px;font-weight:600;margin:0 0 12px;line-height:1.3;">Reset your password</h2>
    <p style="color:#cccccc;line-height:1.6;font-size:15px;margin:0 0 16px;">
        Hi {{ $name }},
    </p>
    <p style="color:#cccccc;line-height:1.6;font-size:15px;margin:0 0 16px;">
        You're receiving this email because we got a request to reset the password on your Kha Marketing account. Click the button below to set a new one.
    </p>

    <p style="margin:24px 0;">
        <a href="{{ $url }}" target="_blank" rel="noopener" style="background:#2563eb;color:#ffffff;padding:14px 28px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:600;font-size:14px;">
            Reset password
        </a>
    </p>

    <p style="color:#999999;font-size:13px;line-height:1.6;margin-top:24px;">
        This link expires in {{ $expiresInMinutes }} minutes. If you didn't request a reset, you can safely ignore this email.
    </p>
    <p style="color:#999999;font-size:12px;line-height:1.6;margin-top:16px;word-break:break-all;">
        Trouble clicking? Paste this URL into your browser:<br>
        <span style="color:#2dd4bf;">{{ $url }}</span>
    </p>
</x-email-layout>
