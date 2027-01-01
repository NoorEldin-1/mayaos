'use client';

/** Days off: who asks, who is away, and what is left of the year. */
import { Select } from '@components/Controls';
import { CalendarClock, CalendarPlus, CalendarX, Hourglass, Palmtree } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Bars, Empty, Field, inputClass, isoToday, Loading, Option, post, Row, Tone, useApi, useDialogs, useRun, useWords } from './kit';

export const KINDS: readonly Option[] = [
    ['annual', ['Annual', 'سنوية']], ['sick', ['Sick', 'مرضية']], ['unpaid', ['Unpaid', 'بدون راتب']], ['remote', ['Works from home', 'عمل عن بُعد']], ['personal', ['Personal', 'شخصية']], ['other', ['Other', 'أخرى']],
];
export const LEAVE: readonly Option[] = [['pending', ['Waiting', 'قيد الانتظار']], ['approved', ['Approved', 'معتمدة']], ['rejected', ['Rejected', 'مرفوضة']]];
export const LEAVE_TONE: Record<string, Tone> = { pending: 'warn', approved: 'good', rejected: 'bad' };
export const LEAVE_FIELDS: Field[] = [
    { name: 'kind', label: ['Type', 'النوع'], type: 'select', options: KINDS },
    { name: 'from_date', label: ['First day', 'أول يوم'], type: 'date', required: true, half: true },
    { name: 'to_date', label: ['Last day', 'آخر يوم'], type: 'date', required: true, half: true },
    { name: 'days', label: ['Days counted', 'الأيام المحسوبة'], type: 'number', step: '0.5', half: true, hint: ['Leave empty to count every day. Half a day is 0.5.', 'اتركه فارغًا لحساب كل الأيام. نصف اليوم 0.5.'] },
    { name: 'reason', label: ['Reason', 'السبب'], type: 'textarea', rows: 2 },
];

/** More days than are left is no refusal: whoever decides must see it. */
export function useAsked() {
    const { tr } = useWords();
    const { notice } = useRun();
    return (saved: Row) => { if (saved?.balance_warning) notice(tr('This is more than the annual leave that is left.', 'هذا أكثر من المتبقي من الإجازة السنوية.'), false); };
}

