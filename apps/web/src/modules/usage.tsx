'use client';

import axios from 'axios';
import { Coins, Cpu, Download, Image as ImageIcon, Sparkles } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import Tabs from '@components/UI/Tabs';
import { Dial, Wave } from '@components/Scene';
import { METERS, SECTIONS } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { Badge, Bars, Columns, Empty, Form, Loading, Option, Row, saveCsv, Section, useApi, useRun, useWords } from './kit';

export const FEATURES: readonly Option[] = [
    ['content', ['Posts and strategy', 'المحتوى والاستراتيجية']], ['ads', ['Ads', 'الإعلانات']], ['marketing', ['Emails and reports', 'الرسائل والتقارير']], ['inbox', ['Inbox', 'صندوق الوارد']], ['sales', ['Sales CRM', 'المبيعات']], ['hr', ['HR', 'الموارد البشرية']], ['legal', ['Legal Advisor', 'المستشار القانوني']],
    ['support', ['Customer Support', 'دعم العملاء']], ['calls', ['AI Call Center', 'مركز الاتصال']], ['website', ['Website', 'الموقع']], ['google', ['Google Scoring', 'تقييم جوجل']], ['reputation', ['Reputation', 'السمعة']],
    ['automations', ['Automations', 'الأتمتة']], ['agent', ['AI Agent', 'الوكيل الذكي']], ['other', ['Other', 'أخرى']],
];

