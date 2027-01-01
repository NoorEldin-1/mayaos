'use client';

/** Projects with their hours, the week as a sheet, and tasks as a board. */
import { DateInput, Select } from '@components/Controls';
import { FileText, MessageSquare } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { router } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Badge, Empty, Form, inputClass, isoToday, Loading, Option, patch, post, Records, Row, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';
import { ProjectDials } from '@/scenes/time';
import { stepsDone } from './steps';

const STATE: readonly Option[] = [['active', ['Active', 'نشط']], ['done', ['Finished', 'منتهٍ']]];

export function Projects() {
    const { tr, money, num, label } = useWords();
    const admin = useIsAdmin();
    const { busy, run } = useRun();
    const { data, reload } = useApi<Row>(admin ? '/api/time/projects' : null);
    const of = (r: Row): Row => data?.projects.find((p: Row) => p.id === r.id) ?? { hours: 0, percent: null, open_hours: 0, open_value: 0 };
    return (
        <Records
            resource="projects" write={admin} add={['Add a project', 'إضافة مشروع']} onChanged={reload}
            scene={admin ? {
                id: 'projects', label: ['how full each project is', 'نسبة امتلاء كل مشروع'], eyebrow: ['Project', 'المشروع'],
                item: (r) => {
                    const p = of(r);
                    const over = p.percent !== null && p.percent > 100;
                    return {
                        id: r.id, title: r.name, status: over ? tr('Over the hours', 'تجاوز الساعات') : label(STATE, r.status), tone: over ? 'bad' : p.percent !== null && p.percent >= 80 ? 'warn' : r.status === 'active' ? 'good' : 'neutral', note: r.notes,
                        facts: [[tr('Worked', 'ساعات العمل'), `${num(p.hours, 1)} ${tr('h', 'س')}`], [tr('Agreed', 'المتفق عليه'), r.budget_hours ? `${num(Number(r.budget_hours), 1)} ${tr('h', 'س')}` : null], [tr('Waits for an invoice', 'ينتظر الفوترة'), p.open_hours ? `${num(p.open_hours, 2)} ${tr('h', 'س')}${r.rate ? ` · ${money(p.open_value, data?.currency)}` : ''}` : null]],
                    };
                },
                draw: ({ items, rows, picked, onPick }) => <ProjectDials items={items} picked={picked} onPick={onPick} shares={rows.map((r) => ({ percent: of(r).percent, text: r.budget_hours ? tr(`${num(of(r).hours, 1)} of ${num(Number(r.budget_hours), 1)} h`, `${num(of(r).hours, 1)} من ${num(Number(r.budget_hours), 1)} س`) : `${num(of(r).hours, 1)} ${tr('h', 'س')}` }))} />,
            } : undefined}
            empty={['No projects yet. Give one a number of hours and an hourly price; the timer fills it, and an invoice takes the hours.', 'لا توجد مشاريع بعد. حدد لكل مشروع عدد ساعاته وسعر الساعة، فيملؤه المؤقت وتُحسب ساعاته في فاتورة.']}
            fields={[
                { name: 'name', label: ['Project name', 'اسم المشروع'], required: true, hint: ['Hours with this name on the timer are counted here.', 'تُحسب هنا ساعات المؤقت المسجلة بهذا الاسم.'] },
                { name: 'contact_id', label: ['Customer', 'العميل'], type: 'ref', from: 'contacts' },
                { name: 'budget_hours', label: ['Hours agreed', 'الساعات المتفق عليها'], type: 'number', half: true }, { name: 'rate', label: ['Price of an hour', 'سعر الساعة'], type: 'number', half: true },
                { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: STATE }, { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 },
            ]}
            filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATE }]}
            columns={[
                { key: 'name', label: ['Project', 'المشروع'] },
                ...(admin ? [
                    { key: 'hours', label: ['Hours', 'الساعات'] as const, render: (r: Row) => {
                        const p = of(r);
                        return <span className="flex items-center gap-2 tabular-nums">{p.percent !== null && <span className="h-2 w-20 overflow-hidden rounded-full bg-carbon-100 sm:w-32"><span className={cn('block h-2 rounded-full', p.percent > 100 ? 'bg-error' : 'bg-carbon-700')} style={{ width: `${Math.min(100, p.percent)}%` }} /></span>}{num(p.hours, 2)}{r.budget_hours ? ` / ${num(r.budget_hours, 2)}` : ''}</span>;
                    } },
                    { key: 'open', label: ['Not invoiced', 'لم يُفوتر'] as const, end: true, render: (r: Row) => (of(r).open_hours ? `${num(of(r).open_hours, 2)} ${tr('h', 'س')}${r.rate ? ` · ${money(of(r).open_value, data?.currency)}` : ''}` : '—') },
                ] : []),
                { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={r.status === 'active' ? 'good' : 'neutral'}>{label(STATE, r.status)}</Badge> },
            ]}
            actions={(r) => admin && of(r).open_hours > 0 && <Button size="sm" variant="secondary" loading={busy === r.id} onClick={() => void run(r.id, () => post(`/api/time/projects/${r.id}/invoice`)).then((x) => x && router.visit('/finance#invoices'))}><FileText size={14} />{tr('Invoice the hours', 'فوترة الساعات')}</Button>}
        />
    );
}

