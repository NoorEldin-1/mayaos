'use client';

import { askFirst } from '@components/UI/Ask';
import { Check, Select } from '@components/Controls';
import axios from 'axios';
import { ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import Tabs from '@components/UI/Tabs';
import { SECTIONS } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { LICENSE_STATUS } from '../billing';
import { Back, Badge, Empty, inputClass, Loading, Option, patch, post, Row, ShareLink, useApi, useDialogs, useRun, useWords } from '../kit';
import { NETWORKS } from '../marketing/numbers';
import { ACTIONS, ENTITIES } from './labels';
import { LicensePanel, usePlanOptions } from './licenses';

export const TIERS: readonly Option[] = [['FREE', ['Free', 'مجانية']], ['STANDARD', ['Standard', 'Standard']], ['PRO', ['Pro', 'Pro']], ['TEAM', ['Team', 'Team']], ['ULTIMATE', ['Ultimate', 'Ultimate']]];

/** AI costs are in dollars, whatever currency a workspace works in. */
export function useUsd() {
    return (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: n && n < 1 ? 4 : 2 }).format(n);
}

export function Pager({ page, last, onChange }: { page: number; last: number; onChange: (page: number) => void }) {
    const { tr, num, isRtl } = useWords();
    if (last < 2) return null;
    const [back, on] = isRtl ? [ChevronRight, ChevronLeft] : [ChevronLeft, ChevronRight];
    const arrow = (Icon: typeof ChevronLeft, to: number, name: string) => <Button variant="secondary" size="sm" disabled={to < 1 || to > last} aria-label={name} onClick={() => onChange(to)}><Icon size={16} /></Button>;
    return <nav aria-label={tr('Pages', 'الصفحات')} className="flex items-center justify-center gap-3 text-body-sm tabular-nums">{arrow(back, page - 1, tr('Previous page', 'الصفحة السابقة'))}{num(page)} / {num(last)}{arrow(on, page + 1, tr('Next page', 'الصفحة التالية'))}</nav>;
}

/** Text typed in a search box, once the typing stops. */
export function useSearch(onSettled: () => void): [string, (v: string) => void, string] {
    const [typed, setTyped] = useState('');
    const [q, setQ] = useState('');
    useEffect(() => {
        if (typed.trim() === q) return;
        const wait = setTimeout(() => { setQ(typed.trim()); onSettled(); }, 300);
        return () => clearTimeout(wait);
    });
    return [typed, setTyped, q];
}

export function SearchBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
    return (
        <div className="relative min-w-0 flex-1 basis-48">
            <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-carbon-400" aria-hidden />
            <input type="search" dir="auto" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} placeholder={label} className={cn(inputClass, 'h-10 ps-9')} />
        </div>
    );
}

/** Signs in as the owner of a workspace. The page is loaded again, because everything on it belongs to somebody else now. */
export function useEnter() {
    const { tr } = useWords();
    const dialogs = useDialogs();
    return (url: string, name: string) => dialogs.confirm(tr('Sign in as', 'الدخول باسم'), tr(`You will see the app as ${name} sees it, and it is written in the audit log. Paying and changing the password stay closed.`, `سترى التطبيق كما يراه ${name}، ويُسجل ذلك في سجل الإجراءات. يبقى الدفع وتغيير كلمة السر مغلقين.`), tr('Sign in', 'دخول'), () => post(url), () => { window.location.href = '/dashboard'; });
}

