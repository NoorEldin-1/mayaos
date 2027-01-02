'use client';

/** Attendance, payslips, papers and reviews of the team. */
import { NumberInput, Select } from '@components/Controls';
import { CalendarCheck, FileSpreadsheet, LogIn, LogOut, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { useOrganization } from '@hooks/useOrganization';
import { cn } from '@/lib/utils';
import { Badge, Empty, inputClass, isoToday, Loading, Option, patch, post, Records, Row, Tone, useApi, useDialogs, useRun, useWords } from './kit';
import { PrintButton } from './paper';
import { monthInput } from './projects';

const LINES: readonly Option[] = [['allowance', ['Allowance (+)', 'بدل (+)']], ['bonus', ['Bonus (+)', 'مكافأة (+)']], ['deduction', ['Deduction (−)', 'خصم (−)']], ['advance', ['Advance taken (−)', 'سلفة (−)']]];
const plus = (kind: string) => ['allowance', 'bonus'].includes(kind);

export function Attendance() {
    const { tr, day, clock, hours, num } = useWords();
    const [month, setMonth] = useState(() => isoToday().slice(0, 7));
    const { data, error, reload } = useApi<Row>(`/api/hr/attendance?month=${month}`);
    const dialogs = useDialogs();
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.people.length) return <Empty text={tr('Add employees first; their attendance appears here.', 'أضف الموظفين أولًا، وسيظهر حضورهم هنا.')} />;
    const enter = (row?: Row) =>
        dialogs.form(tr('Enter a day', 'تسجيل يوم'), {
            fields: [
                { name: 'employee_id', label: ['Employee', 'الموظف'], type: 'ref', from: 'employees', required: true },
                { name: 'in_at', label: ['Came', 'الحضور'], type: 'moment', required: true, half: true }, { name: 'out_at', label: ['Left', 'الانصراف'], type: 'moment', half: true },
            ],
            initial: row ?? { in_at: `${isoToday()}T09:00` }, save: (body) => post('/api/hr/attendance', body), onDone: reload,
        });
    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">{monthInput(month, setMonth, tr('Month', 'الشهر'))}<Button onClick={() => enter()}><CalendarCheck size={16} />{tr('Enter a day', 'تسجيل يوم')}</Button></div>
            <Panel title={tr('This month by person', 'الشهر حسب الشخص')} sub={tr('Late and absent are counted from the planned shifts.', 'يُحسب التأخير والغياب من الورديات المخططة.')} bodyClassName="relative overflow-x-auto p-5">
                <table className="w-full text-body-sm tabular-nums">
                    <thead><tr className="text-xs text-carbon-500"><th scope="col" className="pb-2 text-start font-medium">{tr('Employee', 'الموظف')}</th>{[tr('Days', 'الأيام'), tr('Hours', 'الساعات'), tr('Late', 'تأخير'), tr('Absent', 'غياب')].map((h) => <th key={h} scope="col" className="px-2 pb-2 text-end font-medium">{h}</th>)}</tr></thead>
                    <tbody>{data.people.map((p: Row) => <tr key={p.id} className="border-t border-carbon-100"><th scope="row" className="max-w-48 py-2 text-start font-medium"><span dir="auto" className="[overflow-wrap:anywhere]">{p.name}</span></th><td className="px-2 py-2 text-end">{num(p.days)}</td><td className="px-2 py-2 text-end">{hours(p.minutes)}</td><td className="px-2 py-2 text-end">{p.late ? tr(`${p.late} (${p.late_minutes} min)`, `${p.late} (${p.late_minutes} د)`) : '0'}</td><td className={cn('px-2 py-2 text-end', p.absent > 0 && 'font-semibold text-error')}>{num(p.absent)}</td></tr>)}</tbody>
                </table>
            </Panel>
            <Panel title={tr('Days', 'الأيام')}>
                {!data.days.length ? <p className="text-body-sm text-carbon-500">{tr('Nobody checked in this month. People do it from My file.', 'لم يسجل أحد حضوره هذا الشهر. يسجله كل شخص من "ملفي".')}</p> : (
                    <ul className="divide-y divide-carbon-100 text-body-sm">
                        {data.days.map((d: Row) => (
                            <li key={d.id} className="flex items-center justify-between gap-3 py-2.5">
                                <div className="min-w-0"><p dir="auto" className="font-medium [overflow-wrap:anywhere]">{d.employee_name}</p><p className="text-xs tabular-nums text-carbon-500">{day(d.day)} · {clock(d.in_at)} – {d.out_at ? clock(d.out_at) : '…'}</p></div>
                                <span className="flex shrink-0 items-center gap-1">{d.late_minutes > 0 && <Badge tone="warn">{tr(`${d.late_minutes} min late`, `متأخر ${d.late_minutes} د`)}</Badge>}<Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Correct', 'تصحيح')} ${d.employee_name} ${day(d.day)}`} onClick={() => enter(d)}><Pencil size={14} /></Button><Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Delete', 'حذف')} ${d.employee_name} ${day(d.day)}`} onClick={() => dialogs.remove(`/api/hr/attendance/${d.id}`, `${d.employee_name} · ${day(d.day)}`, reload)}><Trash2 size={14} /></Button></span>
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>
        </div>
    );
}

function PayLines({ value, onChange }: { value: Row[] | ''; onChange: (rows: Row[]) => void }) {
    const { tr, say } = useWords();
    const rows = value || [];
    const set = (i: number, part: Row) => onChange(rows.map((r, n) => (n === i ? { ...r, ...part } : r)));
    return (
        <div className="space-y-2">
            {rows.map((r, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg bg-carbon-50 p-2">
                    <Select aria-label={tr('Kind', 'النوع')} value={r.kind} onChange={(e) => set(i, { kind: e.target.value })} className={cn(inputClass, 'h-10 flex-1 basis-36')}>{LINES.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</Select>
                    <input required dir="auto" maxLength={255} aria-label={tr('What for', 'البيان')} placeholder={tr('What for', 'البيان')} value={r.label} onChange={(e) => set(i, { label: e.target.value })} className={cn(inputClass, 'h-10 flex-1 basis-36')} />
                    <NumberInput required min={0} step="any" aria-label={tr('Sum', 'المبلغ')} placeholder={tr('Sum', 'المبلغ')} value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} className={cn(inputClass, 'h-10 flex-1 basis-24')} />
                    <Button type="button" variant="ghost" className="px-2.5" aria-label={tr('Remove line', 'حذف البند')} onClick={() => onChange(rows.filter((_, n) => n !== i))}><Trash2 size={16} /></Button>
                </div>
            ))}
            <Button type="button" size="sm" variant="secondary" onClick={() => onChange([...rows, { kind: 'bonus', label: '', amount: '' }])}><Plus size={14} />{tr('Add a line', 'إضافة بند')}</Button>
        </div>
    );
}

/** One payslip, as it is printed. */
export function Payslip({ slip, name, currency }: { slip: Row; name: string; currency: string }) {
    const { tr, money, month } = useWords();
    const org = useOrganization();
    const line = (key: string, text: string, amount: number, bold?: boolean) => <tr key={key} className={cn('border-b border-carbon-100 tabular-nums', bold && 'text-body font-bold')}><td dir="auto" className="py-2">{text}</td><td className="e py-2 text-end">{amount < 0 ? '−' : ''}{money(Math.abs(amount), currency)}</td></tr>;
    return (
        <div>
            <div id="payslip">
                <h2 className="font-display text-xl font-bold">{tr('Payslip', 'قسيمة راتب')} · {month(slip.month)}</h2>
                <p dir="auto" className="text-body-sm text-carbon-600">{org?.name}</p>
                <p dir="auto" className="mt-3 font-medium [overflow-wrap:anywhere]">{name}</p>
                <table className="mt-3 w-full text-body-sm"><tbody>
                    {line('base', tr('Monthly salary', 'الراتب الشهري'), slip.base)}
                    {slip.lines.map((l: Row, i: number) => line(String(i), l.label, plus(l.kind) ? l.amount : -l.amount))}
                    {slip.unpaid > 0 && line('unpaid', tr(`Unpaid leave, ${slip.unpaid_days} days`, `إجازة بدون راتب، ${slip.unpaid_days} يوم`), -slip.unpaid)}
                    {line('net', tr('Net pay', 'صافي الراتب'), slip.net, true)}
                </tbody></table>
            </div>
            <div className="mt-5 flex justify-end"><PrintButton id="payslip" title={`${tr('Payslip', 'قسيمة راتب')} ${slip.month}`} /></div>
        </div>
    );
}

export function Payslips({ currency }: { currency: string }) {
    const { tr, money, month: monthName } = useWords();
    const [month, setMonth] = useState(() => isoToday().slice(0, 7));
    const { data, error, reload } = useApi<Row>(`/api/hr/payslips?month=${month}`);
    const { busy, run, notice } = useRun();
    const dialogs = useDialogs();
    if (!data) return <Loading error={error} reload={reload} />;
    const slips: Row[] = data.payslips;
    const total = slips.reduce((s, p) => s + p.net, 0);
    const open = slips.some((p) => p.status === 'draft');
    const pay = () => dialogs.confirm(tr('Pay the month', 'صرف الشهر'), tr(`Pay ${money(total, currency)} for ${monthName(month)}? It is written in the expenses, and the payslips can no longer change.`, `صرف ${money(total, currency)} عن ${monthName(month)}؟ يُسجَّل المبلغ في المصروفات ولا يمكن تعديل القسائم بعدها.`), tr('Pay', 'صرف'), async () => {
        const r = await post<Row>('/api/hr/payroll', { month });
        notice(tr(`${money(r.amount, r.currency)} for ${r.employees} people added to Finance.`, `سُجّل ${money(r.amount, r.currency)} لعدد ${r.employees} في المالية.`));
    }, reload);
    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">{monthInput(month, setMonth, tr('Month', 'الشهر'))}<Button className="ms-auto" variant="secondary" loading={busy === 'prepare'} onClick={() => void run('prepare', () => post('/api/hr/payslips/prepare', { month })).then(reload)}><FileSpreadsheet size={16} />{slips.length ? tr('Update from salaries and leaves', 'تحديث من الرواتب والإجازات') : tr('Prepare the payslips', 'تجهيز القسائم')}</Button>{open && <Button onClick={pay}>{tr('Pay the month', 'صرف الشهر')}</Button>}</div>
            {!slips.length ? <Empty text={tr('No payslips for this month yet. They start from the salaries, without the days of unpaid leave; then add bonuses and deductions.', 'لا توجد قسائم لهذا الشهر بعد. تبدأ من الرواتب بعد خصم أيام الإجازة بدون راتب، ثم أضف المكافآت والخصومات.')} /> : (
                <Panel title={tr('Payslips', 'قسائم الرواتب')} action={<b className="tabular-nums">{money(total, currency)}</b>}>
                    <ul className="divide-y divide-carbon-100 text-body-sm">
                        {slips.map((p) => (
                            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                                <div className="min-w-0"><p dir="auto" className="font-medium [overflow-wrap:anywhere]">{p.employee_name}</p><p className="text-xs tabular-nums text-carbon-500">{money(p.base, currency)}{p.lines.map((l: Row) => ` ${plus(l.kind) ? '+' : '−'} ${l.label} ${l.amount}`).join('')}{p.unpaid > 0 && ` − ${tr('unpaid leave', 'إجازة بدون راتب')} ${p.unpaid}`}</p></div>
                                <span className="flex shrink-0 items-center gap-1"><b className="me-1 tabular-nums">{money(p.net, currency)}</b>{p.status === 'paid' ? <Badge tone="good">{tr('Paid', 'مصروفة')}</Badge> : <Button size="sm" variant="secondary" aria-label={`${tr('Change', 'تعديل')} ${p.employee_name}`} onClick={() => dialogs.form(p.employee_name, { fields: [{ name: 'lines', label: ['Additions and deductions', 'الإضافات والخصومات'], type: 'custom', render: (v, set) => <PayLines value={v} onChange={set} /> }], initial: { lines: p.lines }, save: (body) => patch(`/api/hr/payslips/${p.id}`, { lines: body.lines ?? [] }), onDone: reload })}>{tr('Change', 'تعديل')}</Button>}<Button size="sm" variant="ghost" aria-label={`${tr('View', 'عرض')} ${p.employee_name}`} onClick={() => dialogs.open(tr('Payslip', 'قسيمة راتب'), <Payslip slip={p} name={p.employee_name} currency={currency} />)}>{tr('View', 'عرض')}</Button></span>
                            </li>
                        ))}
                    </ul>
                </Panel>
            )}
        </div>
    );
}

/** Names for lists that only know the id of a person. */
function useNames() {
    const { data } = useApi<Row>('/api/records/employees?all=1');
    return (id: string): string => data?.data.find((e: Row) => e.id === id)?.name ?? '—';
}

export function Papers() {
    const { tr, day } = useWords();
    const name = useNames();
    const state = (r: Row): [Tone, string] | null => (!r.expires_on ? null : r.expires_on.slice(0, 10) < isoToday() ? ['bad', tr('Expired', 'منتهي')] : r.expires_on.slice(0, 10) <= isoToday(30) ? ['warn', tr('Soon', 'قريبًا')] : null);
    return (
        <Records
            resource="papers" add={['Add a paper', 'إضافة وثيقة']} empty={['No papers yet. Write contracts, IDs, permits and certificates with the day they end, and admins are told 30 days before.', 'لا توجد وثائق بعد. سجّل العقود والهويات والتصاريح والشهادات بتاريخ انتهائها، ويصل تنبيه للمديرين قبلها بـ30 يومًا.']}
            fields={[
                { name: 'employee_id', label: ['Employee', 'الموظف'], type: 'ref', from: 'employees', required: true }, { name: 'title', label: ['Paper', 'الوثيقة'], required: true, half: true }, { name: 'number', label: ['Number', 'الرقم'], half: true },
                { name: 'expires_on', label: ['Ends on', 'تنتهي في'], type: 'date', half: true }, { name: 'url', label: ['Link to the file', 'رابط الملف'], type: 'url', half: true },
            ]}
            columns={[
                { key: 'title', label: ['Paper', 'الوثيقة'] }, { key: 'employee_id', label: ['Employee', 'الموظف'], render: (r) => <span dir="auto">{name(r.employee_id)}</span> }, { key: 'number', label: ['Number', 'الرقم'] },
                { key: 'expires_on', label: ['Ends on', 'تنتهي في'], render: (r) => { const s = state(r); return <span className="inline-flex flex-wrap items-center gap-2">{day(r.expires_on)}{s && <Badge tone={s[0]}>{s[1]}</Badge>}</span>; } },
                { key: 'url', label: ['File', 'الملف'], render: (r) => (r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{tr('Open', 'فتح')}</a> : '—') },
            ]}
        />
    );
}

const SCORES: readonly Option[] = [['quality', ['Quality of work', 'جودة العمل']], ['speed', ['Speed', 'السرعة']], ['teamwork', ['Teamwork', 'العمل الجماعي']], ['initiative', ['Initiative', 'المبادرة']]];
const average = (s: Row) => { const n = Object.values(s ?? {}) as number[]; return n.length ? (n.reduce((a, b) => a + Number(b), 0) / n.length).toFixed(1) : '—'; };

function Scores({ value, onChange }: { value: Row; onChange: (v: Row) => void }) {
    const { say } = useWords();
    return (
        <div className="space-y-2">
            {SCORES.map(([key, name]) => (
                <div key={key} role="group" aria-label={say(name)} className="flex flex-wrap items-center justify-between gap-2 text-body-sm"><span>{say(name)}</span><span className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-pressed={value?.[key] === n} onClick={() => onChange({ ...(value || {}), [key]: n })} className={cn('size-9 rounded-lg border text-sm font-semibold tabular-nums', value?.[key] === n ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 hover:bg-carbon-50')}>{n}</button>)}</span></div>
            ))}
        </div>
    );
}

export function Appraisals() {
    const { tr, day } = useWords();
    const name = useNames();
    return (
        <Records
            resource="appraisals" add={['Write a review', 'كتابة تقييم']} empty={['No reviews yet. Write one every few months; the person sees it only when you share it.', 'لا توجد تقييمات بعد. اكتب تقييمًا كل عدة أشهر، ولا يراه الشخص إلا عندما تشاركه معه.']}
            fields={[
                { name: 'employee_id', label: ['Employee', 'الموظف'], type: 'ref', from: 'employees', required: true, half: true }, { name: 'period', label: ['Period', 'الفترة'], required: true, half: true, hint: ['For example: second half of 2026.', 'مثل: النصف الثاني من 2026.'] },
                { name: 'scores', label: ['From 1 to 5', 'من 1 إلى 5'], type: 'custom', render: (v, set) => <Scores value={v || {}} onChange={set} /> },
                { name: 'good', label: ['What went well', 'ما كان جيدًا'], type: 'textarea', rows: 3 }, { name: 'improve', label: ['What to improve', 'ما يحتاج تحسينًا'], type: 'textarea', rows: 3 }, { name: 'goals', label: ['Goals for the next period', 'أهداف الفترة القادمة'], type: 'textarea', rows: 3 },
                { name: 'shared', label: ['Show it to the person', 'إظهاره للموظف'], type: 'switch' },
            ]}
            columns={[
                { key: 'period', label: ['Period', 'الفترة'] }, { key: 'employee_id', label: ['Employee', 'الموظف'], render: (r) => <span dir="auto">{name(r.employee_id)}</span> }, { key: 'scores', label: ['Average', 'المتوسط'], end: true, render: (r) => average(r.scores) },
                { key: 'shared', label: ['Status', 'الحالة'], render: (r) => <Badge tone={r.shared ? 'good' : 'neutral'}>{r.shared ? tr('Shared', 'مشارَك') : tr('Private', 'خاص')}</Badge> }, { key: 'created_at', label: ['Date', 'التاريخ'], render: (r) => day(r.created_at) },
            ]}
        />
    );
}

/** The parts of "My file" about work days, pay and reviews. */
export function MyWork({ data, currency, reload }: { data: Row; currency: string; reload: () => void }) {
    const { tr, say, clock, day, money, month } = useWords();
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    const last = data.attendance[0];
    const inside = last && !last.out_at && Date.now() - new Date(last.in_at).getTime() < 86_400_000;
    const act = (name: string) => void run(name, () => post(`/api/hr/me/${name}`)).then(reload);
    return (
        <>
            <Panel title={tr('Attendance', 'الحضور')} sub={inside ? tr(`You came at ${clock(last.in_at)}`, `حضرت الساعة ${clock(last.in_at)}`) : undefined} action={inside ? <Button size="sm" loading={busy === 'check-out'} onClick={() => act('check-out')}><LogOut size={15} />{tr('Check out', 'تسجيل انصراف')}</Button> : <Button size="sm" loading={busy === 'check-in'} onClick={() => act('check-in')}><LogIn size={15} />{tr('Check in', 'تسجيل حضور')}</Button>}>
                {!data.attendance.length ? <p className="text-body-sm text-carbon-500">{tr('No days yet. Check in when you arrive.', 'لا توجد أيام بعد. سجّل حضورك عند الوصول.')}</p> : <ul className="divide-y divide-carbon-100 text-body-sm">{data.attendance.slice(0, 7).map((d: Row) => <li key={d.id} className="flex items-center justify-between gap-2 py-2.5"><span className="tabular-nums">{day(d.day)} · {clock(d.in_at)} – {d.out_at ? clock(d.out_at) : '…'}</span>{d.late_minutes > 0 && <Badge tone="warn">{tr(`${d.late_minutes} min late`, `متأخر ${d.late_minutes} د`)}</Badge>}</li>)}</ul>}
            </Panel>
            {data.employee.onboarding.length > 0 && data.employee.onboarding.some((s: Row) => !s.done) && <Panel title={tr('Your first steps', 'خطواتك الأولى')}><ul className="space-y-2 text-body-sm">{data.employee.onboarding.map((s: Row, i: number) => <li key={i} dir="auto" className={cn('[overflow-wrap:anywhere]', s.done && 'text-carbon-500 line-through')}>{s.title}</li>)}</ul></Panel>}
            {data.payslips.length > 0 && <Panel title={tr('My payslips', 'قسائم راتبي')}><ul className="divide-y divide-carbon-100 text-body-sm">{data.payslips.map((p: Row) => <li key={p.id} className="flex items-center justify-between gap-2 py-2.5"><button type="button" className="rounded font-medium underline underline-offset-2" onClick={() => dialogs.open(tr('Payslip', 'قسيمة راتب'), <Payslip slip={p} name={data.employee.name} currency={currency} />)}>{month(p.month)}</button><b className="tabular-nums">{money(p.net, currency)}</b></li>)}</ul></Panel>}
            {data.appraisals.map((a: Row) => (
                <Panel key={a.id} title={`${tr('Review', 'تقييم')}: ${a.period}`} action={<KpiMark text={average(a.scores)} />}>
                    <dl className="space-y-3 text-body-sm">{SCORES.filter(([k]) => a.scores[k]).map(([k, n]) => <div key={k} className="flex justify-between gap-3"><dt className="text-carbon-500">{say(n)}</dt><dd className="tabular-nums">{a.scores[k]} / 5</dd></div>)}{([['good', tr('What went well', 'ما كان جيدًا')], ['improve', tr('What to improve', 'ما يحتاج تحسينًا')], ['goals', tr('Goals for the next period', 'أهداف الفترة القادمة')]] as const).map(([k, n]) => a[k] && <div key={k}><dt className="text-carbon-500">{n}</dt><dd dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{a[k]}</dd></div>)}</dl>
                </Panel>
            ))}
        </>
    );
}
const KpiMark = ({ text }: { text: string }) => <b className="font-display text-xl tabular-nums">{text}</b>;
