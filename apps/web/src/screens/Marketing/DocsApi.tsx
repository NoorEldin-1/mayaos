'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight, ChevronDown, KeyRound } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container, SiteCard } from '@components/Landing/ui';
import { MarketingButton } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import { Loading, Row, useApi } from '@/modules/kit';

const ABILITIES: [string, string][] = [
    ['*',                  'Everything its owner may do'],
    ['read',               'The actions marked "read" below, GET /engines, GET /usage'],
    ['write',              'All actions below, GET /engines, GET /usage'],
    ['posts:read',         'GET /posts, GET /posts/{id}'],
    ['posts:write',        'POST /posts, PUT /posts/{id}, DELETE /posts/{id}'],
    ['integrations:read',  'GET /integrations, GET /integrations/{id}'],
    ['media:read',         'GET /media'],
    ['media:write',        'POST /media/upload, POST /media/upload-url'],
    ['analytics:read',     'GET /analytics/*'],
    ['notifications:read', 'GET /notifications'],
];

const ENDPOINTS: { group: string; items: [string, string, string][] }[] = [
    { group: 'Identity', items: [
        ['GET', '/me',      'Who the key belongs to, and the workspace it opens.'],
        ['GET', '/engines', 'The sections that are open to this workspace, with their actions.'],
        ['GET', '/usage',   'What the AI used this month. Admins only.'],
    ] },
    { group: 'Posts', items: [
        ['GET',    '/posts',      'Paginated list of posts. Pass from and to (ISO 8601) for a calendar view.'],
        ['GET',    '/posts/{id}', 'A single post with its tags and integration.'],
        ['POST',   '/posts',      'Create a draft, or schedule it by setting state: QUEUE.'],
        ['PUT',    '/posts/{id}', 'Update a post.'],
        ['DELETE', '/posts/{id}', 'Delete a post.'],
    ] },
    { group: 'Integrations', items: [
        ['GET', '/integrations',      'Connected channels in the organization.'],
        ['GET', '/integrations/{id}', 'A single connected channel.'],
    ] },
    { group: 'Media', items: [
        ['GET',  '/media',            'Your media library.'],
        ['POST', '/media/upload',     'Upload a file.'],
        ['POST', '/media/upload-url', 'Import media from a URL.'],
    ] },
    { group: 'Analytics', items: [
        ['GET', '/analytics/overview',                  'Totals across channels. days sets the look-back window (default 30).'],
        ['GET', '/analytics/channel/{integration_id}', 'Metrics for one channel.'],
    ] },
    { group: 'Notifications', items: [
        ['GET', '/notifications', 'Your notifications. unread=1 filters to unread; limit 1-100 (default 20).'],
    ] },
];

const ERRORS: [string, string][] = [
    ['401', 'Missing/invalid token.'],
    ['403', "The section is closed, or the key or its owner may not do this."],
    ['404', 'Resource not found, or not owned by your organization.'],
    ['422', 'Validation error — body has errors keyed by field name.'],
    ['429', 'Rate limit exceeded.'],
    ['500', 'Server error. Retry with exponential backoff.'],
];

const METHOD: Record<string, string> = {
    GET:    'border-success-border bg-success-bg text-success',
    POST:   'border-info-border bg-info-bg text-info',
    PUT:    'border-warning-border bg-warning-bg text-warning',
    DELETE: 'border-error-border bg-error-bg text-error',
};

const H2 = 'font-display text-h3 text-carbon-900';

function Code({ children }: { children: string }) {
    return (
        <pre className="overflow-x-auto rounded-xl border border-[#26262b] bg-[#111113] p-4 font-mono text-[13px] leading-relaxed text-[#e7e7ea]">
            {children}
        </pre>
    );
}

