import { GUIDES } from '@/lib/guides';

/** The pages anybody can open. Only what really answers stands here: the browser test opens each of them. */
export const PUBLIC_PAGES = [
    '/', '/features', '/pricing', '/agent', '/tools', '/evaluate', '/compare', '/enterprise', '/customers', '/about', '/contact', '/hiring', '/blog', '/news', '/status', '/security', '/dpa', '/privacy-policy', '/terms-of-service',
    '/docs', '/docs/api', ...GUIDES.map((g) => `/docs/${g.slug}`),
];

/** Where the app itself begins. A search engine finds nothing there but the sign-in page. */
export const APP_PAGES = [
    '/api/', '/account', '/admin', '/ads-manager', '/ads', '/ai-agent', '/analytics', '/billing', '/brand-voice', '/calendar', '/call-center', '/command-center', '/dashboard', '/finance', '/google-ads-manager', '/google-scoring', '/hr', '/inbox', '/integrations', '/invitations', '/knowledge-base', '/legal-advisor',
    '/linkedin-ads-manager', '/marketing$', '/media', '/onboarding', '/operations-hub', '/posts', '/products', '/profile', '/reputation-intelligence', '/sales', '/settings', '/smart-automations', '/strategy', '/support', '/tiktok-ads-manager', '/time', '/twitter-ads-manager', '/usage', '/warehouse', '/website',
    // Opened with a link meant for one person.
    '/call/', '/contract/', '/e/', '/email/', '/invoice/', '/marketing-report/', '/quote/', '/rate/', '/review/', '/reset-password', '/two-factor-challenge', '/unsubscribe/',
];

/** The address people see, also behind a proxy. */
export function originOf(request: { headers: Pick<Headers, 'get'> }): string {
    if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? 'localhost:3000';
    const proto = request.headers.get('x-forwarded-proto')?.split(',')[0] ?? 'http';
    return `${proto === 'https' ? 'https' : 'http'}://${/^[\w.:[\]-]+$/.test(host) ? host : 'localhost:3000'}`;
}