/** The link is shown once: the password behind it is known to nobody. */
export function useCreateTenant(onDone: (made: Row) => void) {
    const { tr } = useWords();
    const dialogs = useDialogs();
    const plans = usePlanOptions();
    return () => dialogs.form(tr('New workspace', 'مساحة عمل جديدة'), {
        fields: [
            { name: 'name', label: ['Workspace name', 'اسم مساحة العمل'], required: true }, { name: 'owner_email', label: ['Email of the owner', 'بريد المالك'], type: 'email', required: true, half: true }, { name: 'owner_name', label: ['Name of the owner', 'اسم المالك'], half: true },
            { name: 'plan', label: ['Plan', 'الباقة'], type: 'select', options: plans, half: true }, { name: 'all_sections', label: ['Skip the setup and open everything', 'تخطي الإعداد وفتح كل شيء'], type: 'switch' },
        ],
        submit: tr('Create', 'إنشاء'), save: (body) => post('/api/admin/tenants', body),
        onDone: (made: Row) => dialogs.open(tr('The workspace is ready', 'مساحة العمل جاهزة'), <div className="space-y-4"><p className="text-pretty text-body-sm">{tr('Send this link to the owner to choose a password. It works for one hour and only once; after that they can use “Forgot password”.', 'أرسل هذا الرابط إلى المالك ليختار كلمة سر. يعمل لساعة ولمرة واحدة، وبعدها يمكنه استخدام «نسيت كلمة السر».')}</p><ShareLink path={new URL(made.link).pathname + new URL(made.link).search} /><div className="flex justify-end"><Button onClick={() => { dialogs.close(); onDone(made); }}>{tr('Open the workspace', 'فتح مساحة العمل')}</Button></div></div>),
    });
}

const HEALTH: Record<string, readonly ['good' | 'warn' | 'bad', readonly [string, string]]> = { ok: ['good', ['Healthy', 'جيدة']], warn: ['warn', ['Little is left', 'هامش ضيق']], loss: ['bad', ['Costs more than it pays', 'تكلف أكثر مما تدفع']] };

/** What it pays, what it costs, and how fast it goes through its allowance. */
function Money({ data }: { data: Row }) {
    const { tr, num, say } = useWords();
    const usd = useUsd();
    const tile = (name: string, value: number, hint?: string) => <KpiCard accent="neutral" label={name} value={<span dir="ltr" className="text-2xl">{usd(value)}</span>} hint={hint} />;
    return (
        <Panel title={tr('Money this month', 'المال هذا الشهر')} action={<Badge tone={HEALTH[data.health][0]}>{say(HEALTH[data.health][1])}</Badge>}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                {tile(tr('Pays', 'تدفع'), data.mrr)}
                {tile(tr('AI cost', 'تكلفة الذكاء الاصطناعي'), data.cost, data.percent === null ? tr('No limit', 'بلا حد') : tr(`${num(data.percent)}% of the allowance`, `${num(data.percent)}% من الحصة`))}
                {tile(tr('At the price customers pay', 'بسعر العميل'), data.billed)}
                {tile(tr('Above the allowance', 'فوق الحصة'), data.overage)}
                {tile(tr('Left after cost', 'المتبقي بعد التكلفة'), data.margin)}
            </div>
            {data.will_exceed && <p role="note" className="mt-4 rounded-xl bg-warning-bg px-4 py-3 text-body-sm">{tr(`At this pace it reaches ${num(data.projected)}% of its allowance by the end of the month.`, `بهذا المعدل تصل إلى ${num(data.projected)}% من حصتها مع نهاية الشهر.`)}</p>}
        </Panel>
    );
}