const dayOf = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The same entries as the timer, one line for each project (and person, for admins). */
export function Timesheet() {
    const { tr, hours, day, lang } = useWords();
    const admin = useIsAdmin();
    const [back, setBack] = useState(0);
    const from = isoToday(-new Date().getDay() - back * 7);
    const { data, error, reload } = useApi<Row>(`/api/time/entries?from=${from}&to=${plus(from, 6)}`);
    const days = Array.from({ length: 7 }, (_, i) => plus(from, i));
    const weekday = (d: string) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(d));
    const lines = new Map<string, { person: string; project: string; days: Record<string, number> }>();
    for (const e of data?.entries ?? []) {
        if (e.minutes === null) continue;
        const key = `${admin ? e.user_name : ''}|${e.project ?? ''}`;
        const line: { person: string; project: string; days: Record<string, number> } = lines.get(key) ?? { person: e.user_name, project: e.project ?? tr('No project', 'بلا مشروع'), days: {} };
        line.days[dayOf(e.started_at)] = (line.days[dayOf(e.started_at)] ?? 0) + e.minutes;
        lines.set(key, line);
    }
    const rows = [...lines.values()].sort((a, b) => a.person.localeCompare(b.person) || a.project.localeCompare(b.project));
    const sum = (list: number[]) => list.reduce((s, n) => s + n, 0);
    const cell = 'px-2 py-2.5 text-center tabular-nums';
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => setBack(back + 1)}>{tr('Previous week', 'الأسبوع السابق')}</Button>
                <span className="text-body-sm font-medium tabular-nums">{day(from)} – {day(days[6])}</span>
                <Button variant="secondary" size="sm" disabled={!back} onClick={() => setBack(back - 1)}>{tr('Next week', 'الأسبوع التالي')}</Button>
            </div>
            {!data ? <Loading error={error} reload={reload} /> : !rows.length ? <Empty text={tr('No finished hours in this week.', 'لا توجد ساعات مسجلة في هذا الأسبوع.')} /> : (
                <div className="relative overflow-x-auto rounded-2xl border border-carbon-200 bg-card">
                    <table className="w-full min-w-[720px] text-xs">
                        <thead><tr className="border-b border-carbon-100 text-carbon-500"><th scope="col" className="px-4 py-3 text-start font-medium">{tr('Project', 'المشروع')}</th>{days.map((d) => <th key={d} scope="col" className={cn(cell, 'font-medium')}>{weekday(d)}</th>)}<th scope="col" className={cn(cell, 'font-medium')}>{tr('Total', 'الإجمالي')}</th></tr></thead>
                        <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-carbon-100"><th scope="row" className="max-w-52 px-4 py-2.5 text-start text-body-sm font-medium"><span dir="auto" className="[overflow-wrap:anywhere]">{r.project}</span>{admin && <span dir="auto" className="block text-xs font-normal text-carbon-500">{r.person}</span>}</th>{days.map((d) => <td key={d} className={cell}>{r.days[d] ? hours(r.days[d]) : ''}</td>)}<td className={cn(cell, 'font-semibold')}>{hours(sum(Object.values(r.days)))}</td></tr>)}</tbody>
                        <tfoot><tr><th scope="row" className="px-4 py-3 text-start font-semibold">{tr('Total', 'الإجمالي')}</th>{days.map((d) => <td key={d} className={cn(cell, 'font-semibold')}>{sum(rows.map((r) => r.days[d] ?? 0)) ? hours(sum(rows.map((r) => r.days[d] ?? 0))) : ''}</td>)}<td className={cn(cell, 'font-bold')}>{hours(sum(rows.flatMap((r) => Object.values(r.days))))}</td></tr></tfoot>
                    </table>
                </div>
            )}
        </div>
    );
}

