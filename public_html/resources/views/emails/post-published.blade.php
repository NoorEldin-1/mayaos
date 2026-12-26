<x-email-layout title="Post published">
    <h2 style="color:#ffffff;font-size:20px;font-weight:600;margin:0 0 12px;line-height:1.3;">✅ Your post is live</h2>
    <p style="color:#cccccc;line-height:1.6;font-size:15px;margin:0 0 16px;">
        Your post on <strong style="color:#ffffff;">{{ $integration?->name ?? 'your account' }}</strong> has been published successfully.
    </p>

    @if (!empty($post->content))
        <div style="background:#0e0e0e;border:1px solid #252525;border-radius:8px;padding:16px;margin:16px 0;color:#dddddd;font-size:14px;line-height:1.5;">
            {{ \Illuminate\Support\Str::limit($post->content, 280) }}
        </div>
    @endif

    @if ($releaseUrl)
        <p style="margin:24px 0;">
            <a href="{{ $releaseUrl }}" target="_blank" rel="noopener" style="background:#2563eb;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:600;font-size:14px;">
                View post
            </a>
        </p>
    @endif

    <p style="color:#999999;font-size:13px;margin-top:24px;">
        Posted at {{ optional($post->published_at)->format('M j, Y · H:i') ?? 'now' }}.
    </p>
</x-email-layout>
