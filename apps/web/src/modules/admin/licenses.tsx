'use client';

import { askFirst } from '@components/UI/Ask';
import { Check, Select } from '@components/Controls';
import axios from 'axios';
import { Copy, Download } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { METERS, SECTIONS } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { Back, Badge, Empty, Field, inputClass, Loading, Option, patch, post, Row, saveCsv, useApi, useDialogs, useRun, useWords } from '../kit';
import { LICENSE_STATUS } from '../billing';
import { Pager, SearchBox, TIERS, useSearch, useUsd } from './tenants';

const COUNTED = METERS.filter(([key]) => key !== 'operations-hub-chunks');
const STATUSES: readonly Option[] = Object.entries(LICENSE_STATUS).map(([key, [, words]]) => [key, words]);
const SOURCES: readonly Option[] = [['subscription', ['Subscription', 'اشتراك']], ['manual', ['By hand', 'يدوي']], ['key', ['License key', 'مفتاح رخصة']]];
const EVENTS: readonly Option[] = [
    ['issued', ['Made', 'أُنشئت']], ['status_changed', ['State changed', 'تغيرت الحالة']], ['plan_changed', ['Plan changed', 'تغيرت الباقة']], ['overridden', ['Written by hand', 'تعديل يدوي']], ['extended', ['Extended', 'مُدّدت']], ['suspended', ['Suspended', 'أُوقفت']], ['resumed', ['Opened again', 'أُعيد فتحها']],
    ['revoked', ['Taken back', 'سُحبت']], ['expired', ['Ended', 'انتهت']], ['grace_started', ['Days of grace began', 'بدأت فترة السماح']], ['overflow_opened', ['Lost sections stay readable', 'الأقسام المفقودة للقراءة']], ['reminder_sent', ['Reminder sent', 'أُرسل تذكير']],
    ['key_activated', ['Key activated', 'فُعّل مفتاح']], ['key_suspended', ['Key suspended', 'أُوقف المفتاح']], ['key_revoked', ['Key taken back', 'سُحب المفتاح']], ['key_expired', ['Key ended', 'انتهى المفتاح']],
];

/** A list of sections to tick, for a plan, a workspace or a key. */
export function SectionPicker({ value, onChange }: { value: unknown; onChange: (v: string[]) => void }) {
    const { say } = useWords();
    const chosen = Array.isArray(value) ? (value as string[]) : [];
    return <div className="grid max-h-56 grid-cols-1 gap-x-4 gap-y-2 overflow-y-auto rounded-lg border border-carbon-200 p-3 sm:grid-cols-2">{SECTIONS.map(([key, words]) => <label key={key} className="flex items-center gap-2 text-body-sm font-normal"><Check type="checkbox" checked={chosen.includes(key)} onChange={(e) => onChange(e.target.checked ? [...chosen, key] : chosen.filter((k) => k !== key))} />{say(words)}</label>)}</div>;
}

