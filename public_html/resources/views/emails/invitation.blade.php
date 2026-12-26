<x-email-layout title="You're invited">
    <h2 style="color:#ffffff;font-size:22px;font-weight:600;margin:0 0 12px;line-height:1.3;">You're invited to join {{ $orgName }}</h2>
    <p style="color:#cccccc;line-height:1.6;font-size:15px;margin:0 0 16px;">
        {{ $inviter?->name ?? 'A teammate' }} has invited you to join <strong style="color:#ffffff;">{{ $orgName }}</strong> on Kha Marketing as a <strong style="color:#2dd4bf;">{{ $role }}</strong>.
    </p>

    <p style="margin:24px 0;">
        <a href="{{ $acceptUrl }}" style="background:#2563eb;color:#ffffff;padding:14px 28px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:600;font-size:14px;">
            Accept invitation
        </a>
    </p>

    <p style="color:#999999;line-height:1.6;font-size:13px;margin:24px 0 0;">
        This invitation expires on {{ $expiresAt->format('M j, Y \a\t H:i') }}.
        If you don't have a Kha Marketing account yet, you'll be prompted to create one with this email.
    </p>

    <div style="margin-top:24px;padding-top:16px;border-top:1px solid #252525;">
        <p style="color:#666666;font-size:12px;line-height:1.5;margin:0;word-break:break-all;">
            Button not working? Paste this URL into your browser:<br>
            <span style="color:#999999;">{{ $acceptUrl }}</span>
        </p>
    </div>
</x-email-layout>
