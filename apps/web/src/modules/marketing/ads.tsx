'use client';

import { Select } from '@components/Controls';
import { Archive, ChevronLeft, ChevronRight, CircleDollarSign, Eye, Layers, Megaphone, Pencil, Play, Plus, Power, RefreshCw, Trash2, Trophy } from 'lucide-react';
import { ReactNode, useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Badge, Empty, inputClass, Loading, Option, Row, Tone, useApi, useDialogs, useRun, useWords } from '../kit';
import { localize } from '../messages';
import { marketing } from './compose';
import { Thumb } from './content';
import Wizard, { ACCOUNT_STATUS, AD_PLATFORMS, CTA, OBJECTIVES, PRIORITY, useCountryName } from './wizard';

const STATES: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['active', ['Running', 'تعمل']], ['paused', ['Paused', 'متوقفة']], ['completed', ['Finished', 'انتهت']], ['archived', ['Archived', 'مؤرشفة']]];
const STATE_TONE: Record<string, Tone> = { draft: 'neutral', active: 'good', paused: 'warn', completed: 'info', archived: 'neutral' };
const RESULTS: readonly Option[] = [['leading', ['Leading', 'متصدر']], ['promising', ['Promising', 'واعد']], ['bubble', ['Clicks without sales', 'نقرات بلا مبيعات']], ['low', ['Weak', 'ضعيف']]];
const RESULT_TONE: Record<string, Tone> = { leading: 'good', promising: 'info', bubble: 'warn', low: 'bad' };
const ANGLES: readonly Option[] = [['pain_point', ['A problem it solves', 'مشكلة يحلها']], ['social_proof', ['What others say', 'آراء الآخرين']], ['feature_highlight', ['A feature', 'ميزة']], ['urgency', ['Urgency', 'الاستعجال']]];

type Level = 'campaigns' | 'sets' | 'ads';
type Numbers = { spend: number; reach: number | null; impressions: number; clicks: number };
type Line = { id: string; name: string; note?: ReactNode; image?: string | null; state: string; error?: string | null; on: boolean; locked: boolean; flip?: () => void; open: () => void; budget: string; numbers: Numbers | null; currency: string | null; tools: ReactNode; badge?: ReactNode };

const adsOf = (c: Row): Row[] => c.ad_sets.flatMap((s: Row) => s.ads);
/** Clicks, views and money of ads can be added up. People cannot: somebody who saw two ads is still one person. */
const added = (ads: Row[]): Numbers | null => {
    const read = ads.map((a) => a.metrics).filter(Boolean) as Row[];
    if (!read.length) return null;
    const sum = (k: string) => read.reduce((s, m) => s + (Number(m[k]) || 0), 0);
    return { spend: sum('spend'), impressions: sum('impressions'), clicks: sum('clicks'), reach: read.length === 1 ? Number(read[0].reach) || 0 : null };
};

function Tool({ label, onClick, children, busy }: { label: string; onClick: () => void; children: ReactNode; busy?: boolean }) {
    return <Button type="button" variant="ghost" size="sm" className="px-2" aria-label={label} title={label} loading={busy} onClick={onClick}>{children}</Button>;
}

