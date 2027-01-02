'use client';

/** The campaigns of an ad account, by whether they run. */
import { type Item, Details, Track, usePicked } from '@components/Scene';
import { useTranslation } from '@hooks/useTranslation';

interface Campaign { id: string; name: string; status: string; effective_status: string | null; objective: string | null; daily_budget: number | null; lifetime_budget: number | null; currency?: string | null; created_time: string | null }

export function AdsScene({ campaigns, live, insights, currency }: { campaigns: readonly Campaign[]; live: (id: string) => boolean; insights: Record<string, Record<string, string | number>>; currency?: string | null }) {
    const { lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const coin = (c: Campaign, minor: number) => [(minor / 100).toLocaleString('en-US'), c.currency ?? currency].filter(Boolean).join(' ');
    const where = (c: Campaign) => (live(c.id) ? 'on' : c.status === 'PAUSED' || c.effective_status === 'PAUSED' ? 'off' : 'other');
    const items: (Item & { at: string })[] = campaigns.map((c) => {
        const at = where(c);
        const reason = c.effective_status && !['ACTIVE', 'PAUSED'].includes(c.effective_status) ? c.effective_status : null;
        const numbers = Object.entries(insights[c.id] ?? {}).filter(([k]) => !k.startsWith('date_')).slice(0, 8);
        return {
            id: c.id, at, title: c.name, value: c.daily_budget ? tr(`${coin(c, c.daily_budget)} a day`, `${coin(c, c.daily_budget)} يوميًا`) : c.lifetime_budget ? tr(`${coin(c, c.lifetime_budget)} in all`, `${coin(c, c.lifetime_budget)} إجمالًا`) : undefined,
            status: at === 'on' ? tr('Running', 'تعمل') : at === 'off' ? tr('Paused', 'متوقفة') : c.status.toLowerCase(), tone: reason && at === 'on' ? 'warn' : at === 'on' ? 'good' : 'neutral',
            note: reason ?? undefined, facts: [[tr('Goal', 'الهدف'), c.objective?.replace('OUTCOME_', '').replaceAll('_', ' ').toLowerCase()], [tr('Made on', 'أُنشئت'), c.created_time?.slice(0, 10)], ...numbers.map(([k, v]) => [k.replaceAll('_', ' '), String(v)] as const)],
            open: tr('Go to its buttons', 'إلى أزرارها'), onOpen: () => document.getElementById(`campaign-${c.id}`)?.scrollIntoView({ block: 'center' }),
        };
    });
    const [item, pick] = usePicked(items);
    if (!items.length) return null;
    const stop = (id: string, title: string) => ({ id, title, items: items.filter((i) => i.at === id) });
    return (
        <div className="grid items-start gap-4 min-[1240px]:grid-cols-[minmax(0,1fr)_332px]">
            <div role="region" aria-label={tr('Scene: the campaigns of this account', 'المشهد: حملات هذا الحساب')} className="min-w-0">
                <Track picked={item?.id} onPick={pick} none={tr('None here.', 'لا شيء هنا.')} stops={[stop('on', tr('Running', 'تعمل')), stop('off', tr('Paused', 'متوقفة')), ...(items.some((i) => i.at === 'other') ? [stop('other', tr('Other', 'أخرى'))] : [])]} />
            </div>
            <aside data-testid="scene-panel" aria-live="polite" className="flex min-w-0 flex-col gap-3 rounded-3xl border border-carbon-200 bg-glass p-4">
                <Details item={item} eyebrow={tr('Campaign', 'الحملة')}>{item && !insights[item.id] && <p className="text-xs text-carbon-500">{tr('Press Insights in the list to read what it brought.', 'اضغط الإحصاءات في القائمة لقراءة نتائجها.')}</p>}</Details>
            </aside>
        </div>
    );
}
