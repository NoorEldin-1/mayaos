<x-email-layout title="Post failed">
    <h2 style="color:#ffffff;font-size:20px;font-weight:600;margin:0 0 12px;line-height:1.3;">⚠️ Your post couldn't be published</h2>
    <p style="color:#cccccc;line-height:1.6;font-size:15px;margin:0 0 16px;">
        We tried to publish your post to <strong style="color:#ffffff;">{{ $integration?->name ?? 'your account' }}</strong> but it failed.
    </p>

    @if ($errorMessage)
        <div style="background:#0e0e0e;border:1px solid #ef4444;border-radius:8px;padding:16px;margin:16px 0;color:#ef4444;font-family:Consolas,Monaco,monospace;font-size:13px;line-height:1.5;word-break:break-word;">
            {{ \Illuminate\Support\Str::limit($errorMessage, 600) }}
        </div>
    @endif

    <p style="color:#cccccc;font-size:14px;line-height:1.6;">
        You can review and retry the post from your dashboard.
    </p>

    <p style="margin:24px 0;">
        <a href="{{ config('app.url') }}/posts/{{ $post->id }}" style="background:#2563eb;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:600;font-size:14px;">
            Open post
        </a>
    </p>
</x-email-layout>