function Lines({ rows, title }: { rows: Line[]; title: string }) {
    const { tr, num, money, label } = useWords();
    const cash = (n: number | null, currency: string | null) => (n === null ? '—' : currency ? money(n, currency) : num(n, 2));
    const figures = (l: Line): [string, string][] => {
        const m = l.numbers;
        const pair = (part: number, whole: number, by = 1): number | null => (whole > 0 ? (part / whole) * by : null);
        const ctr = m && pair(m.clicks, m.impressions, 100);
        return [
            [tr('Budget a day', 'الميزانية اليومية'), l.budget], [tr('Spent', 'المصروف'), cash(m?.spend ?? null, l.currency)], [tr('Reach', 'الوصول'), m?.reach == null ? '—' : num(m.reach)], [tr('Views', 'مرات الظهور'), m ? num(m.impressions) : '—'],
            [tr('Clicks', 'النقرات'), m ? num(m.clicks) : '—'], [tr('Click rate', 'نسبة النقر'), ctr == null ? '—' : `${num(ctr, 2)}%`], [tr('Cost per click', 'تكلفة النقرة'), cash(m && pair(m.spend, m.clicks), l.currency)], [tr('Cost per 1,000 views', 'تكلفة ألف ظهور'), cash(m && pair(m.spend, m.impressions, 1000), l.currency)],
        ];
    };
    const flip = (l: Line) => l.flip ? (
        <button type="button" role="switch" aria-checked={l.on} aria-label={tr(`Run ${l.name}`, `تشغيل ${l.name}`)} disabled={l.locked} onClick={l.flip} className={cn('relative h-6 w-10 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50', l.on ? 'bg-success' : 'bg-carbon-300')}>
            <span className={cn('absolute top-1 size-4 rounded-full bg-carbon-0 transition-[inset-inline-start]', l.on ? 'start-5' : 'start-1')} />
        </button>
    ) : null;
    const name = (l: Line) => (
        <div className="flex min-w-0 items-start gap-3">
            {l.image !== undefined && <Thumb image={l.image ? [{ url: l.image }] : null} className="size-10" />}
            <div className="min-w-0">
                <button type="button" onClick={l.open} className="block max-w-full text-start text-body-sm font-semibold text-carbon-900 hover:underline"><bdi className="line-clamp-2 [overflow-wrap:anywhere]">{l.name}</bdi></button>
                {l.note && <p className="text-xs text-carbon-500">{l.note}</p>}
                {l.error && <p dir="auto" className="text-xs text-error [overflow-wrap:anywhere]">{l.error}</p>}
            </div>
        </div>
    );
    const state = (l: Line) => <span className="flex flex-wrap gap-1"><Badge tone={STATE_TONE[l.state]}>{label(STATES, l.state)}</Badge>{l.badge}</span>;
    const head = figures({ numbers: null, budget: '', currency: null } as Line).map(([name]) => name);
    return (
        <>
            <ul aria-label={title} className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card lg:hidden">
                {rows.map((l) => (
                    <li key={l.id} className="space-y-3 p-4">
                        <div className="flex items-start justify-between gap-3">{name(l)}{flip(l)}</div>
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">{figures(l).filter(([, v]) => v !== '—').map(([what, value]) => <div key={what}><dt className="text-carbon-500">{what}</dt><dd className="font-semibold tabular-nums text-carbon-900">{value}</dd></div>)}</dl>
                        <div className="flex items-center justify-between gap-2">{state(l)}<div className="flex">{l.tools}</div></div>
                    </li>
                ))}
            </ul>
            <div tabIndex={0} role="region" aria-label={title} className="hidden overflow-x-auto rounded-2xl border border-carbon-200 bg-card lg:block">
                <table className="w-full text-body-sm">
                    <thead><tr className="border-b border-carbon-200 text-xs text-carbon-500">
                        <th scope="col" className="p-3 text-start font-medium">{tr('On', 'تشغيل')}</th><th scope="col" className="min-w-56 p-3 text-start font-medium">{tr('Name', 'الاسم')}</th><th scope="col" className="p-3 text-start font-medium">{tr('Status', 'الحالة')}</th>
                        {head.map((h) => <th key={h} scope="col" className="p-3 text-end font-medium">{h}</th>)}
                        <th scope="col" className="p-3"><span className="sr-only">{tr('Actions', 'إجراءات')}</span></th>
                    </tr></thead>
                    <tbody className="divide-y divide-carbon-100">
                        {rows.map((l) => <tr key={l.id}><td className="p-3 align-top">{flip(l)}</td><td className="p-3 align-top">{name(l)}</td><td className="p-3 align-top">{state(l)}</td>{figures(l).map(([what, value]) => <td key={what} className="whitespace-nowrap p-3 text-end align-top tabular-nums">{value}</td>)}<td className="p-3 align-top"><div className="flex justify-end">{l.tools}</div></td></tr>)}
                    </tbody>
                </table>
            </div>
        </>
    );
}

function Facts({ list }: { list: [string, ReactNode][] }) {
    return <dl className="grid gap-4 sm:grid-cols-2">{list.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([name, value]) => <div key={name} className="min-w-0"><dt className="text-xs text-carbon-500">{name}</dt><dd dir="auto" className="whitespace-pre-line text-body-sm font-medium text-carbon-900 [overflow-wrap:anywhere]">{value}</dd></div>)}</dl>;
}