/** What a plan and the exception of a workspace both can say. Each count is a field of its own on screen. */
export const LIMIT_FIELDS: Field[] = [
    { name: 'ai_monthly_usd', label: ['AI a month, in dollars', 'الذكاء الاصطناعي شهريًا بالدولار'], type: 'number', half: true, hint: ['Customers see only a share.', 'يرى العميل نسبة فقط.'] }, { name: 'ai_daily_usd', label: ['AI a day, in dollars', 'الذكاء الاصطناعي يوميًا بالدولار'], type: 'number', half: true },
    { name: 'ai_rate_limit_per_min', label: ['AI requests a minute', 'طلبات الذكاء الاصطناعي في الدقيقة'], type: 'number', step: '1', half: true },
    ...COUNTED.flatMap(([key, [en, ar]]): Field[] => [
        { name: `count_${key}`, label: [`${en} a month`, `${ar} شهريًا`], type: 'number', step: '1', half: true }, { name: `price_${key}`, label: [`Dollars for one above: ${en}`, `دولار لكل وحدة زائدة: ${ar}`], type: 'number', half: true },
    ]),
];
export const SECTION_FIELDS: Field[] = [
    { name: 'own_modules', label: ['Choose the sections', 'تحديد الأقسام'], type: 'switch', hint: ['When off, nothing is taken away.', 'عند الإيقاف لا يُحجب شيء.'] },
    { name: 'modules', label: ['Sections', 'الأقسام'], type: 'custom', when: (v) => v.own_modules, render: (value, onChange) => <SectionPicker value={value} onChange={onChange} /> },
];
export const limitsIn = (limits: Row | null): Row => ({
    ai_monthly_usd: limits?.ai_monthly_usd, ai_daily_usd: limits?.ai_daily_usd, ai_rate_limit_per_min: limits?.ai_rate_limit_per_min,
    ...Object.fromEntries(COUNTED.flatMap(([key]) => [[`count_${key}`, limits?.feature_counts?.[key]], [`price_${key}`, limits?.overage_prices?.[key]]])),
});
export function limitsOut(body: Row): Row {
    const group = (prefix: string) => Object.fromEntries(COUNTED.map(([key]) => [key, body[`${prefix}_${key}`]] as const).filter(([, v]) => v !== null && v !== undefined));
    return { ai_monthly_usd: body.ai_monthly_usd ?? null, ai_daily_usd: body.ai_daily_usd ?? null, ai_rate_limit_per_min: body.ai_rate_limit_per_min ?? null, feature_counts: group('count'), overage_prices: group('price') };
}
export const modulesOut = (body: Row): string[] | null => (body.own_modules ? (Array.isArray(body.modules) ? body.modules : []) : null);

/** The plans as they are now, with those the platform added. */
export function usePlanOptions(): readonly Option[] {
    const { data } = useApi<Row>('/api/admin/plans');
    return [...TIERS, ...((data?.plans ?? []) as Row[]).filter((p) => p.own).map((p): Option => [p.key, [p.name ?? p.key, p.name ?? p.key]])];
}