export default function DocsApi() {
    const { t, lang } = useTranslation();
    // The API answers on whichever host the visitor is on.
    const [origin, setOrigin] = useState('https://kha-marketing.maya-os.com');
    useEffect(() => { setOrigin(window.location.origin); }, []);
    const base = `${origin}/api/v1`;
    // Written by the API from its own actions, so nothing here can be out of date.
    const { data: spec, error, reload } = useApi<Row>('/api/v1/openapi.json');
    const engines: [string, Row[], string[]][] = Object.entries<Row>(spec?.paths ?? {}).filter(([path]) => path.endsWith('/run')).map(([path, item]) => {
        const reads = /may run: ([^.]*)\./.exec(item.post.description)?.[1].split(', ') ?? [];
        return [path.replace('/api/v1', ''), item.post.requestBody.content['application/json'].schema.oneOf, reads];
    });

    return (
        <MarketingLayout title={t('site.nav.docs')} description={t('site.docs.sub')}>
            <MarketingHero eyebrow={t('site.docs.eyebrow')} title={t('site.docs.title')} accent={t('site.docs.accent')} subtitle={t('site.docs.sub')}>
                <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                    <MarketingButton href="/settings#tokens" icon={<KeyRound size={16} />}>{t('site.docs.token')}</MarketingButton>
                    <MarketingButton href="/api/v1/openapi.json" variant="outline" target="_blank" rel="noopener" trailingIcon={<ArrowUpRight size={16} />}>
                        {t('site.docs.full')}
                    </MarketingButton>
                </div>
                {lang === 'ar' && <p className="mt-4 text-caption text-carbon-400">{t('site.docs.enNote')}</p>}
            </MarketingHero>

            <div dir="ltr" lang="en">
                <Container className="max-w-4xl pb-24 pt-10">
                    <div className="flex flex-col gap-14 text-start">
                        <section className="flex flex-col gap-4">
                            <h2 className={H2}>Quickstart</h2>
                            <ol className="grid gap-3 sm:grid-cols-3">
                                {[
                                    ['Create a token', 'Open Settings → API tokens and create a key for this workspace with the narrowest abilities you need.'],
                                    ['Send it as a bearer token', 'Add Authorization: Bearer YOUR_TOKEN and Accept: application/json to every request.'],
                                    ['Call the API', 'Start with GET /me to check the token and see which organization it operates on.'],
                                ].map(([h, b], i) => (
                                    <SiteCard key={h} className="p-5">
                                        <span className="font-mono text-caption font-semibold text-pulse-600 dark:text-pulse-400">0{i + 1}</span>
                                        <h3 className="mt-2 font-semibold text-carbon-900">{h}</h3>
                                        <p className="mt-1 text-body-sm leading-relaxed text-carbon-500">{b}</p>
                                    </SiteCard>
                                ))}
                            </ol>
                            <Code>{`curl ${base}/me \\\n  -H "Authorization: Bearer YOUR_TOKEN" \\\n  -H "Accept: application/json"`}</Code>
                        </section>

                        <section className="flex flex-col gap-4">
                            <h2 className={H2}>Base URL &amp; versioning</h2>
                            <Code>{base}</Code>
                            <p className="text-body leading-relaxed text-carbon-600">
                                <code className="font-mono text-body-sm text-carbon-900">/api/v1/*</code> is stable — non-breaking changes only.
                                Breaking changes will ship under <code className="font-mono text-body-sm text-carbon-900">/api/v2/*</code> with a deprecation window on v1.
                            </p>
                        </section>

                        <section className="flex flex-col gap-4">
                            <h2 className={H2}>Rate limits</h2>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <SiteCard className="p-5"><p className="font-display text-h3 text-carbon-900">120<span className="text-body font-medium text-carbon-500"> / min</span></p><p className="mt-1 text-body-sm text-carbon-500">For all keys of a workspace together.</p></SiteCard>
                                <SiteCard className="p-5"><p className="font-display text-h3 text-carbon-900">1–120<span className="text-body font-medium text-carbon-500"> / min</span></p><p className="mt-1 text-body-sm text-carbon-500">A lower limit you can give a single key.</p></SiteCard>
                            </div>
                            <p className="text-body-sm text-carbon-500">Exceeding the limit returns <code className="font-mono text-carbon-900">429 Too Many Requests</code> with a <code className="font-mono text-carbon-900">Retry-After</code> header.</p>
                        </section>

                        <section className="flex flex-col gap-4">
                            <h2 className={H2}>Abilities</h2>
                            <p className="text-body leading-relaxed text-carbon-600">Tokens are issued with one or more abilities that gate which endpoints they can call. Pick the narrowest set that fits.</p>
                            <div className="overflow-x-auto rounded-2xl border border-carbon-200 bg-card shadow-card">
                                <table className="w-full min-w-[520px] text-body-sm">
                                    <thead>
                                        <tr className="border-b border-carbon-200 bg-carbon-50">
                                            <th className="p-3.5 text-start font-mono text-caption font-semibold uppercase tracking-[1.2px] text-carbon-400">Ability</th>
                                            <th className="p-3.5 text-start font-mono text-caption font-semibold uppercase tracking-[1.2px] text-carbon-400">Grants access to</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-carbon-200">
                                        {ABILITIES.map(([a, g]) => (
                                            <tr key={a}>
                                                <td className="whitespace-nowrap p-3.5 font-mono text-carbon-900">{a}</td>
                                                <td className="p-3.5 font-mono text-[12.5px] text-carbon-600">{g}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </section>

                        <section className="flex flex-col gap-4">
                            <h2 className={H2}>Endpoints</h2>
                            <div className="flex flex-col gap-5">
                                {ENDPOINTS.map(g => (
                                    <SiteCard key={g.group} className="overflow-hidden">
                                        <p className="border-b border-carbon-200 bg-carbon-50 px-5 py-3 font-mono text-caption font-semibold uppercase tracking-[1.4px] text-carbon-500">{g.group}</p>
                                        <ul className="divide-y divide-carbon-200">
                                            {g.items.map(([m, path, desc]) => (
                                                <li key={m + path} className="flex flex-col gap-1.5 px-5 py-3.5 sm:flex-row sm:items-center sm:gap-4">
                                                    <span className="flex shrink-0 items-center gap-2.5 sm:w-[300px]">
                                                        <span className={cn('w-[58px] rounded-md border px-1.5 py-0.5 text-center font-mono text-[11px] font-bold', METHOD[m])}>{m}</span>
                                                        <code className="font-mono text-body-sm text-carbon-900">{path}</code>
                                                    </span>
                                                    <span className="text-body-sm text-carbon-500">{desc}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </SiteCard>
                                ))}
                            </div>
                        </section>

                        <section className="flex flex-col gap-4">
                            <h2 className={H2}>Actions</h2>
                            <p className="text-body leading-relaxed text-carbon-600">Each section has one address. Send the name of an action and its input. The section must be open to the workspace, and the owner of the key must be allowed to do it.</p>
                            <Code>{`curl -X POST ${base}/sales/run \\\n  -H "Authorization: Bearer YOUR_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"action": "list_customers", "input": {"q": "mona"}}'`}</Code>
                            {!spec ? <Loading error={error} reload={reload} /> : engines.map(([path, actions, reads]) => (
                                <details key={path} className="group min-w-0 rounded-2xl border border-carbon-200 bg-card shadow-card">
                                    <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-5 py-3 [&::-webkit-details-marker]:hidden">
                                        <span className={cn('w-[58px] rounded-md border px-1.5 py-0.5 text-center font-mono text-[11px] font-bold', METHOD.POST)}>POST</span>
                                        <code className="min-w-0 flex-1 break-all font-mono text-body-sm text-carbon-900">{path}</code>
                                        <span className="hidden text-body-sm text-carbon-500 sm:inline">{actions.length} actions</span>
                                        <ChevronDown size={16} aria-hidden className="shrink-0 text-carbon-400 transition-transform group-open:rotate-180" />
                                    </summary>
                                    <ul className="divide-y divide-carbon-200 border-t border-carbon-200">{actions.map((a) => {
                                        const fields = Object.keys(a.properties.input.properties ?? {});
                                        const needed: string[] = a.properties.input.required ?? [];
                                        return (
                                            <li key={a.title} className="px-5 py-3">
                                                <p className="flex flex-wrap items-center gap-2"><code className="font-mono text-body-sm font-semibold text-carbon-900">{a.title}</code><span className="rounded-md border border-carbon-200 px-1.5 py-0.5 text-[11px] text-carbon-500">{reads.includes(a.title) ? 'read' : 'write'}</span></p>
                                                {fields.length > 0 && <p className="mt-1.5 break-words font-mono text-[12.5px] leading-relaxed text-carbon-500">{fields.map((f) => (needed.includes(f) ? `${f}*` : f)).join(', ')}</p>}
                                            </li>
                                        );
                                    })}</ul>
                                </details>
                            ))}
                            <p className="text-body-sm text-carbon-500">Fields with * are required. Types and allowed values are in the <a href="/api/v1/openapi.json" target="_blank" rel="noopener" className="font-medium text-carbon-900 underline underline-offset-4">OpenAPI document</a>.</p>
                        </section>

                        <section className="flex flex-col gap-4">
                            <h2 className={H2}>Errors</h2>
                            <p className="text-body leading-relaxed text-carbon-600">Every refusal has <code className="font-mono text-body-sm text-carbon-900">status: &quot;error&quot;</code> and a <code className="font-mono text-body-sm text-carbon-900">message</code>. Most have a <code className="font-mono text-body-sm text-carbon-900">reason_code</code>, such as MODULE_DISABLED, UNKNOWN_ACTION or INSUFFICIENT_ABILITY.</p>
                            <div className="overflow-hidden rounded-2xl border border-carbon-200 bg-card shadow-card">
                                <ul className="divide-y divide-carbon-200">
                                    {ERRORS.map(([code, msg]) => (
                                        <li key={code} className="flex items-center gap-4 px-5 py-3 text-body-sm">
                                            <span className="w-10 font-mono font-bold text-carbon-900">{code}</span>
                                            <span className="text-carbon-600">{msg}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        </section>
                    </div>
                </Container>
            </div>
        </MarketingLayout>
    );
}