function History({ url }: { url: string }) {
    const { tr, label, moment } = useWords();
    const { data, error, reload } = useApi<Row>(`${url}/activity`);
    if (!data) return <Loading error={error} reload={reload} />;
    return <Panel title={tr('Last 50 events', 'آخر 50 حدثًا')}>{data.rows.length ? <ul className="max-h-96 divide-y divide-carbon-100 overflow-y-auto">{data.rows.map((r: Row) => <li key={r.id} className="py-2.5 text-body-sm"><p className="break-words"><b className="font-semibold">{label(ACTIONS, r.action)}</b> <span className="text-carbon-500">{label(ENTITIES, r.entity)}</span> {r.label && <bdi>{r.label}</bdi>}</p><p className="text-xs text-carbon-500"><bdi>{r.by ?? tr('By itself', 'تلقائيًا')}</bdi>{r.platform && ` · ${tr('platform', 'المنصة')}`} · {moment(r.at)}</p></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('Nothing yet.', 'لا شيء بعد.')}</p>}</Panel>;
}

export const ROLES: readonly Option[] = [['USER', ['Member', 'عضو']], ['MANAGER', ['Manager', 'مدير فريق']], ['ADMIN', ['Admin', 'مدير']], ['SUPERADMIN', ['Owner', 'مالك']]];
const PILLARS: readonly Option[] = [['builder', ['Building sites', 'بناء المواقع']], ['hosting', ['Publishing sites', 'نشر المواقع']], ['analytics', ['Counting visitors', 'حساب الزوار']]];
const THREE: readonly Option[] = [['', ['As the platform says', 'كما تحدد المنصة']], ['on', ['Open', 'مفتوح']], ['off', ['Closed', 'مغلق']]];

function Tenant({ id, onBack }: { id: string; onBack: () => void }) {
    const { tr, num, day, moment, month, label } = useWords();
    const usd = useUsd();
    const dialogs = useDialogs();
    const enter = useEnter();
    const url = `/api/admin/tenants/${id}`;
    const plans = usePlanOptions();
    const { data, error, reload, setData } = useApi<Row>(url);
    const money = useApi<Row>(`${url}/money`);
    const [turn, setTurn] = useState(0);
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    // The list of events shows what was just done too.
    const saved = (r: Row) => { setData(r); money.reload(); setTurn((n) => n + 1); };
    const edit = () => dialogs.form(tr('Plan and limits', 'الباقة والحدود'), {
        fields: [
            { name: 'subscription_tier', label: ['Plan', 'الباقة'], type: 'select', options: plans, half: true }, { name: 'subscription_expires_at', label: ['Until', 'حتى'], type: 'date', half: true, when: (v) => v.subscription_tier !== 'FREE', hint: ['Empty never ends.', 'إذا تركته فارغًا لا تنتهي.'] },
            { name: 'ai_cap', label: ['Most AI cost a month, in dollars', 'أقصى تكلفة ذكاء اصطناعي شهريًا بالدولار'], type: 'number', hint: ['Empty means no cap from the platform.', 'إذا تركته فارغًا فلا حد من المنصة.'] },
            { name: 'admin_note', label: ['Note (only platform admins see it)', 'ملاحظة (تظهر لمديري المنصة فقط)'], type: 'textarea' },
        ],
        initial: data, keepEmpty: true, save: (body) => patch(url, body), onDone: saved,
    });
    const limits = () => dialogs.form(tr('AI limits', 'حدود الذكاء الاصطناعي'), {
        fields: [
            { name: 'ai_enabled', label: ['AI works in this workspace', 'الذكاء الاصطناعي يعمل في هذه المساحة'], type: 'switch' },
            { name: 'ai_cap', label: ['Dollars a month', 'دولار شهريًا'], type: 'number', half: true, hint: ['Empty follows the plan.', 'إذا تركته فارغًا يتبع الباقة.'] }, { name: 'ai_bonus', label: ['Added to it', 'يضاف إليها'], type: 'number', half: true },
            { name: 'ai_daily_cap', label: ['Dollars a day', 'دولار يوميًا'], type: 'number', half: true, hint: ['0 means no limit from the plan.', '0 تعني بلا حد من الباقة.'] }, { name: 'ai_rate_limit', label: ['Requests a minute', 'طلبات في الدقيقة'], type: 'number', step: '1', half: true, hint: ['0 means no limit.', '0 تعني بلا حد.'] },
        ],
        initial: data, keepEmpty: true, save: (body) => patch(url, body), onDone: saved,
    });
    const site = () => dialogs.form(tr('Website section', 'قسم الموقع'), {
        fields: [...PILLARS.map(([name, words]) => ({ name, label: words, type: 'select' as const, options: THREE, half: true })), { name: 'monthly_usd_cap', label: ['Dollars a month for the builder', 'ميزانية الباني الشهرية بالدولار'], type: 'number', half: true }],
        initial: { ...Object.fromEntries(PILLARS.map(([k]) => [k, data.website_access[k] === true ? 'on' : data.website_access[k] === false ? 'off' : ''])), monthly_usd_cap: data.website_access.monthly_usd_cap }, keepEmpty: true,
        save: (body) => axios.put(`${url}/website`, { ...Object.fromEntries(PILLARS.map(([k]) => [k, body[k] === null ? null : body[k] === 'on'])), monthly_usd_cap: body.monthly_usd_cap }).then((r) => r.data), onDone: saved,
    });
    const budget = (m: Row) => dialogs.form(m.name, { fields: [{ name: 'ai_monthly_cap', label: ['Most AI a month, in dollars', 'أقصى ذكاء اصطناعي شهريًا بالدولار'], type: 'number', hint: ['Counts in every workspace of this person. Empty means no limit.', 'يُحسب في كل مساحات هذا الشخص. إذا تركته فارغًا فلا حد.'] }], initial: m, keepEmpty: true, save: (body) => axios.put(`${url}/members/${m.id}/budget`, body).then((r) => r.data), onDone: saved });
    const stop = () => data.suspended_at
        ? dialogs.confirm(tr('Open the workspace again', 'إعادة فتح مساحة العمل'), tr(`${data.name} can work and publish again right away.`, `ستعود ${data.name} إلى العمل والنشر فورًا.`), tr('Open again', 'إعادة الفتح'), () => patch(url, { suspended: false }), () => { reload(); setTurn((n) => n + 1); })
        : dialogs.form(tr('Suspend the workspace', 'إيقاف مساحة العمل'), { fields: [{ name: 'suspended_reason', label: ['Reason (the customer sees it)', 'السبب (يراه العميل)'], type: 'textarea', hint: ['People can sign in, read and pay. They cannot change anything, scheduled posts wait, and the AI agent stops.', 'يمكنهم الدخول والقراءة والدفع. لا يمكنهم تعديل أي شيء، وتنتظر المنشورات المجدولة، ويتوقف الوكيل الذكي.'] }], submit: tr('Suspend', 'إيقاف'), save: (body) => patch(url, { ...body, suspended: true }), onDone: saved });
    return (
        <div className="space-y-5">
            <Back onClick={onBack} />
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><h2 dir="auto" className="text-xl font-bold">{data.name}</h2><p className="mt-1 flex flex-wrap items-center gap-2 text-body-sm text-carbon-500"><Badge tone="info">{label(plans, data.subscription_tier)}</Badge>{data.suspended_at && <Badge tone="bad">{tr('Suspended', 'موقوفة')}</Badge>}<span>{tr('Since', 'منذ')} {day(data.created_at)}</span></p></div>
                <div className="flex flex-wrap gap-2"><Button variant="secondary" size="sm" onClick={() => enter(`${url}/impersonate`, data.name)}>{tr('Sign in as its owner', 'الدخول باسم مالكها')}</Button><Button variant="secondary" size="sm" onClick={edit}>{tr('Plan and limits', 'الباقة والحدود')}</Button><Button variant="secondary" size="sm" onClick={limits}>{tr('AI limits', 'حدود الذكاء الاصطناعي')}</Button><Button variant="secondary" size="sm" onClick={site}>{tr('Website section', 'قسم الموقع')}</Button><Button variant={data.suspended_at ? 'primary' : 'danger'} size="sm" onClick={stop}>{data.suspended_at ? tr('Open again', 'إعادة الفتح') : tr('Suspend', 'إيقاف')}</Button></div>
            </div>
            {data.suspended_at && <p role="note" className="rounded-xl bg-error-bg px-4 py-3 text-body-sm">{moment(data.suspended_at)}{data.suspended_reason && <> · <span dir="auto">{data.suspended_reason}</span></>}</p>}
            {data.admin_note && <p dir="auto" className="whitespace-pre-line rounded-xl bg-carbon-100 px-4 py-3 text-body-sm">{data.admin_note}</p>}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard accent="neutral" label={tr('People', 'الأشخاص')} value={num(data.members.length)} />
                <KpiCard accent="neutral" label={tr('Posts', 'المنشورات')} value={num(data.posts)} />
                <KpiCard accent="neutral" label={tr('Customers in CRM', 'العملاء المسجلون')} value={num(data.contacts)} />
                <KpiCard accent="neutral" label={tr('Last activity', 'آخر نشاط')} value={<span className="text-base">{day(data.last_activity)}</span>} />
            </div>
            {money.data ? <Money data={money.data} /> : <Loading error={money.error} reload={money.reload} />}
            <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
                <Panel title={tr('People', 'الأشخاص')}><ul className="divide-y divide-carbon-100">{data.members.map((m: Row) => <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-body-sm"><span className="min-w-0"><bdi className="block truncate font-medium">{m.name}</bdi><bdi className="block truncate text-xs text-carbon-500">{m.email}</bdi><span className="block text-xs tabular-nums text-carbon-500">{tr('AI', 'الذكاء الاصطناعي')} {usd(m.ai_spent)}{m.ai_monthly_cap !== null && ` / ${usd(Number(m.ai_monthly_cap))}`} · {tr(`${num(money.data?.requests[m.id] ?? 0)} requests`, `${num(money.data?.requests[m.id] ?? 0)} طلب`)}</span></span><span className="flex shrink-0 items-center gap-1"><Button size="sm" variant="ghost" aria-label={`${tr('AI budget', 'ميزانية الذكاء الاصطناعي')}: ${m.name}`} onClick={() => budget(m)}>{tr('Budget', 'الميزانية')}</Button><Badge tone={m.disabled ? 'bad' : 'neutral'}>{m.disabled ? tr('Disabled', 'معطل') : label(ROLES, m.role)}</Badge></span></li>)}</ul></Panel>
                <Panel title={tr('Channels', 'القنوات')}>{data.channels.length ? <ul className="divide-y divide-carbon-100">{data.channels.map((c: Row) => <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-body-sm"><bdi className="min-w-0 truncate">{c.name}</bdi><span className="flex shrink-0 items-center gap-2 text-xs text-carbon-500">{label(NETWORKS, c.identifier)}{c.disabled && <Badge tone="warn">{tr('Disconnected', 'غير متصل')}</Badge>}</span></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('Nothing connected.', 'لا يوجد شيء متصل.')}</p>}</Panel>
                <Panel title={tr('AI by month', 'الذكاء الاصطناعي شهريًا')} sub={data.ai_cap === null ? tr('No cap', 'بلا حد') : tr(`Cap ${usd(data.ai_cap)} a month`, `الحد ${usd(data.ai_cap)} شهريًا`)}>{data.usage.length ? <ul className="space-y-2">{data.usage.map((u: Row) => <li key={u.month} className="flex justify-between text-body-sm"><span>{month(u.month)}</span><span className="tabular-nums">{tr(`${num(u.calls)} requests`, `${num(u.calls)} طلب`)} · {usd(u.cost)}</span></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('No AI used yet.', 'لم يُستخدم الذكاء الاصطناعي بعد.')}</p>}</Panel>
                <Panel title={tr('Payments', 'المدفوعات')}>{data.payments.length ? <ul className="space-y-2">{data.payments.map((p: Row) => <li key={p.id} className="flex justify-between gap-3 text-body-sm"><span>{p.type} · {p.period}</span><span className="text-carbon-500">{p.status} · {day(p.created_at)}</span></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('No payment yet.', 'لا توجد مدفوعات بعد.')}</p>}</Panel>
            </div>
            <History key={turn} url={url} />
            <LicensePanel key={JSON.stringify([data.subscription_tier, data.subscription_expires_at, data.suspended_at])} id={id} />
        </div>
    );
}

/** The same workspaces by what they pay and cost, with the plan and the state changed on the spot. */
function MoneyList({ onOpen }: { onOpen: (id: string) => void }) {
    const { tr, say, num, label } = useWords();
    const usd = useUsd();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const plans = usePlanOptions();
    const [page, setPage] = useState(1);
    const [status, setStatus] = useState('');
    const [typed, setTyped, q] = useSearch(() => setPage(1));
    const { data, error, reload } = useApi<Row>(`/api/admin/customers?${new URLSearchParams({ q, status, page: String(page) })}`);
    const saved = tr('Saved.', 'تم الحفظ.');
    const plan = (c: Row, tier: string) => void run(c.id, () => patch(`/api/admin/tenants/${c.id}`, { subscription_tier: tier }), saved).then(reload);
    const states = Object.entries(LICENSE_STATUS).map(([k, [, w]]): Option => [k, w]);
    const state = (c: Row, next: string) => {
        const work = () => post(`/api/admin/licenses/${c.id}/status`, { status: next });
        if (['active', 'trialing', 'grace'].includes(next)) return void run(c.id, work, saved).then(reload);
        dialogs.confirm(tr('Change the state', 'تغيير الحالة'), tr(`${c.name} cannot work in the app until its state changes back.`, `لن تستطيع ${c.name} العمل في التطبيق حتى تعود حالتها.`), tr('Change it', 'تغيير'), work, reload);
    };
    return (
        <div className="space-y-4">
            {data && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{([[tr('Paid each month', 'الإيراد الشهري'), usd(data.stats.mrr)], [tr('AI cost this month', 'تكلفة الذكاء الاصطناعي هذا الشهر'), usd(data.stats.cost)], [tr('Left after cost', 'المتبقي بعد التكلفة'), usd(data.stats.margin)], [tr('At risk', 'تحتاج انتباهًا'), num(data.stats.at_risk)]] as const).map(([k, v]) => <KpiCard key={k} accent="neutral" label={k} value={<span dir="ltr" className="text-2xl">{v}</span>} />)}</div>}
            <div className="flex flex-wrap gap-2">
                <SearchBox value={typed} onChange={setTyped} label={tr('Workspace name or an email', 'اسم مساحة العمل أو بريد')} />
                <Select aria-label={tr('State', 'الحالة')} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={cn(inputClass, 'h-10 w-auto')}><option value="">{tr('State: all', 'الحالة: الكل')}</option>{states.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</Select>
            </div>
            {!data ? <Loading error={error} reload={reload} /> : !data.data.length ? <Empty text={tr('No workspace matches.', 'لا توجد مساحة عمل مطابقة.')} /> : (
                <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{data.data.map((c: Row) => (
                    <li key={c.id} className="space-y-3 px-4 py-3 text-body-sm">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                            <button type="button" onClick={() => onOpen(c.id)} className="min-w-0 flex-1 basis-48 text-start"><bdi className="block truncate font-medium underline-offset-2 hover:underline">{c.name}</bdi><span className="block truncate text-xs text-carbon-500"><bdi>{c.owner?.email ?? '—'}</bdi> · {tr(`${num(c.seats.used)} seats`, `${num(c.seats.used)} مقعد`)}{c.seats.limit !== null && ` / ${num(c.seats.limit)}`}{c.seats.paused > 0 && ` · ${tr(`${num(c.seats.paused)} paused`, `${num(c.seats.paused)} موقوف`)}`}</span></button>
                            {c.health !== 'ok' && <Badge tone={HEALTH[c.health][0]}>{say(HEALTH[c.health][1])}</Badge>}
                            <Select aria-label={`${tr('Plan of', 'باقة')} ${c.name}`} disabled={busy === c.id} value={c.subscription_tier} onChange={(e) => plan(c, e.target.value)} className={cn(inputClass, 'h-9 w-auto')}>{!plans.some(([v]) => v === c.subscription_tier) && <option value={c.subscription_tier}>{label(plans, c.subscription_tier)}</option>}{plans.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</Select>
                            <Select aria-label={`${tr('State of', 'حالة')} ${c.name}`} disabled={busy === c.id} value={c.status} onChange={(e) => state(c, e.target.value)} className={cn(inputClass, 'h-9 w-auto')}>{states.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</Select>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs tabular-nums text-carbon-600">
                            <span>{tr('Pays', 'تدفع')} {usd(c.mrr)}</span><span>{tr('costs', 'تكلف')} {usd(c.cost)} ({tr('sold at', 'بسعر')} {usd(c.billed)})</span><span>{tr('left', 'المتبقي')} {usd(c.margin)}</span>{c.overage > 0 && <span className="text-error">{tr('above the allowance', 'فوق الحصة')} {usd(c.overage)}</span>}
                            <span className="flex min-w-32 flex-1 items-center gap-2">{c.percent === null ? tr('AI: no limit', 'الذكاء الاصطناعي: بلا حد') : <><span className="h-1.5 min-w-16 flex-1 rounded-full bg-carbon-100" aria-hidden><span className={cn('block h-1.5 rounded-full', c.percent >= 100 ? 'bg-error' : 'bg-carbon-700')} style={{ width: `${c.percent}%` }} /></span>{num(c.percent)}%{c.will_exceed && ` · ${tr(`${num(c.projected)}% by the end of the month`, `${num(c.projected)}% مع نهاية الشهر`)}`}</>}</span>
                        </div>
                    </li>
                ))}</ul>
            )}
            {data && <Pager page={page} last={data.last_page} onChange={setPage} />}
        </div>
    );
}

/** Which section is open where. A cell opens or closes it. */
function SectionGrid({ onOpen }: { onOpen: (id: string) => void }) {
    const { tr, label } = useWords();
    const { busy, run } = useRun();
    const [page, setPage] = useState(1);
    const [typed, setTyped, q] = useSearch(() => setPage(1));
    const { data, error, reload } = useApi<Row>(`/api/admin/sections?${new URLSearchParams({ q, page: String(page) })}`);
    const flip = async (c: Row, key: string) => (c.sections[key] === 'switched_off' || await askFirst({ title: tr(`Close ${label(SECTIONS, key)} for ${c.name}?`, `إغلاق ${label(SECTIONS, key)} لمساحة ${c.name}؟`), text: tr('Its people can no longer open the section. Their data stays, and is back when you open it again.', 'لن يتمكن أفرادها من فتح القسم. تبقى بياناتهم وتعود عند فتحه من جديد.'), action: tr('Close the section', 'إغلاق القسم') })) && void run(`${c.id}${key}`, () => axios.put(`/api/admin/licenses/${c.id}/modules/${key}`, { enabled: c.sections[key] === 'switched_off' })).then(reload);
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap gap-2"><SearchBox value={typed} onChange={setTyped} label={tr('Workspace name', 'اسم مساحة العمل')} /></div>
            {!data ? <Loading error={error} reload={reload} /> : !data.data.length ? <Empty text={tr('No workspace matches.', 'لا توجد مساحة عمل مطابقة.')} /> : (
                <div className="overflow-x-auto rounded-2xl border border-carbon-200 bg-card">
                    <table className="text-xs">
                        <caption className="sr-only">{tr('Sections of each workspace', 'أقسام كل مساحة عمل')}</caption>
                        <thead><tr><th className="sticky start-0 z-10 min-w-36 bg-card px-4 py-3 text-start font-medium">{tr('Workspace', 'مساحة العمل')}</th>{data.sections.map((x: Row) => <th key={x.key} scope="col" className="w-20 min-w-20 px-1 py-3 align-bottom font-normal text-carbon-500">{label(SECTIONS, x.key)}</th>)}</tr></thead>
                        <tbody>{data.data.map((c: Row) => <tr key={c.id} className="border-t border-carbon-100"><th scope="row" className="sticky start-0 z-10 max-w-40 bg-card px-4 py-2 text-start font-medium"><button type="button" onClick={() => onOpen(c.id)} className="block w-full truncate text-start hover:underline"><bdi>{c.name}</bdi></button></th>
                            {data.sections.map((x: Row) => { const v = c.sections[x.key]; return <td key={x.key} className="px-1 py-2 text-center"><Check type="checkbox" aria-label={`${label(SECTIONS, x.key)}: ${c.name}`} title={v === 'not_in_plan' || v === 'overflow_read_only' ? tr('Not in the plan', 'ليس في الباقة') : undefined} checked={v === 'allowed'} disabled={busy === `${c.id}${x.key}` || v === 'not_in_plan' || v === 'overflow_read_only'} onChange={() => flip(c, x.key)} /></td>; })}</tr>)}</tbody>
                    </table>
                </div>
            )}
            {data && <Pager page={page} last={data.last_page} onChange={setPage} />}
        </div>
    );
}

export default function Tenants({ id, go }: { id?: string; go: (room: string, id?: string) => void }) {
    const { tr } = useWords();
    const [view, setView] = useState('accounts');
    const open = (at: string) => go('tenants', at);
    const create = useCreateTenant((r) => open(r.id));
    if (id) return <Tenant id={id} onBack={() => go('tenants')} />;
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0"><Tabs tabs={[{ key: 'accounts', label: tr('Accounts', 'الحسابات') }, { key: 'money', label: tr('Money', 'المال') }, { key: 'sections', label: tr('Sections', 'الأقسام') }]} active={view} onChange={setView} ariaLabel={tr('Views of the workspaces', 'طرق عرض المساحات')} /></div>
                <Button onClick={create}><Plus size={16} />{tr('New workspace', 'مساحة عمل جديدة')}</Button>
            </div>
            {view === 'money' ? <MoneyList onOpen={open} /> : view === 'sections' ? <SectionGrid onOpen={open} /> : <Accounts onOpen={open} />}
        </div>
    );
}

function Accounts({ onOpen }: { onOpen: (id: string) => void }) {
    const { tr, say, num, day, label } = useWords();
    const usd = useUsd();
    const [page, setPage] = useState(1);
    const [tier, setTier] = useState('');
    const [state, setState] = useState('');
    const [typed, setTyped, q] = useSearch(() => setPage(1));
    const { data, error, reload } = useApi<Row>(`/api/admin/tenants?${new URLSearchParams({ q, tier, state, page: String(page) })}`);
    const rows: Row[] = data?.data ?? [];
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
                <SearchBox value={typed} onChange={setTyped} label={tr('Workspace name or an email', 'اسم مساحة العمل أو بريد')} />
                <Select aria-label={tr('Plan', 'الباقة')} value={tier} onChange={(e) => { setTier(e.target.value); setPage(1); }} className={cn(inputClass, 'h-10 w-auto')}><option value="">{tr('Plan: all', 'الباقة: الكل')}</option>{TIERS.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</Select>
                <Select aria-label={tr('State', 'الحالة')} value={state} onChange={(e) => { setState(e.target.value); setPage(1); }} className={cn(inputClass, 'h-10 w-auto')}><option value="">{tr('State: all', 'الحالة: الكل')}</option><option value="active">{tr('Working', 'تعمل')}</option><option value="suspended">{tr('Suspended', 'موقوفة')}</option></Select>
            </div>
            {!data ? <Loading error={error} reload={reload} /> : !rows.length ? <Empty text={tr('No workspace matches.', 'لا توجد مساحة عمل مطابقة.')} /> : (
                <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{rows.map((o) => (
                    <li key={o.id}><button type="button" onClick={() => onOpen(o.id)} className="flex w-full flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-start hover:bg-carbon-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30">
                        <span className="min-w-0 flex-1 basis-56"><span className="flex items-center gap-2"><span dir="auto" className="min-w-0 truncate font-medium">{o.name}</span><Badge tone={o.subscription_tier === 'FREE' ? 'neutral' : 'info'}>{label(TIERS, o.subscription_tier)}</Badge>{o.suspended_at && <Badge tone="bad">{tr('Suspended', 'موقوفة')}</Badge>}</span><span className="block truncate text-xs text-carbon-500"><bdi>{o.owner?.email ?? '—'}</bdi> · {day(o.created_at)}</span></span>
                        <span className="flex flex-wrap gap-x-4 text-xs tabular-nums text-carbon-600"><span>{tr(`${num(o.members)} people`, `${num(o.members)} شخص`)}</span><span>{tr(`${num(o.channels)} channels`, `${num(o.channels)} قناة`)}</span><span>{tr(`${num(o.posts)} posts this month`, `${num(o.posts)} منشور هذا الشهر`)}</span><span>{tr('AI', 'الذكاء الاصطناعي')} {usd(o.ai_cost)}</span></span>
                    </button></li>
                ))}</ul>
            )}
            {data && <Pager page={page} last={data.last_page} onChange={setPage} />}
        </div>
    );
}