function CampaignFacts({ c }: { c: Row }) {
    const { tr, label, day, num, moment } = useWords();
    const country = useCountryName();
    const t = c.targeting as Row | null;
    const p = c.winning_patterns as Row | null;
    return (
        <Facts list={[
            [tr('Goal', 'الهدف'), label(OBJECTIVES, c.objective)], [tr('Priority', 'الأولوية'), label(PRIORITY, c.priority)], [tr('Dates', 'المواعيد'), c.starts_on || c.ends_on ? `${c.starts_on ? day(c.starts_on) : '…'} – ${c.ends_on ? day(c.ends_on) : tr('no end', 'بلا نهاية')}` : null],
            [tr('Countries', 'الدول'), t?.countries?.map(country).join(tr(', ', '، '))], [tr('Age', 'العمر'), t?.age_min || t?.age_max ? `${t.age_min ?? 18}–${t.age_max ?? '65+'}` : null], [tr('Gender', 'النوع'), t?.genders === 'men' ? tr('Men', 'الرجال') : t?.genders === 'women' ? tr('Women', 'النساء') : null],
            [tr('About the audience', 'عن الجمهور'), c.audience], [tr('Web address', 'عنوان الصفحة'), c.landing_url], [tr('Tags', 'الوسوم'), c.tags?.join(tr(', ', '، '))], [tr('About the campaign', 'عن الحملة'), c.description],
            [tr('Automatic care', 'العناية التلقائية'), c.auto_optimize ? tr('On', 'تعمل') : tr('Off', 'متوقفة')],
            [tr('Last automatic check', 'آخر مراجعة تلقائية'), c.last_care && `${moment(c.last_care.at)} — ${c.last_care.ads_paused ? tr(`${num(c.last_care.ads_paused)} ads paused`, `أُوقف ${num(c.last_care.ads_paused)} إعلان`) : tr('nothing to change', 'لا شيء يحتاج تغييرًا')}`],
            [tr('What worked best', 'ما نجح أكثر'), p && [p.angle && label(ANGLES, p.angle), p.cta && label(CTA, p.cta), p.best_headline].filter(Boolean).join('\n')], [tr('Numbers from', 'الأرقام بتاريخ'), c.metrics_at && moment(c.metrics_at)],
        ]} />
    );
}

function AdFacts({ a, c }: { a: Row; c: Row }) {
    const { tr, label, num, money } = useWords();
    const m = a.metrics as Row | null;
    const cash = (n: number) => (c.currency ? money(n, c.currency) : num(n, 2));
    return (
        <div className="space-y-5">
            <p className="flex flex-wrap gap-1.5"><Badge>{label(AD_PLATFORMS, c.platform)}</Badge><Badge tone={STATE_TONE[a.status]}>{label(STATES, a.status)}</Badge>{a.angle && <Badge>{label(ANGLES, a.angle)}</Badge>}{a.classification && <Badge tone={RESULT_TONE[a.classification]}>{`${label(RESULTS, a.classification)} · ${num(a.score, 2)}`}</Badge>}</p>
            {a.image_url && <img src={a.image_url} alt={tr('Picture of the ad', 'صورة الإعلان')} className="max-h-80 w-full rounded-xl border border-carbon-200 object-contain" />}
            <Facts list={[
                [tr('Text', 'النص'), a.primary_text], [tr('Line under the headline', 'السطر أسفل العنوان'), a.description], [tr('Button', 'الزر'), a.cta && label(CTA, a.cta)], [tr('Web address', 'عنوان الصفحة'), a.link_url], [tr('Campaign', 'الحملة'), c.name],
                [tr('Reach', 'الوصول'), m && num(m.reach)], [tr('Views', 'مرات الظهور'), m && num(m.impressions)], [tr('Click rate', 'نسبة النقر'), m && `${num(m.ctr, 2)}%`], [tr('Spent', 'المصروف'), m && cash(m.spend)], [tr('Cost per click', 'تكلفة النقرة'), m && m.clicks > 0 ? cash(m.spend / m.clicks) : null], [tr('Problem', 'المشكلة'), a.error],
            ]} />
        </div>
    );
}

