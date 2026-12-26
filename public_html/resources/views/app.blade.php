<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}" dir="ltr" class="light">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="csrf-token" content="{{ csrf_token() }}">
    @if (config('services.google_site_verification'))
        <meta name="google-site-verification" content="{{ config('services.google_site_verification') }}">
    @endif
    @php
        // Brand name shown in the UI (resources/js/lib/brand.ts reads the meta tag below).
        $appName = 'MayaOS';
        $appDescription = 'MayaOS is the AI marketing workspace to plan, create, publish and measure your social media across 10+ networks.';
        $pageTitle = match (true) {
            request()->routeIs('landing.privacy') => "{$appName} Privacy Policy",
            request()->routeIs('landing.terms') => "{$appName} Terms of Service",
            default => $appName,
        };
        // Built from config('app.url') so it always matches the canonical URL registered
        // with OAuth providers, even when this page is served on maya-os.com.
        $privacyUrl = rtrim((string) config('app.url'), '/').'/privacy-policy';
    @endphp
    <meta name="brand" content="{{ $appName }}">
    <link rel="icon" href="/maya-assets/mayaos-favicon.ico" sizes="any">
    <link rel="icon" type="image/png" href="/maya-assets/mayaos-180.png">
    <link rel="apple-touch-icon" href="/maya-assets/mayaos-180.png">
    <meta name="theme-color" content="#E81C8C">
    <title inertia>{{ $pageTitle }}</title>

    {{-- App identity in the raw HTML, for anything that reads the page without running
         JavaScript (crawlers, link previews, OAuth app reviewers). No <meta name="description">
         here: pages set their own through Inertia's <Head>, which would otherwise duplicate it. --}}
    <meta name="application-name" content="{{ $appName }}">
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="{{ $appName }}">
    <meta property="og:title" content="{{ $appName }}">
    <meta property="og:description" content="{{ $appDescription }}">
    <meta property="og:url" content="{{ url()->current() }}">
    <link rel="privacy-policy" href="{{ $privacyUrl }}">
    <script type="application/ld+json">
        {!! json_encode([
            '@context' => 'https://schema.org',
            '@type' => 'SoftwareApplication',
            'name' => $appName,
            'url' => config('app.url'),
            'description' => $appDescription,
            'applicationCategory' => 'BusinessApplication',
            'operatingSystem' => 'Web',
        ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG) !!}
    </script>

    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@500;600;700&family=Inter:wght@400;500;600;700&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet">

    {{-- Apply the saved theme + language before first paint, so the page never flashes. --}}
    <script>
        (function () {
            try {
                var t = localStorage.getItem('kha.theme');
                if (t !== 'dark' && t !== 'light') {
                    t = 'light';
                }
                document.documentElement.classList.remove('dark', 'light');
                document.documentElement.classList.add(t);
                document.documentElement.dataset.theme = t;

                var l = localStorage.getItem('kha.lang');
                if (l !== 'en' && l !== 'ar') {
                    l = (navigator.language || 'en').slice(0, 2) === 'ar' ? 'ar' : 'en';
                }
                document.documentElement.lang = l;
                document.documentElement.dir  = l === 'ar' ? 'rtl' : 'ltr';
            } catch (_) { /* ignore */ }
        })();
    </script>

    @viteReactRefresh
    @vite(['resources/scss/app.scss', 'resources/js/app.tsx'])
    @inertiaHead
</head>
<body class="antialiased bg-carbon-50 text-carbon-900 font-sans">
    {{-- Plain-HTML fallback for clients without JavaScript. Browsers with JS ignore it. --}}
    <noscript>
        <h1>{{ $appName }}</h1>
        <p>{{ $appDescription }}</p>
        <p><a href="{{ $privacyUrl }}">Privacy Policy</a></p>
    </noscript>
    @inertia
</body>
</html>
