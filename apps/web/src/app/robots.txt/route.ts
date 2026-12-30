import { APP_PAGES, originOf } from '@/lib/public-pages';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Response {
    const lines = ['User-agent: *', ...APP_PAGES.map((p) => `Disallow: ${p}`), '', `Sitemap: ${originOf(request)}/sitemap.xml`, ''];
    return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