/** Our campaigns and the ones that were made on Meta, down to one ad. */
export default function Ads() {
    const { tr, num, money, label, lang, isRtl } = useWords();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const { data, error, reload } = useApi<Row>('/api/marketing/ads');
    const [making, setMaking] = useState(false);
    const [account, setAccount] = useState('');
    const [old, setOld] = useState(false);
    const [at, setAt] = useState<{ level: Level; campaign?: string; set?: string }>({ level: 'campaigns' });
    const campaigns = (data?.campaigns ?? []) as Row[];
    // What was open may have been taken away meanwhile.
    useEffect(() => { if (data && at.campaign && !campaigns.some((c) => c.id === at.campaign)) setAt({ level: 'campaigns' }); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
    if (!data) return <Loading error={error} reload={reload} />;
    if (making) return <Wizard info={data} onClose={() => setMaking(false)} onMade={() => { setMaking(false); setAt({ level: 'campaigns' }); setAccount(''); reload(); }} />;

    const cash = (n: number | null, currency: string | null) => (n === null ? '—' : currency ? money(n, currency) : num(n, 2));
    const mine = campaigns.filter((c) => !account || !c.ad_account_id || c.ad_account_id === account);
    const archived = mine.filter((c) => c.status === 'archived').length;
    const shown = mine.filter((c) => old || c.status !== 'archived');
    const one = shown.find((c) => c.id === at.campaign);
    const set = one?.ad_sets.find((s: Row) => s.id === at.set) as Row | undefined;
    const ads = shown.flatMap((c) => adsOf(c).map((a) => ({ a, c })));
    const reached = ads.map(({ a }) => Number(a.metrics?.reach) || 0).filter((n) => n > 0);
    const act = (key: string, action: string, input: object, done?: string) => run(key, () => marketing(action, input), done).then((r) => { reload(); return r; });

    const launch = (c: Row) => {
        let said: Row = {};
        dialogs.confirm(
            c.status === 'draft' ? tr('Launch the campaign', 'إطلاق الحملة') : tr('Run the campaign again', 'إعادة تشغيل الحملة'),
            tr(`“${c.name}” will be shown and will spend real money, up to ${cash(c.budget_daily, c.currency)} a day.`, `ستظهر «${c.name}» للناس وستصرف مالًا حقيقيًا، حتى ${cash(c.budget_daily, c.currency)} يوميًا.`),
            tr('Start', 'تشغيل'), async () => { try { said = await marketing('publish_campaign', { campaign_id: c.id }); } finally { reload(); } },
            () => (said.launched ? notice(tr('The campaign is running.', 'الحملة تعمل الآن.')) : notice(localize(said.message ?? '', lang), false)),
        );
    };
    const editSet = (c: Row) => dialogs.form(tr('Budget and dates', 'الميزانية والمواعيد'), {
        fields: [
            { name: 'budget_daily', label: c.currency ? [`Daily budget (${c.currency})`, `الميزانية اليومية (${c.currency})`] : ['Daily budget', 'الميزانية اليومية'], type: 'number', required: true, step: 'any' },
            { name: 'start_date', label: ['First day', 'أول يوم'], type: 'date', half: true }, { name: 'end_date', label: ['Last day', 'آخر يوم'], type: 'date', half: true, hint: ['Leave empty to run without an end.', 'اتركه فارغًا لتعمل بلا نهاية.'] },
        ],
        initial: { budget_daily: c.budget_daily, start_date: c.starts_on, end_date: c.ends_on }, keepEmpty: true,
        // Only what was changed is sent: Meta refuses a first day that has passed.
        save: (v) => marketing('update_ad_set', { campaign_id: c.id, budget_daily: v.budget_daily, ...((v.start_date ?? '') !== (c.starts_on ?? '').slice(0, 10) ? { start_date: v.start_date } : {}), ...((v.end_date ?? '') !== (c.ends_on ?? '').slice(0, 10) ? { end_date: v.end_date } : {}) }),
        onDone: () => { notice(tr('Saved', 'تم الحفظ')); reload(); },
    });
    const editAd = (a: Row) => dialogs.form(tr('Edit the ad', 'تعديل الإعلان'), {
        fields: [
            { name: 'headline', label: ['Headline', 'العنوان'], required: true, hint: ['Up to 40 characters', 'حتى 40 حرفًا'] }, { name: 'primary_text', label: ['Text', 'النص'], type: 'textarea', rows: 3, hint: ['Up to 125 characters', 'حتى 125 حرفًا'] },
            { name: 'description', label: ['Line under the headline', 'السطر أسفل العنوان'], hint: ['Up to 30 characters', 'حتى 30 حرفًا'] }, { name: 'link_url', label: ['Web address', 'عنوان الصفحة'], type: 'url', hint: ['Empty means the address of the campaign.', 'اتركه فارغًا لاستخدام عنوان الحملة.'] },
            { name: 'cta', label: ['Button', 'الزر'], type: 'select', options: CTA },
        ],
        initial: { ...a, cta: a.cta ?? 'LEARN_MORE' }, keepEmpty: true, save: (v) => marketing('update_ad', { ad_id: a.id, ...v }), onDone: () => { notice(tr('Saved', 'تم الحفظ')); reload(); },
        children: <p className="text-xs text-carbon-500">{tr('An ad that is on Meta is reviewed again after a change.', 'الإعلان الموجود على Meta يُراجع من جديد بعد التعديل.')}</p>,
    });
    const shelve = (c: Row) => dialogs.confirm(tr('Archive the campaign', 'أرشفة الحملة'), tr(`“${c.name}” stops on Meta for good. Its numbers stay here.`, `تتوقف «${c.name}» على Meta نهائيًا. تبقى أرقامها هنا.`), tr('Archive', 'أرشفة'), () => marketing('delete_campaign', { campaign_id: c.id }), reload);

    const campaignLine = (c: Row): Line => ({
        id: c.id, name: c.name, state: c.status, error: c.error && localize(c.error, lang), on: c.status === 'active', locked: busy !== null, currency: c.currency, numbers: c.metrics, budget: c.budget_daily === null && c.budget_total ? `${cash(c.budget_total, c.currency)} (${tr('total', 'إجمالي')})` : cash(c.budget_daily, c.currency),
        note: [label(AD_PLATFORMS, c.platform), label(OBJECTIVES, c.objective), data.accounts.find((x: Row) => x.id === c.ad_account_id)?.name ?? c.ad_account_id, c.source === 'boost' && tr('Boosted post', 'منشور مروَّج')].filter(Boolean).join(' · '),
        flip: c.status === 'archived' || c.platform === 'linkedin' ? undefined : () => (c.status === 'active' ? void act(c.id, 'pause_campaign', { campaign_id: c.id }, tr('The campaign is paused.', 'توقفت الحملة.')) : launch(c)), open: () => setAt({ level: 'sets', campaign: c.id }),
        tools: <>
            {c.status === 'draft' && c.platform !== 'linkedin' && <Tool label={tr('Launch', 'إطلاق')} onClick={() => launch(c)}><Play size={15} /></Tool>}
            <Tool label={tr('Details', 'التفاصيل')} onClick={() => dialogs.open(c.name, <CampaignFacts c={c} />, true)}><Eye size={15} /></Tool>
            {c.status !== 'archived' && <Tool label={tr('Archive', 'أرشفة')} onClick={() => shelve(c)}><Archive size={15} /></Tool>}
            <Tool label={tr('Delete', 'حذف')} onClick={() => dialogs.remove(() => marketing('delete_campaign', { campaign_id: c.id, force: true }), c.name, reload)}><Trash2 size={15} /></Tool>
        </>,
    });
    const setLine = (c: Row, s: Row): Line => ({
        id: s.id, name: s.name, note: c.name, state: c.status, on: false, locked: false, currency: c.currency, budget: cash(s.budget_daily, c.currency), numbers: c.ad_sets.length === 1 && c.metrics ? c.metrics : added(s.ads), open: () => setAt({ level: 'ads', campaign: c.id, set: s.id }),
        tools: c.status !== 'archived' && c.ad_sets[0].id === s.id ? <Tool label={tr('Budget and dates', 'الميزانية والمواعيد')} onClick={() => editSet(c)}><Pencil size={15} /></Tool> : null,
    });
    const adLine = (c: Row, a: Row): Line => ({
        id: a.id, name: a.headline, note: c.name, image: a.image_url, state: a.status, error: a.error && localize(a.error, lang), on: a.status === 'active', locked: busy !== null || a.status === 'draft', currency: c.currency, budget: '—', numbers: a.metrics,
        badge: a.classification && <Badge tone={RESULT_TONE[a.classification]}>{label(RESULTS, a.classification)}</Badge>,
        flip: c.status === 'archived' || a.status === 'draft' ? undefined : () => void act(a.id, a.status === 'active' ? 'pause_ad' : 'activate_ad', { ad_id: a.id }, a.status === 'active' ? tr('The ad is paused.', 'توقف الإعلان.') : tr('The ad is on.', 'الإعلان مفعّل.')),
        open: () => dialogs.open(a.headline, <AdFacts a={a} c={c} />, true),
        tools: c.status === 'archived' ? null : <>
            {!a.boosted && <Tool label={tr('Edit the ad', 'تعديل الإعلان')} onClick={() => editAd(a)}><Pencil size={15} /></Tool>}
            <Tool label={tr('Delete the ad', 'حذف الإعلان')} onClick={() => dialogs.remove(() => marketing('delete_ad', { ad_id: a.id }), a.headline, reload)}><Trash2 size={15} /></Tool>
        </>,
    });
    const inside = one ? [one] : shown;
    const lines = at.level === 'campaigns' ? shown.map(campaignLine) : at.level === 'sets' ? inside.flatMap((c) => c.ad_sets.map((s: Row) => setLine(c, s))) : inside.flatMap((c) => (set ? set.ads : adsOf(c)).map((a: Row) => adLine(c, a)));
    const LEVELS: [Level, string][] = [['campaigns', tr('Campaigns', 'الحملات')], ['sets', tr('Ad sets', 'المجموعات الإعلانية')], ['ads', tr('Ads', 'الإعلانات')]];
    const Next = isRtl ? ChevronLeft : ChevronRight;
    const current = data.accounts.find((a: Row) => a.id === (account || data.selected)) as Row | undefined;
    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
                {data.accounts.length > 0 && (
                    <Select aria-label={tr('Ad account', 'الحساب الإعلاني')} value={account} onChange={(e) => { const id = e.target.value; setAccount(id); setAt({ level: 'campaigns' }); if (id && id !== data.selected) void act('account', 'set_ad_account', { ad_account_id: id }); }} className={cn(inputClass, 'h-10 w-auto max-w-full sm:max-w-72')}>
                        <option value="">{tr('All ad accounts', 'كل الحسابات الإعلانية')}</option>
                        {data.accounts.map((a: Row) => <option key={a.id} value={a.id}>{`${a.name} — ${ACCOUNT_STATUS(tr, a.status)}`}</option>)}
                    </Select>
                )}
                {data.connected && <>
                    <Button variant="secondary" loading={busy === 'sync'} onClick={() => void act('sync', 'sync_meta', {}).then((r) => r && notice(tr(`${num(r.campaigns)} campaigns and ${num(r.ads)} ads read from Meta`, `قُرئت ${num(r.campaigns)} حملة و${num(r.ads)} إعلان من Meta`)))}><RefreshCw size={16} />{tr('Bring from Meta', 'جلب من Meta')}</Button>
                    <Button variant="secondary" loading={busy === 'numbers'} onClick={() => void act('numbers', 'sync_ad_insights', {}, tr('The numbers are up to date', 'الأرقام محدّثة'))}>{tr('Update the numbers', 'تحديث الأرقام')}</Button>
                </>}
                {(archived > 0 || old) && <Button variant="ghost" aria-pressed={old} onClick={() => setOld(!old)}>{old ? tr('Hide archived', 'إخفاء المؤرشفة') : tr(`Show archived (${num(archived)})`, `إظهار المؤرشفة (${num(archived)})`)}</Button>}
                <Button className="ms-auto" onClick={() => setMaking(true)}><Plus size={16} />{tr('New ad campaign', 'حملة إعلانية جديدة')}</Button>
            </div>
            {!data.connected && <p role="note" className="rounded-xl border border-carbon-200 bg-card p-4 text-body-sm text-carbon-700">{tr('No Meta ad account is connected. Campaigns can be prepared here and launched after you connect one.', 'لا يوجد حساب إعلاني على Meta مربوط. يمكن تجهيز الحملات هنا وإطلاقها بعد الربط.')} <Link href="/integrations" className="font-semibold text-carbon-900 underline">{tr('Connect', 'ربط')}</Link></p>}
            {current && !current.active && <p role="alert" className="rounded-xl bg-warning-bg p-4 text-body-sm text-carbon-900">{tr(`The account “${current.name}” cannot show ads now: ${ACCOUNT_STATUS(tr, current.status)}.`, `الحساب «${current.name}» لا يمكنه عرض الإعلانات الآن: ${ACCOUNT_STATUS(tr, current.status)}.`)}</p>}
            {campaigns.length > mine.length && <p className="flex flex-wrap items-center gap-2 text-body-sm text-carbon-600">{tr(`${num(campaigns.length - mine.length)} campaigns belong to other accounts.`, `${num(campaigns.length - mine.length)} حملة تخص حسابات أخرى.`)}<Button variant="ghost" size="sm" onClick={() => setAccount('')}>{tr('Show all', 'عرض الكل')}</Button></p>}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard label={tr('All ads', 'كل الإعلانات')} value={num(ads.length)} icon={Layers} accent="neutral" />
                <KpiCard label={tr('Ads running', 'إعلانات تعمل')} value={num(ads.filter(({ a, c }) => a.status === 'active' && c.status === 'active').length)} icon={Power} accent="neutral" />
                <KpiCard label={tr('Average reach of an ad', 'متوسط وصول الإعلان')} value={reached.length ? num(Math.round(reached.reduce((s, n) => s + n, 0) / reached.length)) : '—'} icon={Megaphone} accent="neutral" />
                <KpiCard label={tr('Leading ads', 'الإعلانات المتصدرة')} value={num(ads.filter(({ a }) => a.classification === 'leading').length)} icon={Trophy} accent="neutral" />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div role="group" aria-label={tr('Level', 'المستوى')} className="flex rounded-lg border border-carbon-200 bg-card p-1">
                    {LEVELS.map(([level, name]) => <button key={level} type="button" aria-pressed={at.level === level} onClick={() => setAt({ level, campaign: level === 'campaigns' ? undefined : at.campaign, set: level === 'ads' ? at.set : undefined })} className={cn('min-h-8 rounded-md px-3 py-1 text-xs font-semibold', at.level === level ? 'bg-carbon-900 text-carbon-0' : 'text-carbon-600 hover:bg-carbon-100')}>{name}</button>)}
                </div>
                {one && at.level !== 'campaigns' && (
                    <nav aria-label={tr('You are here', 'مكانك')} className="flex min-w-0 flex-wrap items-center gap-1 text-body-sm text-carbon-600">
                        <button type="button" onClick={() => setAt({ level: 'campaigns' })} className="hover:underline">{tr('All campaigns', 'كل الحملات')}</button><Next size={14} aria-hidden />
                        <button type="button" onClick={() => setAt({ level: 'sets', campaign: one.id })} className="max-w-48 truncate hover:underline"><bdi>{one.name}</bdi></button>
                        {set && <><Next size={14} aria-hidden /><span className="max-w-48 truncate"><bdi>{set.name}</bdi></span></>}
                    </nav>
                )}
            </div>
            {lines.length ? <Lines rows={lines} title={LEVELS.find(([l]) => l === at.level)![1]} /> : (
                <Empty icon={<CircleDollarSign size={24} />} text={at.level !== 'campaigns' && shown.length ? tr('Nothing here yet.', 'لا شيء هنا بعد.') : archived && !old ? tr('Every campaign is archived.', 'كل الحملات مؤرشفة.') : tr('No ad campaigns yet. The first one takes a few minutes, and spends nothing until you launch it.', 'لا توجد حملات إعلانية بعد. تجهيز الأولى يستغرق دقائق، ولا يُصرف شيء حتى تطلقها.')} action={at.level === 'campaigns' && !shown.length && !archived ? <Button onClick={() => setMaking(true)}><Plus size={16} />{tr('New ad campaign', 'حملة إعلانية جديدة')}</Button> : undefined} />
            )}
        </div>
    );
}
