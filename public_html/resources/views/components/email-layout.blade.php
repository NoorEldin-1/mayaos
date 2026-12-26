@props(['title' => 'Kha Marketing', 'theme' => 'dark'])
@php
    // Mirrors the app's dark/light themes. Dark is the default so existing
    // mails that don't pass a theme keep their current look.
    $isLight = $theme === 'light';
    $bg      = $isLight ? '#f2f2f4' : '#0e0e0e';
    $card    = $isLight ? '#ffffff' : '#1a1919';
    $border  = $isLight ? '#e6e6ea' : '#252525';
    $heading = $isLight ? '#111111' : '#ffffff';
    $muted   = $isLight ? '#6b6b76' : '#999999';
@endphp
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>{{ $title }}</title>
</head>
<body style="margin:0;padding:0;background:{{ $bg }};color:{{ $heading }};font-family:'Manrope',Inter,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{{ $bg }};padding:40px 0;">
        <tr><td align="center">
            <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="background:{{ $card }};border-radius:12px;border:1px solid {{ $border }};max-width:560px;width:100%;">
                <tr><td style="padding:32px;">
                    <div style="font-size:22px;font-weight:700;color:{{ $heading }};margin-bottom:24px;letter-spacing:-0.5px;">
                        <span style="background:linear-gradient(135deg,#2563eb 0%,#0d9488 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;">Kha Marketing</span>
                    </div>
                    {{ $slot }}
                    <div style="margin-top:32px;padding-top:24px;border-top:1px solid {{ $border }};color:{{ $muted }};font-size:12px;line-height:1.5;">
                        © {{ date('Y') }} Kha Marketing · <a href="{{ config('app.url') }}" style="color:{{ $muted }};text-decoration:underline;">{{ parse_url(config('app.url'), PHP_URL_HOST) ?? 'kha.com' }}</a>
                        <br>
                        You're receiving this email because you have an account on Kha Marketing. Manage notifications in your <a href="{{ config('app.url') }}/settings/notifications" style="color:{{ $isLight ? '#2563eb' : '#2dd4bf' }};text-decoration:none;">settings</a>.
                    </div>
                </td></tr>
            </table>
        </td></tr>
    </table>
</body>
</html>