function Body() {
    const { tr, num, label, day, lang } = useWords();
    const [days, setDays] = useState<'7' | '30' | '90'>('30');
    const { data, error, reload } = useApi<Row>(`/api/usage?days=${days}`);
    const { busy, run, notice } = useRun();
    if (!data) return <Loading error={error} reload={reload} />;
    const usd = (n: number) => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: n < 1 ? 4 : 2 }).format(n).replace('US$', lang === 'ar' ? '\u200eUS$$\u200e' : 'US$$');
    const calls = (n: number) => tr(`${num(n)} requests`, `${num(n)} طلب`);
    const w = data.workspace;
    const parts = [data.monthly_limit ? data.month_calls / data.monthly_limit : 0, data.monthly_budget ? data.month_cost / data.monthly_budget : 0];
    const share = Math.max(...parts);
    const save = () => void run('csv', async () => {
        const { rows } = (await axios.get<Row>(`/api/usage/rows?days=${days}`)).data;
        const head = ['day', 'person', 'section', 'model', 'requests', 'input_tokens', 'output_tokens', 'images', 'cost_usd'];
        saveCsv(`ai-usage-${days}-days`, [head, ...rows.map((r: Row) => head.map((h) => r[h]))]);
    });
    return (
        <div className="space-y-5">
            {share >= 0.8 && <p role="alert" className="rounded-xl bg-error-bg px-4 py-3 text-body-sm text-error">{share >= 1 ? tr('This month’s limit is used up, so the AI has stopped. Raise the limit below to go on.', 'انتهى حد هذا الشهر فتوقف الذكاء الاصطناعي. ارفع الحد بالأسفل للمتابعة.') : tr(`${num(share * 100)}% of this month’s limit is used.`, `استُخدم ${num(share * 100)}% من حد هذا الشهر.`)}</p>}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <Tabs className="mb-0 min-w-56 flex-1" ariaLabel={tr('Period', 'الفترة')} active={days} onChange={setDays} tabs={(['7', '30', '90'] as const).map((d) => ({ key: d, label: tr(`${d} days`, `${d} يومًا`) }))} />
                <Button size="sm" variant="secondary" loading={busy === 'csv'} onClick={save}><Download size={14} />{tr('Save as CSV', 'حفظ CSV')}</Button>
            </div>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <KpiCard accent="neutral" icon={Sparkles} label={tr('AI requests', 'طلبات الذكاء الاصطناعي')} value={num(data.calls)} />
                <KpiCard accent="neutral" icon={Cpu} label={tr('Tokens', 'التوكنز')} value={new Intl.NumberFormat('en', { notation: 'compact' }).format(data.tokens)} />
                <KpiCard accent="neutral" icon={ImageIcon} label={tr('Images', 'الصور')} value={num(data.images)} />
                <KpiCard accent="neutral" icon={Coins} label={tr('Estimated cost', 'التكلفة التقديرية')} value={<span dir="ltr" className="block text-lg sm:text-2xl rtl:text-end">{usd(data.cost)}</span>} hint={data.unpriced ? tr(`${data.unpriced} requests without a known price`, `${data.unpriced} طلب بلا سعر معروف`) : undefined} />
            </div>
            <div className={cn('grid grid-cols-1 items-stretch gap-5', share > 0 && 'lg:grid-cols-[minmax(0,1fr)_280px]')}>
            <Panel title={tr('Requests by day', 'الطلبات يوميًا')}>{days !== '90' ? <Wave label={tr('Requests by day', 'الطلبات يوميًا')} bars={data.daily.map((d: Row, i: number, all: Row[]) => ({ id: d.day, label: day(d.day).split(' ').slice(0, 2).join(' '), value: d.calls, text: calls(d.calls), now: i === all.length - 1 }))} /> : <Columns title={tr('Requests by day', 'الطلبات يوميًا')} series={[tr('Requests', 'الطلبات')]} rows={data.daily.map((d: Row) => ({ name: day(d.day), values: [d.calls] }))} format={(n) => num(n)} />}</Panel>
            {share > 0 && <div className="grid place-items-center rounded-2xl border border-carbon-200 bg-card p-4"><Dial value={share * 100} text={`${num(share * 100)}%`} label={tr('of the limit of this month', 'من حد هذا الشهر')} tone={share >= 1 ? 'bad' : share >= 0.8 ? 'warn' : undefined} /></div>}
            </div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                <Panel title={tr('By section', 'حسب القسم')}><Bars rows={data.by_feature.map((f: Row) => ({ name: label(FEATURES, f.name), value: f.calls, text: `${calls(f.calls)} · ${usd(f.cost)}` }))} empty={tr('No AI was used in this period.', 'لم يُستخدم الذكاء الاصطناعي في هذه الفترة.')} /></Panel>
                <Panel title={tr('By person', 'حسب الشخص')}><Bars rows={data.by_person.map((f: Row) => ({ name: f.name === '-' ? tr('Automatic', 'تلقائي') : f.name, value: f.calls, text: `${calls(f.calls)} · ${usd(f.cost)}` }))} empty="—" /></Panel>
                <Panel title={tr('By model', 'حسب النموذج')}><Bars rows={data.by_model.map((f: Row) => ({ name: f.name, value: f.calls, text: calls(f.calls) }))} empty="—" /></Panel>
            </div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('Monthly limit', 'الحد الشهري')} sub={data.monthly_limit === null ? tr(`${calls(data.month_calls)} this month, no limit.`, `${calls(data.month_calls)} هذا الشهر، بلا حد.`) : tr(`${num(data.month_calls)} of ${num(data.monthly_limit)} this month.`, `${num(data.month_calls)} من ${num(data.monthly_limit)} هذا الشهر.`)}>
                    <dl className="mb-5 space-y-2.5 text-body-sm">
                        {([[tr('Spent this month', 'أُنفق هذا الشهر'), usd(data.month_cost)], [tr('At this pace, by the end of the month', 'بهذا المعدل حتى نهاية الشهر'), `${calls(data.forecast.calls)} · ${usd(data.forecast.cost)}`]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-carbon-500">{k}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}
                    </dl>
                    <Form keepEmpty initial={{ ai_monthly_limit: data.monthly_limit, ai_monthly_budget: data.monthly_budget, ai_person_limit: data.person_limit }} fields={[{ name: 'ai_monthly_limit', label: ['Stop AI after this many requests a month', 'أوقف الذكاء الاصطناعي بعد هذا العدد من الطلبات شهريًا'], type: 'number', step: '1', hint: ['Empty means no limit.', 'اتركه فارغًا لعدم وضع حد.'] }, { name: 'ai_monthly_budget', label: ['Stop AI after spending this many dollars a month', 'أوقف الذكاء الاصطناعي بعد إنفاق هذا المبلغ بالدولار شهريًا'], type: 'number', hint: ['Counted from the estimated cost. The admins are told at 80% and at 100%.', 'يُحسب من التكلفة التقديرية. يُنبَّه المديرون عند 80% و100%.'] }, { name: 'ai_person_limit', label: ['Most requests for one person a month', 'أقصى عدد طلبات للشخص الواحد شهريًا'], type: 'number', step: '1' }]} save={(body) => axios.put('/api/business-settings', body)} onDone={() => { notice(tr('Saved.', 'تم الحفظ.')); reload(); }} />
                </Panel>
                <Panel title={tr('Workspace this month', 'مساحة العمل هذا الشهر')}>
                    <dl className="space-y-2.5 text-body-sm">
                        {([[tr('Posts published', 'منشورات نُشرت'), num(w.posts)], [tr('Messages sent', 'رسائل أُرسلت'), num(w.messages)], [tr('Files stored', 'ملفات محفوظة'), `${num(w.files)} · ${num(w.storage / 1_048_576, 1)} MB`], [tr('Team members', 'أعضاء الفريق'), num(w.members)], [tr('Connected channels', 'قنوات مربوطة'), num(w.channels)], [tr('Plan', 'الباقة'), w.plan]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-carbon-500">{k}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}
                    </dl>
                </Panel>
            </div>
        </div>
    );
}

const STATE = { ok: ['good', ['Fine', 'جيد']], warning: ['warn', ['Nearly used up', 'أوشك على النفاد']], exhausted: ['bad', ['Used up', 'نفد']] } as const;
const FILL = { ok: 'bg-carbon-900', warning: 'bg-warning', exhausted: 'bg-error' } as const;
type State = keyof typeof STATE;

function Meter({ name, text, percent, status }: { name: string; text: string; percent: number | null; status: State }) {
    return (
        <li className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-3 text-body-sm"><span dir="auto" className="min-w-0 truncate font-medium">{name}</span><span className="shrink-0 tabular-nums text-carbon-600">{text}</span></div>
            {percent !== null && <div role="progressbar" aria-label={name} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-carbon-100"><div className={cn('h-full rounded-full', FILL[status])} style={{ width: `${percent}%` }} /></div>}
        </li>
    );
}

/** What everybody in the workspace sees: shares and counts, no money. */
function Mine({ people }: { people: boolean }) {
    const { tr, say, num, label, day, moment } = useWords();
    const { data, error, reload } = useApi<Row>('/api/usage/mine');
    if (!data) return <Loading error={error} reload={reload} />;
    const { allowance, forecast, engines, meters, seats, cycle } = data;
    const share = (n: number) => `${num(n)}%`;
    if (people) {
        return (
            <div className="space-y-5">
                <Panel title={tr('Seats', 'المقاعد')} sub={seats.limit === null ? tr(`${num(seats.used)} used, no limit.`, `${num(seats.used)} مستخدم، بلا حد.`) : tr(`${num(seats.used)} of ${num(seats.limit)} used.`, `${num(seats.used)} من ${num(seats.limit)} مستخدم.`)}>
                    <ul className="divide-y divide-carbon-100">{seats.members.map((m: Row) => (
                        <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-body-sm">
                            <span className="min-w-0"><span className="flex items-center gap-2"><bdi className="truncate font-medium">{m.name}</bdi>{m.is_you && <Badge>{tr('You', 'أنت')}</Badge>}</span><bdi className="block truncate text-xs text-carbon-500">{m.email}</bdi></span>
                            <span className="text-xs tabular-nums text-carbon-600">{tr(`${num(m.ai_requests)} AI requests · ${share(m.ai_share)}`, `${num(m.ai_requests)} طلب ذكاء اصطناعي · ${share(m.ai_share)}`)}<span className="block text-carbon-500">{m.last_active ? <>{tr('Last sign-in', 'آخر دخول')} {moment(m.last_active)}</> : tr('Has not signed in yet', 'لم يدخل بعد')}</span></span>
                        </li>
                    ))}</ul>
                </Panel>
                {seats.invitations.length > 0 && <Panel title={tr('Invitations waiting', 'دعوات في الانتظار')}><ul className="divide-y divide-carbon-100">{seats.invitations.map((i: Row) => <li key={i.id} className="flex justify-between gap-3 py-2.5 text-body-sm"><bdi className="min-w-0 truncate">{i.email}</bdi><span className="shrink-0 text-xs text-carbon-500">{day(i.created_at)}</span></li>)}</ul></Panel>}
            </div>
        );
    }
    const [tone, words] = STATE[allowance.status as State];
    return (
        <div className="space-y-5">
            <Panel title={tr('AI this month', 'الذكاء الاصطناعي هذا الشهر')} sub={tr(`Day ${num(cycle.day)} of ${num(cycle.days)}. It starts again on ${day(cycle.resets)}.`, `اليوم ${num(cycle.day)} من ${num(cycle.days)}. يبدأ من جديد في ${day(cycle.resets)}.`)} action={!allowance.unlimited && <Badge tone={tone}>{say(words)}</Badge>}>
                {allowance.unlimited ? <p className="text-body-sm text-carbon-600">{tr('Your plan has no limit on AI.', 'باقتك بلا حد على الذكاء الاصطناعي.')}</p> : (
                    <>
                        <div className="mb-3 flex justify-center"><Dial value={allowance.percent_used} text={share(allowance.percent_used)} label={tr('used this month', 'استُخدم هذا الشهر')} tone={allowance.status === 'exhausted' ? 'bad' : allowance.status === 'warning' ? 'warn' : undefined} /></div>
                        <ul><Meter name={tr('Used', 'المستخدم')} text={tr('of the allowance of your plan', 'من حصة باقتك')} percent={allowance.percent_used} status={allowance.status} /></ul>
                        {forecast.status === 'will_exceed' && allowance.percent_used < 100 && <p role="note" className="mt-4 rounded-xl bg-warning-bg px-4 py-3 text-body-sm">{forecast.projected_exhaust_day ? tr(`At this pace it runs out around day ${num(forecast.projected_exhaust_day)} of the month.`, `بهذا المعدل ينتهي نحو يوم ${num(forecast.projected_exhaust_day)} من الشهر.`) : tr('At this pace it runs out before the month ends.', 'بهذا المعدل ينتهي قبل نهاية الشهر.')}</p>}
                    </>
                )}
            </Panel>
            <div className="grid items-start gap-5 lg:grid-cols-2 [&>*]:min-w-0">
                <Panel title={tr('Counted this month', 'ما يُحسب هذا الشهر')}>
                    <ul className="space-y-4">{meters.map((m: Row) => <Meter key={m.module} name={label(METERS, m.module)} percent={m.percent_used} status={m.status} text={`${m.limit === null ? num(m.used) : tr(`${num(m.used)} of ${num(m.limit)}`, `${num(m.used)} من ${num(m.limit)}`)}${m.overage_units ? tr(` · ${num(m.overage_units)} above the plan`, ` · ${num(m.overage_units)} فوق الباقة`) : ''}`} />)}</ul>
                </Panel>
                <Panel title={tr('Which sections used the AI', 'الأقسام التي استخدمت الذكاء الاصطناعي')}>
                    {engines.length ? <ul className="space-y-4">{engines.map((e: Row) => <Meter key={e.function_name ?? 'other'} name={e.section ? label(SECTIONS, e.section) : e.label} percent={e.budgeted ? e.percent_used : e.pct} status={e.status} text={e.budgeted ? tr(`${share(e.percent_used)} of its budget`, `${share(e.percent_used)} من ميزانيته`) : tr(`${share(e.pct)} of the use`, `${share(e.pct)} من الاستخدام`)} />)}</ul> : <Empty text={tr('No AI was used this month.', 'لم يُستخدم الذكاء الاصطناعي هذا الشهر.')} />}
                </Panel>
            </div>
        </div>
    );
}

export default function Usage() {
    return (
        <Section module="usage" tabs={[{ key: 'costs', label: ['Costs', 'التكاليف'], admin: true }, { key: 'plan', label: ['This month', 'هذا الشهر'] }, { key: 'people', label: ['People', 'الأشخاص'] }]}>
            {(tab) => (tab === 'costs' ? <Body /> : <Mine people={tab === 'people'} />)}
        </Section>
    );
}
