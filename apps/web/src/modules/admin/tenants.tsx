'use client';

import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Back, Badge, Empty, inputClass, Loading, Option, patch, Row, useApi, useDialogs, useWords } from '../kit';
import { NETWORKS } from '../marketing/numbers';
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

function Tenant({ id, onBack }: { id: string; onBack: () => void }) {
    const { tr, num, day, moment, month, label } = useWords();
    const usd = useUsd();
    const dialogs = useDialogs();
    const url = `/api/admin/tenants/${id}`;
    const plans = usePlanOptions();
    const { data, error, reload, setData } = useApi<Row>(url);
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const edit = () => dialogs.form(tr('Plan and limits', 'الباقة والحدود'), {
        fields: [
            { name: 'subscription_tier', label: ['Plan', 'الباقة'], type: 'select', options: plans, half: true }, { name: 'subscription_expires_at', label: ['Until', 'حتى'], type: 'date', half: true, when: (v) => v.subscription_tier !== 'FREE', hint: ['Empty never ends.', 'إذا تركته فارغًا لا تنتهي.'] },
            { name: 'ai_cap', label: ['Most AI cost a month, in dollars', 'أقصى تكلفة ذكاء اصطناعي شهريًا بالدولار'], type: 'number', hint: ['Empty means no cap from the platform.', 'إذا تركته فارغًا فلا حد من المنصة.'] },
            { name: 'admin_note', label: ['Note (only platform admins see it)', 'ملاحظة (تظهر لمديري المنصة فقط)'], type: 'textarea' },
        ],
        initial: data, keepEmpty: true, save: (body) => patch(url, body), onDone: setData,
    });
    const stop = () => data.suspended_at
        ? dialogs.confirm(tr('Open the workspace again', 'إعادة فتح مساحة العمل'), tr(`${data.name} can work and publish again right away.`, `ستعود ${data.name} إلى العمل والنشر فورًا.`), tr('Open again', 'إعادة الفتح'), () => patch(url, { suspended: false }), reload)
        : dialogs.form(tr('Suspend the workspace', 'إيقاف مساحة العمل'), { fields: [{ name: 'suspended_reason', label: ['Reason (the customer sees it)', 'السبب (يراه العميل)'], type: 'textarea', hint: ['People can sign in, read and pay. They cannot change anything, scheduled posts wait, and the AI agent stops.', 'يمكنهم الدخول والقراءة والدفع. لا يمكنهم تعديل أي شيء، وتنتظر المنشورات المجدولة، ويتوقف الوكيل الذكي.'] }], submit: tr('Suspend', 'إيقاف'), save: (body) => patch(url, { ...body, suspended: true }), onDone: setData });
    return (
        <div className="space-y-5">
            <Back onClick={onBack} />
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><h2 dir="auto" className="text-xl font-bold">{data.name}</h2><p className="mt-1 flex flex-wrap items-center gap-2 text-body-sm text-carbon-500"><Badge tone="info">{label(plans, data.subscription_tier)}</Badge>{data.suspended_at && <Badge tone="bad">{tr('Suspended', 'موقوفة')}</Badge>}<span>{tr('Since', 'منذ')} {day(data.created_at)}</span></p></div>
                <div className="flex flex-wrap gap-2"><Button variant="secondary" size="sm" onClick={edit}>{tr('Plan and limits', 'الباقة والحدود')}</Button><Button variant={data.suspended_at ? 'primary' : 'danger'} size="sm" onClick={stop}>{data.suspended_at ? tr('Open again', 'إعادة الفتح') : tr('Suspend', 'إيقاف')}</Button></div>
            </div>
            {data.suspended_at && <p role="note" className="rounded-xl bg-error-bg px-4 py-3 text-body-sm">{moment(data.suspended_at)}{data.suspended_reason && <> · <span dir="auto">{data.suspended_reason}</span></>}</p>}
            {data.admin_note && <p dir="auto" className="whitespace-pre-line rounded-xl bg-carbon-100 px-4 py-3 text-body-sm">{data.admin_note}</p>}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard accent="neutral" label={tr('People', 'الأشخاص')} value={num(data.members.length)} />
                <KpiCard accent="neutral" label={tr('Posts', 'المنشورات')} value={num(data.posts)} />
                <KpiCard accent="neutral" label={tr('Customers in CRM', 'العملاء المسجلون')} value={num(data.contacts)} />
                <KpiCard accent="neutral" label={tr('Last activity', 'آخر نشاط')} value={<span className="text-base">{day(data.last_activity)}</span>} />
            </div>
            <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
                <Panel title={tr('People', 'الأشخاص')}><ul className="divide-y divide-carbon-100">{data.members.map((m: Row) => <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-body-sm"><span className="min-w-0"><bdi className="block truncate font-medium">{m.name}</bdi><bdi className="block truncate text-xs text-carbon-500">{m.email}</bdi></span><Badge tone={m.disabled ? 'bad' : 'neutral'}>{m.disabled ? tr('Disabled', 'معطل') : m.role}</Badge></li>)}</ul></Panel>
                <Panel title={tr('Channels', 'القنوات')}>{data.channels.length ? <ul className="divide-y divide-carbon-100">{data.channels.map((c: Row) => <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-body-sm"><bdi className="min-w-0 truncate">{c.name}</bdi><span className="flex shrink-0 items-center gap-2 text-xs text-carbon-500">{label(NETWORKS, c.identifier)}{c.disabled && <Badge tone="warn">{tr('Disconnected', 'غير متصل')}</Badge>}</span></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('Nothing connected.', 'لا يوجد شيء متصل.')}</p>}</Panel>
                <Panel title={tr('AI by month', 'الذكاء الاصطناعي شهريًا')} sub={data.ai_cap === null ? tr('No cap', 'بلا حد') : tr(`Cap ${usd(data.ai_cap)} a month`, `الحد ${usd(data.ai_cap)} شهريًا`)}>{data.usage.length ? <ul className="space-y-2">{data.usage.map((u: Row) => <li key={u.month} className="flex justify-between text-body-sm"><span>{month(u.month)}</span><span className="tabular-nums">{tr(`${num(u.calls)} requests`, `${num(u.calls)} طلب`)} · {usd(u.cost)}</span></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('No AI used yet.', 'لم يُستخدم الذكاء الاصطناعي بعد.')}</p>}</Panel>
                <Panel title={tr('Payments', 'المدفوعات')}>{data.payments.length ? <ul className="space-y-2">{data.payments.map((p: Row) => <li key={p.id} className="flex justify-between gap-3 text-body-sm"><span>{p.type} · {p.period}</span><span className="text-carbon-500">{p.status} · {day(p.created_at)}</span></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('No payment yet.', 'لا توجد مدفوعات بعد.')}</p>}</Panel>
            </div>
            <LicensePanel key={JSON.stringify([data.subscription_tier, data.subscription_expires_at, data.suspended_at])} id={id} />
        </div>
    );
}

export default function Tenants() {
    const { tr, say, num, day, label } = useWords();
    const usd = useUsd();
    const [open, setOpen] = useState<string | null>(null);
    const [page, setPage] = useState(1);
    const [tier, setTier] = useState('');
    const [state, setState] = useState('');
    const [typed, setTyped, q] = useSearch(() => setPage(1));
    const { data, error, reload } = useApi<Row>(open ? null : `/api/admin/tenants?${new URLSearchParams({ q, tier, state, page: String(page) })}`);
    if (open) return <Tenant id={open} onBack={() => { setOpen(null); reload(); }} />;
    const rows: Row[] = data?.data ?? [];
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
                <SearchBox value={typed} onChange={setTyped} label={tr('Workspace name or an email', 'اسم مساحة العمل أو بريد')} />
                <select aria-label={tr('Plan', 'الباقة')} value={tier} onChange={(e) => { setTier(e.target.value); setPage(1); }} className={cn(inputClass, 'h-10 w-auto')}><option value="">{tr('Plan: all', 'الباقة: الكل')}</option>{TIERS.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</select>
                <select aria-label={tr('State', 'الحالة')} value={state} onChange={(e) => { setState(e.target.value); setPage(1); }} className={cn(inputClass, 'h-10 w-auto')}><option value="">{tr('State: all', 'الحالة: الكل')}</option><option value="active">{tr('Working', 'تعمل')}</option><option value="suspended">{tr('Suspended', 'موقوفة')}</option></select>
            </div>
            {!data ? <Loading error={error} reload={reload} /> : !rows.length ? <Empty text={tr('No workspace matches.', 'لا توجد مساحة عمل مطابقة.')} /> : (
                <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{rows.map((o) => (
                    <li key={o.id}><button type="button" onClick={() => setOpen(o.id)} className="flex w-full flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-start hover:bg-carbon-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30">
                        <span className="min-w-0 flex-1 basis-56"><span className="flex items-center gap-2"><span dir="auto" className="min-w-0 truncate font-medium">{o.name}</span><Badge tone={o.subscription_tier === 'FREE' ? 'neutral' : 'info'}>{label(TIERS, o.subscription_tier)}</Badge>{o.suspended_at && <Badge tone="bad">{tr('Suspended', 'موقوفة')}</Badge>}</span><span className="block truncate text-xs text-carbon-500"><bdi>{o.owner?.email ?? '—'}</bdi> · {day(o.created_at)}</span></span>
                        <span className="flex flex-wrap gap-x-4 text-xs tabular-nums text-carbon-600"><span>{tr(`${num(o.members)} people`, `${num(o.members)} شخص`)}</span><span>{tr(`${num(o.channels)} channels`, `${num(o.channels)} قناة`)}</span><span>{tr(`${num(o.posts)} posts this month`, `${num(o.posts)} منشور هذا الشهر`)}</span><span>{tr('AI', 'الذكاء الاصطناعي')} {usd(o.ai_cost)}</span></span>
                    </button></li>
                ))}</ul>
            )}
            {data && <Pager page={page} last={data.last_page} onChange={setPage} />}
        </div>
    );
}