/** Everything about the license of one workspace. */
export function LicensePanel({ id }: { id: string }) {
    const { tr, say, num, day, moment, label } = useWords();
    const usd = useUsd();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const url = `/api/admin/licenses/${id}`;
    const { data, error, reload, setData } = useApi<Row>(url);
    if (!data) return <Loading error={error} reload={reload} />;
    const [tone, words] = LICENSE_STATUS[data.status];
    const saved = (r: Row) => { setData(r); notice(tr('Saved.', 'تم الحفظ.')); };
    const edit = () => dialogs.form(tr('Exceptions for this workspace', 'استثناءات هذه المساحة'), {
        fields: [
            { name: 'seats', label: ['Seats', 'المقاعد'], type: 'number', step: '1', half: true, hint: ['Empty follows the plan.', 'إذا تركته فارغًا يتبع الباقة.'] }, { name: 'valid_until', label: ['Valid until', 'صالحة حتى'], type: 'date', half: true, hint: ['Empty never ends.', 'إذا تركته فارغًا لا تنتهي.'] },
            ...SECTION_FIELDS, ...LIMIT_FIELDS, { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 },
        ],
        initial: { seats: data.seats.own, valid_until: data.valid_until, notes: data.notes, own_modules: data.modules_override !== null, modules: data.modules_override ?? SECTIONS.map(([k]) => k), ...limitsIn(data.limits_override) }, keepEmpty: true,
        save: (body) => {
            const limits = limitsOut(body);
            const empty = (v: unknown) => v === null || (typeof v === 'object' && !Object.keys(v as object).length);
            return patch(url, { seats: body.seats ?? null, valid_until: body.valid_until ?? null, notes: body.notes ?? null, modules: modulesOut(body), limits: Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, empty(v) ? null : v])) });
        },
        onDone: saved,
    });
    const status = () => dialogs.form(tr('Change the state', 'تغيير الحالة'), { fields: [{ name: 'status', label: ['State', 'الحالة'], type: 'select', options: STATUSES }, { name: 'reason', label: ['Reason', 'السبب'], type: 'textarea', rows: 2 }], initial: { status: data.status }, save: (body) => post(`${url}/status`, body), onDone: saved });
    const extend = () => dialogs.form(tr('Extend', 'تمديد'), { fields: [{ name: 'days', label: ['Days', 'الأيام'], type: 'number', step: '1', required: true }], initial: { days: 30 }, save: (body) => post(`${url}/extend`, body), onDone: saved });
    const bonus = () => dialogs.form(tr('Add AI for this workspace', 'إضافة رصيد ذكاء اصطناعي'), { fields: [{ name: 'amount', label: ['Dollars a month', 'دولار شهريًا'], type: 'number', required: true }, { name: 'replace', label: ['In place of what was added before', 'بدلًا مما أضيف من قبل'], type: 'switch' }], save: (body) => post(`${url}/bonus`, body), onDone: saved });
    const cancel = () => dialogs.form(tr('End the subscription', 'إنهاء الاشتراك'), { fields: [{ name: 'immediately', label: ['Now, instead of at the end of the paid time', 'الآن بدلًا من نهاية المدة المدفوعة'], type: 'switch' }], submit: tr('End it', 'إنهاء'), save: (body) => post(`${url}/cancel`, body), onDone: saved });
    const section = (m: Row) => dialogs.form(label(SECTIONS, m.key), {
        fields: [{ name: 'monthly_usd_cap', label: ['AI budget a month, in dollars', 'ميزانية الذكاء الاصطناعي شهريًا بالدولار'], type: 'number', half: true, hint: ['Empty follows the plan.', 'إذا تركته فارغًا يتبع الباقة.'] }, ...(m.meter ? [{ name: 'count_cap', label: ['Most a month', 'الأقصى شهريًا'], type: 'number', step: '1', half: true } as Field] : [])],
        initial: m, keepEmpty: true, save: (body) => axios.put(`${url}/modules/${m.key}`, body).then((r) => r.data), onDone: saved,
    });
    return (
        <div className="space-y-5">
            <Panel title={tr('License', 'الرخصة')} action={<Badge tone={tone}>{say(words)}</Badge>}>
                <dl className="grid grid-cols-2 gap-4 text-body-sm sm:grid-cols-4">{([
                    [tr('Plan', 'الباقة'), label(TIERS, data.plan)], [tr('Comes from', 'المصدر'), label(SOURCES, data.source)], [tr('Valid until', 'صالحة حتى'), data.valid_until ? day(data.valid_until) : tr('No end', 'بلا نهاية')],
                    [tr('Seats', 'المقاعد'), `${num(data.seats.used)} / ${data.seats.limit === null ? '∞' : num(data.seats.limit)}`], [tr('Extra AI', 'ذكاء اصطناعي إضافي'), usd(data.ai_bonus)],
                    ...(data.grace_until ? [[tr('Grace until', 'السماح حتى'), day(data.grace_until)] as const] : []), ...(data.subscription?.past_due_since ? [[tr('Unpaid since', 'غير مدفوعة منذ'), day(data.subscription.past_due_since)] as const] : []),
                ] as readonly (readonly [string, string])[]).map(([k, v]) => <div key={k}><dt className="text-xs text-carbon-500">{k}</dt><dd className="mt-1 font-semibold tabular-nums">{v}</dd></div>)}</dl>
                {data.notes && <p dir="auto" className="mt-4 whitespace-pre-line rounded-xl bg-carbon-100 px-4 py-3 text-body-sm">{data.notes}</p>}
                <div className="mt-5 flex flex-wrap gap-2">
                    <Button size="sm" onClick={edit}>{tr('Exceptions', 'استثناءات')}</Button><Button size="sm" variant="secondary" onClick={extend}>{tr('Extend', 'تمديد')}</Button><Button size="sm" variant="secondary" onClick={status}>{tr('Change the state', 'تغيير الحالة')}</Button><Button size="sm" variant="secondary" onClick={bonus}>{tr('Add AI', 'إضافة رصيد')}</Button>
                    {data.subscription && !data.subscription.canceling && <Button size="sm" variant="secondary" onClick={cancel}>{tr('End the subscription', 'إنهاء الاشتراك')}</Button>}
                </div>
            </Panel>
            <Panel title={tr('Sections of this workspace', 'أقسام هذه المساحة')}>
                <ul className="divide-y divide-carbon-100">{data.modules.map((m: Row) => (
                    <li key={m.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5 text-body-sm">
                        <label className="flex min-w-0 flex-1 basis-44 items-center gap-2.5 font-medium"><Check type="checkbox" checked={m.enabled} disabled={busy === m.key} onChange={(e) => { const enabled = e.target.checked; void (enabled ? Promise.resolve(true) : askFirst({ title: tr(`Close ${label(SECTIONS, m.key)} for this workspace?`, `إغلاق ${label(SECTIONS, m.key)} لهذه المساحة؟`), text: tr('Its people can no longer open the section. Their data stays, and is back when you open it again.', 'لن يتمكن أفرادها من فتح القسم. تبقى بياناتهم وتعود عند فتحه من جديد.'), action: tr('Close the section', 'إغلاق القسم') })).then((yes) => (yes ? run(m.key, () => axios.put(`${url}/modules/${m.key}`, { enabled }).then((r) => r.data as Row)).then((r) => r && setData(r)) : undefined)); }} />{label(SECTIONS, m.key)}</label>
                        {!m.included && <Badge tone="warn">{tr('Not in the plan', 'ليس في الباقة')}</Badge>}
                        <span className="text-xs tabular-nums text-carbon-500">{usd(m.spent)}{(m.monthly_usd_cap ?? m.plan_usd) ? ` / ${usd(m.monthly_usd_cap ?? m.plan_usd)}` : ''}{m.meter && ` · ${num(m.meter.used)}${m.meter.limit === null ? '' : ` / ${num(m.meter.limit)}`}`}{m.overage > 0 && <b className="text-error"> +{usd(m.overage)}</b>}</span>
                        <Button size="sm" variant="ghost" aria-label={`${tr('Budget', 'الميزانية')}: ${label(SECTIONS, m.key)}`} onClick={() => section(m)}>{tr('Budget', 'الميزانية')}</Button>
                    </li>
                ))}</ul>
            </Panel>
            <Panel title={tr('What happened to the license', 'ما حدث للرخصة')}>
                {data.history.length ? <ul className="divide-y divide-carbon-100">{data.history.map((h: Row) => <li key={h.id} className="py-2.5 text-body-sm"><p className="font-medium">{label(EVENTS, h.event)}</p><p className="text-xs text-carbon-500"><bdi>{h.actor === 'system' ? tr('By itself', 'تلقائيًا') : h.actor}</bdi> · {moment(h.occurred_at)}{h.meta?.reason && <> · <bdi>{h.meta.reason}</bdi></>}</p></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('Nothing yet.', 'لا شيء بعد.')}</p>}
            </Panel>
        </div>
    );
}

const FILTERS: readonly Option[] = [['', ['All', 'الكل']], ['active', ['Working', 'تعمل']], ['expiring', ['End within 30 days', 'تنتهي خلال 30 يومًا']], ['grace', ['In the days of grace', 'في فترة السماح']], ['inactive', ['Not working', 'لا تعمل']]];

/** Who would lose what, before the plans begin to decide. */
function Audit() {
    const { tr, num, label } = useWords();
    const { data, error, reload } = useApi<Row>('/api/admin/licenses-audit');
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.closing.length) return <p className="text-body-sm text-carbon-600">{tr('No workspace uses a section its plan does not include.', 'لا توجد مساحة تستخدم قسمًا خارج باقتها.')}</p>;
    return <div className="space-y-3"><p className="text-body-sm text-carbon-600">{tr(`${num(data.closing.length)} workspaces would lose sections if the plans decided today:`, `${num(data.closing.length)} مساحة ستفقد أقسامًا لو بدأت الباقات تحكم اليوم:`)}</p><ul className="max-h-80 divide-y divide-carbon-100 overflow-y-auto">{data.closing.map((c: Row) => <li key={c.id} className="py-2 text-body-sm"><bdi className="font-medium">{c.name}</bdi> <span className="text-carbon-500">{label(TIERS, c.plan)}</span><span className="block text-xs text-carbon-500">{c.sections.map((s: string) => label(SECTIONS, s)).join(' · ')}</span></li>)}</ul></div>;
}