export function Board({ status, people, onOpen }: { status: readonly Option[]; people: Row[]; onOpen: (task: Row, reload: () => void) => void }) {
    const { say, tr, moment, num } = useWords();
    const { data, error, reload } = useApi<Row>('/api/records/tasks?all=1');
    const { run } = useRun();
    const [over, setOver] = useState('');
    if (!data) return <Loading error={error} reload={reload} />;
    const move = (id: string, to: string) => void run(id, () => patch(`/api/records/tasks/${id}`, { status: to })).then(reload);
    return (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
            {status.map(([key, name]) => {
                const rows: Row[] = data.data.filter((t: Row) => t.status === key);
                return (
                    <section key={key} aria-label={say(name)} onDragOver={(e) => { e.preventDefault(); setOver(key); }} onDragLeave={() => setOver('')} onDrop={(e) => { setOver(''); const id = e.dataTransfer.getData('text/plain'); if (data.data.some((t: Row) => t.id === id && t.status !== key)) move(id, key); }} className={cn('rounded-2xl bg-carbon-50 p-3', over === key && 'ring-2 ring-ring/40')}>
                        <h2 className="mb-3 flex justify-between px-1 text-body-sm font-semibold"><span>{say(name)}</span><span className="tabular-nums text-carbon-500">{num(rows.length)}</span></h2>
                        <ul className="space-y-2">
                            {(key === 'done' ? rows.slice(0, 20) : rows).map((t) => (
                                <li key={t.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', t.id)} className="rounded-xl border border-carbon-200 bg-card p-3 text-body-sm">
                                    <button type="button" dir="auto" onClick={() => onOpen(t, reload)} className="block w-full rounded text-start font-medium [overflow-wrap:anywhere] hover:underline">{t.title}</button>
                                    <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-carbon-500">{t.due_at && <span className={cn(t.status !== 'done' && new Date(t.due_at) < new Date() && 'font-semibold text-error')}>{moment(t.due_at)}</span>}{t.assignee_id && <span dir="auto">{people.find((m) => m.user.id === t.assignee_id)?.user.name}</span>}{t.checklist.length > 0 && <span className="tabular-nums">{stepsDone(t.checklist)}</span>}</p>
                                    <Select aria-label={`${tr('Move', 'نقل')} ${t.title}`} value={t.status} onChange={(e) => move(t.id, e.target.value)} className="mt-2 h-8 rounded-lg border border-carbon-200 bg-card px-2 text-xs">{status.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>
                                </li>
                            ))}
                        </ul>
                    </section>
                );
            })}
        </div>
    );
}

export function CommentsButton({ task, people }: { task: Row; people: Row[] }) {
    const { tr } = useWords();
    const dialogs = useDialogs();
    return <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Comments on', 'تعليقات')} ${task.title}`} onClick={() => dialogs.open(task.title, <Comments id={task.id} people={people} />)}><MessageSquare size={15} /></Button>;
}

function Comments({ id, people }: { id: string; people: Row[] }) {
    const { tr, moment } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/records/comments?all=1&task_id=${id}`);
    const [turn, setTurn] = useState(0);
    if (!data) return <Loading error={error} reload={reload} />;
    return (
        <div className="space-y-4">
            {!data.data.length ? <p className="text-body-sm text-carbon-500">{tr('No comments yet.', 'لا توجد تعليقات بعد.')}</p> : <ul className="max-h-72 space-y-3 overflow-y-auto text-body-sm">{data.data.map((c: Row) => <li key={c.id}><p className="text-xs text-carbon-500"><b dir="auto">{people.find((m) => m.user.id === c.user_id)?.user.name ?? '—'}</b> · {moment(c.created_at)}</p><p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{c.body}</p></li>)}</ul>}
            <Form key={turn} submit={tr('Add comment', 'إضافة تعليق')} fields={[{ name: 'body', label: ['Comment', 'تعليق'], type: 'textarea', rows: 3, required: true }]} save={(body) => post('/api/records/comments', { ...body, task_id: id })} onDone={() => { setTurn(turn + 1); reload(); }} />
        </div>
    );
}

export const monthInput = (value: string, onChange: (v: string) => void, name: string) => <DateInput type="month" aria-label={name} value={value} onChange={(e) => e.target.value && onChange(e.target.value)} className={cn(inputClass, 'h-10 w-auto')} />;
