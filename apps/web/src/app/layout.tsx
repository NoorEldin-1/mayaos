import type { Metadata, Viewport } from 'next';
import { ReactNode, Suspense } from 'react';
import { Assist } from '@components/Controls';
import AgentDock from '@components/Layout/AgentDock';
import RecordingPill from '@components/Layout/RecordingPill';
import { AskHost } from '@components/UI/Ask';
import { ABOUT_MAYAOS } from '@/lib/brand';
import { PageRoot } from '@/lib/inertia';
import '@/styles/app.scss';

const NAME = 'MayaOS';
const DESCRIPTION = ABOUT_MAYAOS;
const FONTS =
    'https://fonts.googleapis.com/css2?family=Inter+Tight:wght@500;600;700&family=Inter:wght@400;500;600;700&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&display=swap';

// Pages add their own description, so there is none here.
export const metadata: Metadata = {
    title: NAME,
    applicationName: NAME,
    openGraph: { type: 'website', siteName: NAME, title: NAME, description: DESCRIPTION },
    // The number lets browsers go of the old picture they keep.
    icons: {
        icon: [{ url: '/brand/mayaos-mark.svg?v=2', type: 'image/svg+xml' }, { url: '/maya-assets/mayaos-favicon.ico?v=2', sizes: 'any' }, { url: '/maya-assets/mayaos-180.png?v=2', type: 'image/png' }],
        apple: '/maya-assets/mayaos-180.png?v=2',
    },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#141318' };

/** Applies the saved theme and language before the first paint, so the page never flashes. */
const BOOT = `(function(){try{
var r=document.documentElement,t=localStorage.getItem('kha.theme');
if(t!=='dark'&&t!=='light')t='dark';
r.classList.remove('dark','light');r.classList.add(t);r.dataset.theme=t;
var l=localStorage.getItem('kha.lang');
if(l!=='en'&&l!=='ar')l=(navigator.language||'en').slice(0,2)==='ar'?'ar':'en';
r.lang=l;r.dir=l==='ar'?'rtl':'ltr';
}catch(_){}})();`;

const ABOUT = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: NAME,
    description: DESCRIPTION,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
});

export default function RootLayout({ children }: { children: ReactNode }) {
    return (
        <html lang="en" dir="ltr" className="dark" suppressHydrationWarning>
            <head>
                <script dangerouslySetInnerHTML={{ __html: BOOT }} />
                <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ABOUT }} />
                <link rel="privacy-policy" href="/privacy-policy" />
                <link rel="preconnect" href="https://fonts.googleapis.com" />
                <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
                <link href={FONTS} rel="stylesheet" />
            </head>
            <body className="bg-carbon-50 font-sans text-carbon-900 antialiased">
                {/* For anything that reads the page without JavaScript (crawlers, app reviewers). */}
                <noscript>
                    <h1>{NAME}</h1>
                    <p>{DESCRIPTION}</p>
                    <p><a href="/privacy-policy">Privacy Policy</a></p>
                </noscript>
                <Suspense>
                    <PageRoot>
                        {children}
                        <AgentDock />
                        <RecordingPill />
                        <AskHost />
                        <Assist />
                    </PageRoot>
                </Suspense>
            </body>
        </html>
    );
}
