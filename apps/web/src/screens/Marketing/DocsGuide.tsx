'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import MarketingLayout from '@components/Landing/MarketingLayout';
import { Container } from '@components/Landing/ui';
import { GROUPS, type Guide, GUIDES } from '@/lib/guides';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { useWords } from '@/modules/kit';

export default function DocsGuide({ guide }: { guide: Guide }) {
    const { t, tr, say, label } = useWords();
    const [origin, setOrigin] = useState('');
    useEffect(() => setOrigin(window.location.origin), []);
    const at = GUIDES.indexOf(GUIDES.find((g) => g.slug === guide.slug)!);
    const next = GUIDES[at + 1];
    const quiet = 'text-carbon-500 hover:text-carbon-900';
    return (
        <MarketingLayout title={say(guide.title)} description={say(guide.about)}>
            <Container className="grid gap-10 pb-20 pt-12 text-start lg:grid-cols-[13.125rem_minmax(0,1fr)_10.625rem]">
                <nav aria-label={t('site.nav.docs')} className="hidden self-start lg:sticky lg:top-24 lg:block">
                    <ul className="space-y-5">{GROUPS.map(([group]) => (
                        <li key={group}>
                            <p className="text-caption font-semibold text-carbon-400">{label(GROUPS, group)}</p>
                            <ul className="mt-2 space-y-0.5">{GUIDES.filter((g) => g.group === group).map((g) => (
                                <li key={g.slug}><Link href={`/docs/${g.slug}`} aria-current={g.slug === guide.slug ? 'page' : undefined} className={cn('block rounded-lg px-3 py-1.5 text-body-sm', g.slug === guide.slug ? 'bg-carbon-100 font-semibold text-carbon-900' : quiet)}>{say(g.title)}</Link></li>
                            ))}</ul>
                        </li>
                    ))}</ul>
                </nav>
                <article className="min-w-0">
                    <Link href="/docs" className={cn('inline-flex min-h-10 items-center gap-1.5 text-body-sm', quiet)}><ArrowLeft size={15} className="rtl:-scale-x-100" />{tr('All guides', 'كل الأدلة')}</Link>
                    <h1 className="mt-3 font-display text-4xl font-bold tracking-[-1px] text-carbon-900">{say(guide.title)}</h1>
                    <p className="mt-3 text-body-lg text-carbon-500">{say(guide.about)}</p>
                    <div className="mt-10 space-y-10">{guide.parts.map((p, i) => (
                        <section key={p.title[0]} id={`part-${i + 1}`} className="scroll-mt-24">
                            <h2 className="font-display text-h3 text-carbon-900">{say(p.title)}</h2>
                            {p.lines.map((l) => <p key={l[0]} className="mt-3 max-w-[68ch] text-body leading-relaxed text-carbon-600">{say(l)}</p>)}
                            {p.code && <pre dir="ltr" tabIndex={0} className="mt-5 overflow-x-auto rounded-xl border border-[#3E3D40] bg-ink p-4 text-left font-mono text-[0.8125rem] leading-relaxed text-cream">{p.code.replace('{base}', `${origin}/api/v1`).replace('{origin}', origin)}</pre>}
                        </section>
                    ))}</div>
                    <div className="mt-14 flex flex-wrap items-center justify-between gap-4 border-t border-carbon-200 pt-6 text-body-sm">
                        <Link href="/docs/api" className={quiet}>{tr('API reference', 'مرجع الواجهة البرمجية')}</Link>
                        {next && <Link href={`/docs/${next.slug}`} className="inline-flex min-h-10 items-center gap-2 font-semibold text-carbon-900">{tr('Next', 'التالي')}: {say(next.title)}<ArrowRight size={16} className="rtl:-scale-x-100" /></Link>}
                    </div>
                </article>
                <nav aria-label={tr('On this page', 'في هذه الصفحة')} className="hidden self-start lg:sticky lg:top-24 lg:block">
                    <p className="text-caption font-semibold text-carbon-400">{tr('On this page', 'في هذه الصفحة')}</p>
                    <ul className="mt-3 space-y-2 border-s border-carbon-200 ps-4">{guide.parts.map((p, i) => <li key={p.title[0]}><a href={`#part-${i + 1}`} className={cn('text-caption', quiet)}>{say(p.title)}</a></li>)}</ul>
                </nav>
            </Container>
        </MarketingLayout>
    );
}