export default function Licenses() {
    const { tr, say, num, day, label } = useWords();
    const dialogs = useDialogs();
    const [open, setOpen] = useState<Row | null>(null);
    const [page, setPage] = useState(1);
    const [filter, setFilter] = useState('');
    const [typed, setTyped, q] = useSearch(() => setPage(1));
    const { data, error, reload } = useApi<Row>(open ? null : `/api/admin/licenses?${new URLSearchParams({ q, filter, page: String(page) })}`);
    if (open) return <div className="space-y-5"><Back onClick={() => { setOpen(null); reload(); }} /><h2 dir="auto" className="text-xl font-bold">{open.name}</h2><LicensePanel id={open.id} /></div>;
    return (
        <div className="space-y-4">
            {data && !data.enforced && <p role="note" className="rounded-xl bg-carbon-100 px-4 py-3 text-body-sm">{tr('Billing is not enforced on this server: nobody is stopped and no reminder goes out. Set BILLING_ENFORCE=true to begin.', 'تطبيق الاشتراكات غير مفعل على هذا الخادم: لا يُوقف أحد ولا تُرسل تذكيرات. اضبط BILLING_ENFORCE=true للبدء.')}</p>}
            {data && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{FILTERS.slice(1).map(([key, words]) => <KpiCard key={key} accent="neutral" label={say(words)} value={num(data.stats[key])} />)}</div>}
            <div className="flex flex-wrap gap-2">
                <SearchBox value={typed} onChange={setTyped} label={tr('Workspace name', 'اسم مساحة العمل')} />
                <Select aria-label={tr('State', 'الحالة')} value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }} className={cn(inputClass, 'h-10 w-auto')}>{FILTERS.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</Select>
                <Button variant="secondary" onClick={() => dialogs.open(tr('If the plans decided', 'لو حكمت الباقات'), <Audit />)}>{tr('Who would lose what', 'من سيفقد ماذا')}</Button>
            </div>
            {!data ? <Loading error={error} reload={reload} /> : !data.data.length ? <Empty text={tr('No workspace matches.', 'لا توجد مساحة عمل مطابقة.')} /> : (
                <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{data.data.map((l: Row) => {
                    const [tone, words] = LICENSE_STATUS[l.status];
                    return (
                        <li key={l.id}><button type="button" onClick={() => setOpen(l)} className="flex w-full flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-start hover:bg-carbon-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30">
                            <span className="flex min-w-0 flex-1 basis-56 items-center gap-2"><span dir="auto" className="min-w-0 truncate font-medium">{l.name}</span><Badge tone={tone}>{say(words)}</Badge>{l.overridden && <Badge>{tr('Exception', 'استثناء')}</Badge>}</span>
                            <span className="flex flex-wrap gap-x-4 text-xs text-carbon-600"><span>{label(TIERS, l.plan)}</span><span>{label(SOURCES, l.source)}</span><span>{l.valid_until ? <>{tr('Until', 'حتى')} {day(l.valid_until)}</> : tr('No end', 'بلا نهاية')}</span></span>
                        </button></li>
                    );
                })}</ul>
            )}
            {data && <Pager page={page} last={data.last_page} onChange={setPage} />}
        </div>
    );
}

