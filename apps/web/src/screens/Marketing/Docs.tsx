'use client';

import { useState } from 'react';
import { ArrowRight, Code2, Search } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container, Tag } from '@components/Landing/ui';
import { MarketingButton } from '@components/Marketing/primitives';
import { GROUPS, GUIDES } from '@/lib/guides';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { inputClass, useWords } from '@/modules/kit';

/** The guides, found by group or by a word in them. */
export default function Docs() {
    const { t, tr, say, label, num } = useWords();
    const [group, setGroup] = useState('');
    const [typed, setTyped] = useState('');
    const wanted = typed.trim().toLowerCase();
    const shown = GUIDES.filter((g) => (!group || g.group === group) && (!wanted || [g.title, g.about, ...g.parts.flatMap((p) => [p.title, ...p.lines])].some((words) => words.some((w) => w.toLowerCase().includes(wanted)))));
    const title = t('site.nav.docs');
    const about = tr('Short guides to the sections, and the reference of the API.', 'أدلة قصيرة للأقسام ومرجع الواجهة البرمجية.');
    return (
        <MarketingLayout title={title} description={about}>
            <MarketingHero eyebrow={title} title={tr('How do I do that?', 'كيف أفعل ذلك؟')} subtitle={about}>
                <div className="relative mx-auto mt-8 max-w-xl">
                    <Search size={16} aria-hidden className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-carbon-400" />
                    <input type="search" dir="auto" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={tr('Search the guides', 'ابحث في الأدلة')} placeholder={tr('Search the guides', 'ابحث في الأدلة')} className={cn(inputClass, 'h-12 ps-11')} />
                </div>
            </MarketingHero>
            <Container className="pb-20 pt-8">
                <div role="group" aria-label={tr('Kinds of guides', 'أنواع الأدلة')} className="flex flex-wrap justify-center gap-2">
                    {[['', tr('All', 'الكل')] as const, ...GROUPS.map(([key]) => [key, label(GROUPS, key)] as const)].map(([key, name]) => (
                        <button key={key} type="button" aria-pressed={group === key} onClick={() => setGroup(key)} className={cn('min-h-10 rounded-full border px-4 text-body-sm transition-colors', group === key ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 bg-card text-carbon-600 hover:text-carbon-900')}>
                            {name} <span className="tabular-nums opacity-60">{num(key ? GUIDES.filter((g) => g.group === key).length : GUIDES.length)}</span>
                        </button>
                    ))}
                </div>
                {shown.length === 0 && <p role="status" className="mt-10 rounded-2xl border border-dashed border-carbon-200 p-10 text-center text-body-sm text-carbon-500">{tr('No guide has these words.', 'لا يوجد دليل بهذه الكلمات.')}</p>}
                <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{shown.map((g) => (
                    <li key={g.slug} className="min-w-0">
                        <Link href={`/docs/${g.slug}`} className="flex h-full flex-col rounded-2xl border border-carbon-200 bg-card p-6 text-start shadow-card transition-colors hover:border-carbon-400">
                            <span><Tag>{label(GROUPS, g.group)}</Tag></span>
                            <h2 className="mt-4 font-display text-h4 text-carbon-900">{say(g.title)}</h2>
                            <p className="mt-1.5 text-body-sm leading-relaxed text-carbon-500">{say(g.about)}</p>
                        </Link>
                    </li>
                ))}</ul>
                <div className="mt-12 flex flex-col items-start gap-5 rounded-2xl border border-carbon-200 bg-carbon-50 p-7 text-start sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex gap-4">
                        <Code2 aria-hidden className="mt-1 shrink-0 text-carbon-500" />
                        <div><h2 className="font-display text-h4 text-carbon-900">{tr('API reference', 'مرجع الواجهة البرمجية')}</h2><p className="mt-1 text-body-sm text-carbon-500">{tr('Every address and every action, written by the system itself.', 'كل عنوان وكل عملية، يكتبها النظام بنفسه.')}</p></div>
                    </div>
                    <MarketingButton href="/docs/api" variant="outline" trailingIcon={<ArrowRight size={16} className="rtl:-scale-x-100" />}>{tr('Open the reference', 'افتح المرجع')}</MarketingButton>
                </div>
                <p className="mt-8 text-center text-body-sm text-carbon-500">{tr('Did not find it?', 'لم تجد ما تبحث عنه؟')} <Link href="/contact" className="font-medium text-carbon-900 underline underline-offset-4">{t('kha.footer.contact')}</Link></p>
            </Container>
        </MarketingLayout>
    );
}