export function Leaves() {
    const { tr, day, label, say, num } = useWords();
    const { data, error, reload } = useApi<Row>('/api/hr/leaves');
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    const warn = useAsked();
    const [status, setStatus] = useState('');
    const [q, setQ] = useState('');
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.balances.length) return <Empty text={tr('Add employees first; their leave balances appear here.', 'أضف الموظفين أولًا، وستظهر أرصدة إجازاتهم هنا.')} />;
    const leaves: Row[] = data.leaves;
    const balances: Row[] = [...data.balances].sort((a, b) => a.total - a.used - (b.total - b.used));
    const today = isoToday();
    const out = leaves.filter((l) => l.status === 'approved' && l.kind !== 'remote' && l.from_date.slice(0, 10) <= today && l.to_date.slice(0, 10) >= today);
    const approve = (l: Row) => void run(l.id + 'approved', () => post(`/api/hr/leaves/${l.id}/decide`, { status: 'approved' })).then(reload);
    const reject = (l: Row) => dialogs.form(tr('Reject the request', 'رفض الطلب'), { fields: [{ name: 'note', label: ['Why', 'السبب'], type: 'textarea', rows: 3, hint: ['They read this.', 'سيقرأها صاحب الطلب.'] }], submit: tr('Reject', 'رفض'), save: (body) => post(`/api/hr/leaves/${l.id}/decide`, { ...body, status: 'rejected' }), onDone: reload });
    const add = () => dialogs.form(tr('Enter a leave', 'تسجيل إجازة'), { fields: [{ name: 'employee_id', label: ['Employee', 'الموظف'], type: 'ref', from: 'employees', required: true }, ...LEAVE_FIELDS], save: (body) => post('/api/hr/leaves', body), onDone: (r: Row) => { warn(r); reload(); } });
    // Every day of a leave falls on a day of the week, so the busy ones for days off can be seen.
    const byDay = Array.from({ length: 7 }, () => 0);
    for (const l of leaves) if (l.status !== 'rejected') for (let t = Date.parse(l.from_date), n = 0; t <= Date.parse(l.to_date) && n < 366; t += 86_400_000, n++) byDay[new Date(t).getUTCDay()]++;
    // 4 January 2026 was a Sunday.
    const weekday = (i: number) => new Intl.DateTimeFormat(tr('en-GB', 'ar-EG'), { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2026, 0, 4 + i));
    const bars = (options: readonly Option[], key: string) => options.map(([v, words]) => ({ v, name: say(words) })).map(({ v, name }) => { const n = leaves.filter((l) => l[key] === v).length; return { name, value: n, text: num(n) }; }).filter((r) => r.value);
    const nothing = tr('No leaves yet.', 'لا توجد إجازات بعد.');
    const words = q.trim().toLowerCase();
    const shown = leaves.filter((l) => (!status || l.status === status) && (!words || [l.employee_name, l.reason, label(KINDS, l.kind)].some((t) => t?.toLowerCase().includes(words))));
    const short = (l: Row): boolean => { const b = balances.find((x) => x.id === l.employee_id); return l.status === 'pending' && l.kind === 'annual' && b !== undefined && l.days > b.total - b.used; };
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <KpiCard accent={leaves.some((l) => l.status === 'pending') ? 'warning' : 'neutral'} icon={Hourglass} label={tr('To decide', 'بانتظار القرار')} value={num(leaves.filter((l) => l.status === 'pending').length)} />
                <KpiCard accent="neutral" icon={Palmtree} label={tr('Out today', 'في إجازة اليوم')} value={num(out.length)} hint={out.length ? <span dir="auto">{out.slice(0, 3).map((l) => l.employee_name).join('، ')}</span> : undefined} />
                <KpiCard accent="neutral" icon={CalendarClock} label={tr('Days approved', 'أيام معتمدة')} value={num(leaves.filter((l) => l.status === 'approved').reduce((s, l) => s + l.days, 0), 1)} />
                <KpiCard accent="neutral" icon={CalendarX} label={tr('Fewest days left', 'أقل رصيد متبقٍ')} value={num(balances[0].total - balances[0].used, 1)} hint={<span dir="auto">{balances[0].name}</span>} />
            </div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                <Panel className="lg:col-span-2" title={tr('Requests', 'الطلبات')} action={<Button size="sm" onClick={add}><CalendarPlus size={15} />{tr('Enter a leave', 'تسجيل إجازة')}</Button>}>
                    {!leaves.length ? <p className="text-body-sm text-carbon-500">{nothing}</p> : (
                        <>
                            <div className="mb-4 flex flex-wrap gap-2">
                                <input type="search" dir="auto" value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr('Search', 'بحث')} placeholder={tr('Search', 'بحث')} className={cn(inputClass, 'h-10 min-w-0 flex-1 basis-40')} />
                                <Select aria-label={tr('Status', 'الحالة')} value={status} onChange={(e) => setStatus(e.target.value)} className={cn(inputClass, 'h-10 w-auto max-w-44')}><option value="">{tr('Status', 'الحالة')}: {tr('all', 'الكل')}</option>{LEAVE.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</Select>
                            </div>
                            {!shown.length ? <p className="text-body-sm text-carbon-500">{tr('Nothing matches your search.', 'لا توجد نتائج مطابقة.')}</p> : (
                                <ul className="divide-y divide-carbon-100 text-body-sm">
                                    {shown.map((l) => (
                                        <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                                            <div className="min-w-0">
                                                <p dir="auto" className="font-medium">{l.employee_name}</p>
                                                <p className="text-xs text-carbon-500">{label(KINDS, l.kind)} · {day(l.from_date)} – {day(l.to_date)} · {tr(`${l.days} days`, `${l.days} يوم`)}</p>
                                                {l.reason && <p dir="auto" className="mt-1 text-carbon-600">{l.reason}</p>}
                                                {l.decision_note && <p dir="auto" className="mt-1 text-xs text-carbon-500">{tr('Answer:', 'الرد:')} {l.decision_note}</p>}
                                                {short(l) && <p className="mt-1"><Badge tone="warn">{tr('More than the days left', 'أكثر من الرصيد المتبقي')}</Badge></p>}
                                            </div>
                                            {l.status === 'pending'
                                                ? <span className="flex gap-1"><Button size="sm" loading={busy === `${l.id}approved`} onClick={() => approve(l)}>{tr('Approve', 'اعتماد')}</Button><Button size="sm" variant="secondary" onClick={() => reject(l)}>{tr('Reject', 'رفض')}</Button></span>
                                                : <Badge tone={LEAVE_TONE[l.status]}>{label(LEAVE, l.status)}</Badge>}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </>
                    )}
                </Panel>
                <div className="space-y-5">
                    <Panel title={tr('Annual leave left', 'المتبقي من الإجازة السنوية')}>
                        <ul className="max-h-80 space-y-3 overflow-y-auto text-body-sm">{balances.map((b) => <li key={b.id} className="flex justify-between gap-3"><span dir="auto" className="min-w-0 truncate">{b.name}</span><span className="shrink-0 tabular-nums"><b>{num(b.total - b.used, 1)}</b> / {b.total}</span></li>)}</ul>
                    </Panel>
                    <Panel title={tr('By type', 'حسب النوع')}><Bars empty={nothing} rows={bars(KINDS, 'kind')} /></Panel>
                    <Panel title={tr('By answer', 'حسب القرار')}><Bars empty={nothing} rows={bars(LEAVE, 'status')} /></Panel>
                    <Panel title={tr('By day of the week', 'حسب أيام الأسبوع')}><Bars empty={nothing} rows={leaves.length ? byDay.map((n, i) => ({ name: weekday(i), value: n, text: num(n) })) : []} /></Panel>
                </div>
            </div>
        </div>
    );
}
