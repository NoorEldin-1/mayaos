import { NextRequest, NextResponse } from 'next/server';

const HEADER = 'X-Correlation-Id';
const yes = (name: string): boolean => process.env[name] === 'true';

/**
 * What every page carries besides the fixed headers of next.config.ts, and the two moves to the one right address. Read when the server
 * runs, so a policy can be tried and taken back without a new build. All of it is off until it is set:
 * CSP, CSP_REPORT_ONLY, HSTS_PRELOAD, REDIRECT_HTTPS, CANONICAL_HOST.
 */
export function middleware(request: NextRequest): NextResponse {
    const host = (request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '').toLowerCase();
    const secure = (request.headers.get('x-forwarded-proto') ?? '').split(',')[0].trim() === 'https';
    const canonical = process.env.CANONICAL_HOST?.toLowerCase();
    const inside = /^(localhost|127\.|10\.|172\.|192\.168\.|\[)/.test(host) || !host.includes('.');
    // First the host and then the scheme, in one step. The servers' own checks come on an inside address and are left alone.
    const elsewhere = Boolean(canonical && host.split(':')[0] !== canonical);
    if (!inside && (elsewhere || (yes('REDIRECT_HTTPS') && !secure))) {
        const scheme = secure || yes('REDIRECT_HTTPS') ? 'https' : 'http';
        return NextResponse.redirect(`${scheme}://${elsewhere ? canonical : host}${request.nextUrl.pathname}${request.nextUrl.search}`, 301);
    }

    const response = NextResponse.next();
    const given = request.headers.get(HEADER);
    response.headers.set(HEADER, given && /^[A-Za-z0-9-]{1,128}$/.test(given) ? given : crypto.randomUUID());
    response.headers.set('X-XSS-Protection', '0');
    if (secure) response.headers.set('Strict-Transport-Security', `max-age=${Number(process.env.HSTS_MAX_AGE) || 31_536_000}; includeSubDomains${yes('HSTS_PRELOAD') ? '; preload' : ''}`);
    if (process.env.CSP) response.headers.set('Content-Security-Policy', process.env.CSP);
    if (process.env.CSP_REPORT_ONLY) response.headers.set('Content-Security-Policy-Report-Only', process.env.CSP_REPORT_ONLY);
    return response;
}

/** Pages only. What the API answers has its own headers, and a file on its way to it must not be held in memory here. */
export const config = { matcher: ['/((?!api/|_next/|storage/|integrations/connect/|integrations/callback/|webhooks/|stripe/|paymob/|data-deletion/|go/|e/|w/|website/track|images/|brand/|maya-assets/|favicon.ico).*)'] };