/* ── Keys ─────────────────────────────────────────────────────────────── */

const KEY_STATUS: readonly Option[] = [['issued', ['Not used', 'لم يُستخدم']], ['active', ['In use', 'مستخدم']], ['suspended', ['Suspended', 'موقوف']], ['revoked', ['Taken back', 'مسحوب']], ['expired', ['Ended', 'منتهٍ']]];

/** The only time the keys can be read. */
function NewKeys({ keys }: { keys: Row[] }) {
    const { tr } = useWords();
    const { notice } = useRun();
    const all = keys.map((k) => k.key).join('\n');
    return (
        <div className="space-y-4">
            <p role="alert" className="rounded-xl bg-warning-bg px-4 py-3 text-body-sm">{tr('Copy these now. They are shown only this once and cannot be read again.', 'انسخها الآن. تظهر هذه المرة فقط ولا يمكن قراءتها مجددًا.')}</p>
            <pre dir="ltr" aria-label={tr('New keys', 'المفاتيح الجديدة')} className="max-h-64 overflow-auto rounded-xl bg-carbon-100 p-4 font-mono text-xs leading-relaxed">{all}</pre>
            <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => void navigator.clipboard.writeText(all).then(() => notice(tr('Copied.', 'تم النسخ.')))}><Copy size={14} />{tr('Copy', 'نسخ')}</Button><Button size="sm" variant="secondary" onClick={() => saveCsv('license-keys', [['key'], ...keys.map((k) => [k.key])])}><Download size={14} />{tr('Save as CSV', 'حفظ CSV')}</Button></div>
        </div>
    );
}

