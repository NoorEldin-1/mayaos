import { originOf, PUBLIC_PAGES } from '@/lib/public-pages';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Response {
    const origin = originOf(request);
    const urls = PUBLIC_PAGES.map((p) => `  <url><loc>${origin}${p}</loc></url>`);
    return new Response(['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n'), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
