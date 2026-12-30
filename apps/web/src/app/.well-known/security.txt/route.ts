import { originOf } from '@/lib/public-pages';

export const dynamic = 'force-dynamic';

/** Where to report a weakness (RFC 9116). The file counts only until its last day, so that day moves by itself. */
export function GET(request: Request): Response {
    const origin = originOf(request);
    const expires = new Date(Date.now() + 180 * 86_400_000).toISOString();
    const lines = [`Contact: ${origin}/contact`, `Expires: ${expires}`, 'Preferred-Languages: en, ar', `Canonical: ${origin}/.well-known/security.txt`, `Policy: ${origin}/security`, ''];
    return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