export function LicenseKeys() {
    const { tr, say, num, day, label } = useWords();
    const dialogs = useDialogs();
    const plans = usePlanOptions();
    const [page, setPage] = useState(1);
    const [status, setStatus] = useState('');
    const [typed, setTyped, q] = useSearch(() => setPage(1));
    const { data, error, reload } = useApi<Row>(`/api/admin/license-keys?${new URLSearchParams({ q, status, page: String(page) })}`);
    const issue = () => dialogs.form(tr('Make keys', 'إنشاء مفاتيح'), {
        fields: [
            { name: 'count', label: ['How many', 'العدد'], type: 'number', step: '1', half: true, required: true }, { name: 'max_activations', label: ['Workspaces for each key', 'المساحات لكل مفتاح'], type: 'number', step: '1', half: true, required: true },
            { name: 'plan', label: ['Plan', 'الباقة'], type: 'select', options: plans, half: true }, { name: 'seats', label: ['Seats', 'المقاعد'], type: 'number', step: '1', half: true, hint: ['Empty follows the plan.', 'إذا تركته فارغًا يتبع الباقة.'] },
            { name: 'valid_until', label: ['Valid until', 'صالح حتى'], type: 'date', half: true }, { name: 'issued_to_email', label: ['Made for (email)', 'لمن (بريد)'], type: 'email', half: true }, { name: 'reseller_ref', label: ['Reference of the reseller', 'مرجع الموزع'], half: true }, ...SECTION_FIELDS, { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 },
        ],
        initial: { count: 1, max_activations: 1, plan: 'PRO', modules: SECTIONS.map(([k]) => k) }, submit: tr('Make keys', 'إنشاء مفاتيح'),
        save: ({ own_modules, modules, ...body }) => post('/api/admin/license-keys', { ...body, modules: modulesOut({ own_modules, modules }) }), onDone: (r: Row) => { reload(); dialogs.open(tr('New keys', 'المفاتيح الجديدة'), <NewKeys keys={r.keys} />); },
    });
    const change = (k: Row, next: string, title: string, text: string) => dialogs.confirm(title, text, title, () => post(`/api/admin/license-keys/${k.id}/status`, { status: next }), reload);
    return (
        <div className="space-y-4">
            {data && !data.enabled && <p role="note" className="rounded-xl bg-carbon-100 px-4 py-3 text-body-sm">{tr('Keys can be made, but nobody can activate one until LICENSING_KEYS_ENABLED=true on the server.', 'يمكن إنشاء المفاتيح، لكن لا يمكن تفعيلها قبل ضبط LICENSING_KEYS_ENABLED=true على الخادم.')}</p>}
            <div className="flex flex-wrap gap-2">
                <SearchBox value={typed} onChange={setTyped} label={tr('Beginning of a key, email or reference', 'بداية المفتاح أو بريد أو مرجع')} />
                <Select aria-label={tr('State', 'الحالة')} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={cn(inputClass, 'h-10 w-auto')}><option value="">{tr('State: all', 'الحالة: الكل')}</option>{KEY_STATUS.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</Select>
                <Button onClick={issue}>{tr('Make keys', 'إنشاء مفاتيح')}</Button>
            </div>
            {!data ? <Loading error={error} reload={reload} /> : !data.data.length ? <Empty text={tr('No keys yet.', 'لا توجد مفاتيح بعد.')} /> : (
                <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{data.data.map((k: Row) => (
                    <li key={k.id} className="space-y-2 px-4 py-3 text-body-sm">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                            <span className="flex min-w-0 flex-1 basis-56 items-center gap-2"><bdi dir="ltr" className="font-mono">{k.key_prefix}…</bdi><Badge tone={k.status === 'active' ? 'good' : k.status === 'issued' ? 'neutral' : 'bad'}>{label(KEY_STATUS, k.status)}</Badge></span>
                            <span className="text-xs text-carbon-600">{k.plan ? label(plans, k.plan) : '—'} · {tr(`${num(k.activation_count)} of ${num(k.max_activations)} used`, `استُخدم ${num(k.activation_count)} من ${num(k.max_activations)}`)}{k.valid_until && ` · ${day(k.valid_until)}`}</span>
                            <span className="flex gap-1">
                                {['issued', 'active'].includes(k.status) && <Button size="sm" variant="ghost" onClick={() => change(k, 'suspended', tr('Suspend the key', 'إيقاف المفتاح'), tr('Workspaces that opened with it stop until it is switched on again.', 'تتوقف المساحات التي فُتحت به حتى يعاد تشغيله.'))}>{tr('Suspend', 'إيقاف')}</Button>}
                                {k.status === 'suspended' && <Button size="sm" variant="ghost" onClick={() => change(k, k.activation_count ? 'active' : 'issued', tr('Switch the key on', 'تشغيل المفتاح'), tr('The key can be used again. Workspaces it stopped are opened one by one from their license.', 'يمكن استخدام المفتاح مجددًا. تُفتح المساحات المتوقفة واحدة واحدة من رخصتها.'))}>{tr('Switch on', 'تشغيل')}</Button>}
                                {k.status !== 'revoked' && <Button size="sm" variant="ghost" onClick={() => change(k, 'revoked', tr('Take the key back', 'سحب المفتاح'), tr('Workspaces that opened with it are closed. This cannot be undone for the key.', 'تُغلق المساحات التي فُتحت به، ولا يمكن التراجع عن ذلك للمفتاح.'))}>{tr('Take back', 'سحب')}</Button>}
                            </span>
                        </div>
                        {(k.issued_to_email || k.reseller_ref) && <p className="text-xs text-carbon-500"><bdi>{[k.issued_to_email, k.reseller_ref].filter(Boolean).join(' · ')}</bdi></p>}
                        {k.activations.length > 0 && <ul className="space-y-1 text-xs text-carbon-600">{k.activations.map((a: Row) => <li key={a.id} className="flex flex-wrap items-center gap-2"><bdi>{a.name}</bdi><span>{day(a.activated_at)}</span>{a.deactivated_at ? <Badge>{tr('Released', 'أُخلي')}</Badge> : <Button size="sm" variant="ghost" onClick={() => dialogs.confirm(tr('Release this place', 'إخلاء هذا المكان'), tr('The key can be used for another workspace. This workspace keeps its license.', 'يمكن استخدام المفتاح لمساحة أخرى. تحتفظ هذه المساحة برخصتها.'), tr('Release', 'إخلاء'), () => post(`/api/admin/license-key-activations/${a.id}/release`), reload)}>{tr('Release', 'إخلاء')}</Button>}</li>)}</ul>}
                    </li>
                ))}</ul>
            )}
            {data && <Pager page={page} last={data.last_page} onChange={setPage} />}
        </div>
    );
}
