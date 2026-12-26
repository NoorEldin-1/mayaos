@php
    $isLight = ($theme ?? 'dark') === 'light';
    $heading = $isLight ? '#111111' : '#ffffff';
    $body    = $isLight ? '#3d3d46' : '#cccccc';
    $muted   = $isLight ? '#6b6b76' : '#999999';
    $codeBg  = $isLight ? '#f2f2f4' : '#1a1a1a';
    $codeBrd = $isLight ? '#e6e6ea' : '#252525';
@endphp
<x-email-layout title="Your Kha Marketing verification code" :theme="$theme ?? 'dark'">
    <h2 style="color:{{ $heading }};font-size:22px;font-weight:600;margin:0 0 12px;line-height:1.3;">Verify your email</h2>
    <p style="color:{{ $body }};line-height:1.6;font-size:15px;margin:0 0 16px;">
        Use the code below to finish creating your Kha Marketing account.
    </p>

    <p style="margin:24px 0;">
        <span style="background:{{ $codeBg }};border:1px solid {{ $codeBrd }};color:{{ $heading }};padding:16px 32px;border-radius:8px;display:inline-block;font-weight:700;font-size:32px;letter-spacing:8px;font-family:monospace;">{{ $code }}</span>
    </p>

    <p style="color:{{ $muted }};font-size:13px;line-height:1.6;margin:16px 0 0;">
        This code expires in 10 minutes. If you didn't request it, you can safely ignore this email.
    </p>
</x-email-layout>
