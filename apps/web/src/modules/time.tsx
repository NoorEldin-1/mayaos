'use client';

import { DateInput, Suggest } from '@components/Controls';
import { ChevronLeft, ChevronRight, Copy, Play, Plus, Square, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { DayScene, ShiftScene, TaskTrack } from '@/scenes/time';
import { useItems } from '@/scenes/rows';
import { Board, CommentsButton, Projects, Timesheet } from './projects';
import { Steps, stepsDone } from './steps';
import { Planner, time as engine } from './planner';
import { TimeCalendar } from './time-calendar';
import { CATEGORY, LoadButton, TimeHelp } from './time-help';
import { GiveToSeveral, TaskPeople } from './task-people';
import { team as hub } from './employees';
import { Badge, Bars, Empty, Field, inputClass, isoToday, Loading, Option, patch, post, Records, Row, Section, Tone, useApi, useDialogs, useIsAdmin, useIsManager, useRun, useWords } from './kit';

const STATUS: readonly Option[] = [['todo', ['To do', 'لم تبدأ']], ['doing', ['In progress', 'قيد التنفيذ']], ['done', ['Done', 'منتهية']], ['cancelled', ['Cancelled', 'ملغاة']]];
const PRIORITY: readonly Option[] = [['normal', ['Normal', 'عادية']], ['urgent', ['Urgent', 'عاجلة']], ['high', ['High', 'مرتفعة']], ['low', ['Low', 'منخفضة']]];
const REPEAT: readonly Option[] = [['', ['Never', 'بلا تكرار']], ['day', ['Every day', 'كل يوم']], ['week', ['Every week', 'كل أسبوع']], ['month', ['Every month', 'كل شهر']]];
const TASK: Field[] = [
    { name: 'title', label: ['Task', 'المهمة'], required: true },
    { name: 'due_at', label: ['Due', 'الموعد النهائي'], type: 'moment', half: true },
    { name: 'assignee_id', label: ['Assigned to', 'مسندة إلى'], type: 'member', half: true },
    { name: 'priority', label: ['Priority', 'الأولوية'], type: 'select', options: PRIORITY, half: true },
    { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: STATUS, half: true },
    { name: 'project_id', label: ['Project', 'المشروع'], type: 'ref', from: 'projects', half: true },
    { name: 'repeat', label: ['Repeats', 'التكرار'], type: 'select', options: REPEAT, half: true },
    { name: 'checklist', label: ['Steps', 'الخطوات'], type: 'custom', render: (v, set) => <Steps value={v} onChange={set} /> },
    { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea' },
];

function Clock({ since }: { since: string }) {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        const tick = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(tick);
    }, []);
    const s = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
    return <span dir="ltr" className="font-display text-3xl font-bold tabular-nums">{[Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':')}</span>;
}

function Timer() {
    const { tr, clock, day, hours, num } = useWords();
    const admin = useIsAdmin();
    const manager = useIsManager();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const [from, setFrom] = useState(() => isoToday(-6));
    const [to, setTo] = useState(() => isoToday());
    const [text, setText] = useState('');
    const [project, setProject] = useState('');
    const current = useApi<Row>('/api/time/current');
    const list = useApi<Row>(`/api/time/entries?from=${from}&to=${to}`);
    const entry = current.data?.entry;
    const changed = () => { current.reload(); list.reload(); };
    const add = () =>
        dialogs.form(tr('Add time by hand', 'إضافة وقت يدويًا'), {
            fields: [
                { name: 'description', label: ['What did you work on?', 'على ماذا عملت؟'] }, { name: 'project', label: ['Project or client', 'المشروع أو العميل'] },
                { name: 'started_at', label: ['From', 'من'], type: 'moment', required: true, half: true }, { name: 'ended_at', label: ['To', 'إلى'], type: 'moment', required: true, half: true },
                { name: 'billable', label: ['Charged to a client', 'محسوب على عميل'], type: 'switch' },
            ],
            save: (body) => post('/api/time/entries', body), onDone: changed,
        });
    const length = () =>
        dialogs.form(tr('Log time by its length', 'تسجيل وقت بالمدة'), {
            fields: [
                { name: 'hours', label: ['Hours', 'عدد الساعات'], type: 'number', required: true, half: true, step: '0.25' }, { name: 'entry_date', label: ['Day', 'اليوم'], type: 'date', required: true, half: true },
                { name: 'category', label: ['Kind', 'النوع'], type: 'select', options: CATEGORY, half: true },
                ...(manager ? [{ name: 'employee_id', label: ['Whose hours, if not yours', 'لمن الساعات إن لم تكن لك'], type: 'ref', from: 'employees', half: true } as Field] : []),
                { name: 'note', label: ['What did you work on?', 'على ماذا عملت؟'] },
            ],
            initial: { entry_date: isoToday() }, save: (body) => engine('log_time', body), onDone: changed,
        });
    const span = (e: Row) => `${clock(e.started_at)}${e.ended_at ? ` – ${clock(e.ended_at)}` : ''}`;
    return (
        <div className="space-y-5">
            <Panel>
                {entry ? (
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0"><p dir="auto" className="truncate text-body font-medium">{entry.description || tr('Working', 'عمل جارٍ')}</p>{entry.project && <p dir="auto" className="text-body-sm text-carbon-500">{entry.project}</p>}</div>
                        <div className="flex items-center gap-4"><Clock since={entry.started_at} /><Button variant="danger" loading={busy === 'stop'} onClick={() => void run('stop', () => post('/api/time/stop')).then(changed)}><Square size={14} />{tr('Stop', 'إيقاف')}</Button></div>
                    </div>
                ) : (
                    <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void run('start', () => post('/api/time/start', { description: text || null, project: project || null })).then(changed); }}>
                        <input dir="auto" value={text} onChange={(e) => setText(e.target.value)} aria-label={tr('What are you working on?', 'على ماذا تعمل الآن؟')} placeholder={tr('What are you working on?', 'على ماذا تعمل الآن؟')} className={cn(inputClass, 'h-10 flex-[2] basis-56')} />
                        <Suggest dir="auto" value={project} onChange={(e) => setProject(e.target.value)} offers={(current.data?.projects ?? []).map((p: Row) => ({ value: p.name }))} aria-label={tr('Project or client', 'المشروع أو العميل')} placeholder={tr('Project or client', 'المشروع أو العميل')} className={cn(inputClass, 'h-10 flex-1 basis-36')} />
                        <Button type="submit" loading={busy === 'start'}><Play size={14} />{tr('Start', 'ابدأ')}</Button>
                    </form>
                )}
            </Panel>
            <DayScene entries={list.data?.entries ?? []} names={admin && (list.data?.by_person.length ?? 0) > 1}><div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2 text-body-sm text-carbon-600">
                <label className="flex items-center gap-2">{tr('From', 'من')}<DateInput type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className={cn(inputClass, 'h-10 w-auto')} /></label>
                <label className="flex items-center gap-2">{tr('To', 'إلى')}<DateInput type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} className={cn(inputClass, 'h-10 w-auto')} /></label>
                <span className="flex flex-wrap gap-2 sm:ms-auto">{manager && <LoadButton />}<Button variant="secondary" onClick={length}>{tr('Log hours', 'تسجيل ساعات')}</Button><Button variant="secondary" onClick={add}><Plus size={16} />{tr('Add by hand', 'إضافة يدوية')}</Button></span>
            </div>
            {!list.data ? <Loading error={list.error} reload={list.reload} /> : !list.data.entries.length ? <Empty text={tr('No time in these days. Start the timer when you begin working.', 'لا يوجد وقت مسجل في هذه الأيام. شغّل المؤقت عند بدء العمل.')} /> : (
                <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                    <Panel className="lg:col-span-2" title={tr('Entries', 'التسجيلات')}>
                        <ul className="divide-y divide-carbon-100 text-body-sm">
                            {list.data.entries.map((e: Row) => (
                                <li key={e.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                                    <div className="min-w-0"><p dir="auto" className="font-medium [overflow-wrap:anywhere]">{e.description || '—'}{e.project && <span className="font-normal text-carbon-500"> · {e.project}</span>}</p><p className="text-xs text-carbon-500">{admin && `${e.user_name} · `}{day(e.started_at)} · {span(e)}</p></div>
                                    <span className="flex shrink-0 items-center gap-1">{e.billable && <Badge>{tr('Billable', 'محسوب')}</Badge>}<b className="tabular-nums">{e.minutes === null ? '…' : hours(e.minutes)}</b><Button size="sm" variant="ghost" className="px-2" aria-label={tr('Delete entry', 'حذف التسجيل')} onClick={() => dialogs.remove(`/api/time/entries/${e.id}`, e.description || span(e), changed)}><Trash2 size={14} /></Button></span>
                                </li>
                            ))}
                        </ul>
                    </Panel>
                    <div className="space-y-5">
                        <Panel title={tr('Hours by project', 'الساعات حسب المشروع')}><Bars rows={list.data.by_project.map((r: Row) => ({ name: r.name === '-' ? tr('No project', 'بلا مشروع') : r.name, value: r.minutes, text: hours(r.minutes) }))} empty="—" /><p className="mt-4 text-xs text-carbon-500">{tr('Charged to clients:', 'محسوب على العملاء:')} <b className="tabular-nums">{hours(list.data.billable_minutes)}</b></p></Panel>
                        {admin && <Panel title={tr('Hours by person', 'الساعات حسب الشخص')} sub={num(list.data.by_person.length) + tr(' people', ' أشخاص')}><Bars rows={list.data.by_person.map((r: Row) => ({ name: r.name, value: r.minutes, text: hours(r.minutes) }))} empty="—" /></Panel>}
                    </div>
                </div>
            )}
            </div></DayScene>
        </div>
    );
}

function Tasks() {
    const { tr, moment, label } = useWords();
    const { data: team } = useApi<Row>('/api/team');
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    const [board, setBoard] = useState(false);
    const people: Row[] = team?.members ?? [];
    const manager = useIsManager();
    const [staff, setStaff] = useState<Row[]>([]);
    // Everybody may see who has a task, also somebody who cannot sign in. A workspace without the HR section has nobody to show.
    useEffect(() => { hub('list_employees').then((r) => setStaff(r.employees.filter((e: Row) => e.status !== 'left')), () => undefined); }, []);
    const of = useItems();
    const nameOf = (r: Row): string | undefined => team?.members.find((m: Row) => m.user.id === r.assignee_id)?.user.name ?? staff.find((e) => e.employee_id === r.employee_id)?.name;
    const late = (r: Row) => !['done', 'cancelled'].includes(r.status) && r.due_at && new Date(r.due_at) < new Date();
    const TONE: Record<string, Tone> = { todo: 'neutral', doing: 'info', done: 'good', cancelled: 'neutral' };
    const choice = (
        <div role="group" aria-label={tr('View', 'العرض')} className="mb-4 flex w-fit rounded-lg border border-carbon-200 p-0.5">{([[false, tr('List', 'قائمة')], [true, tr('Board', 'لوحة')]] as const).map(([value, name]) => <button key={name} type="button" aria-pressed={board === value} onClick={() => setBoard(value)} className={cn('h-8 rounded-md px-3 text-sm font-medium', board === value ? 'bg-carbon-900 text-carbon-0' : 'text-carbon-600')}>{name}</button>)}</div>
    );
    const edit = (task: Row, reload: () => void) => dialogs.form(tr('Edit', 'تعديل'), { fields: TASK, initial: task, keepEmpty: true, save: (body) => patch(`/api/records/tasks/${task.id}`, { ...body, checklist: body.checklist ?? [] }), onDone: reload });
    if (board) return <>{choice}<Board status={STATUS.slice(0, 3)} people={people} onOpen={edit} /></>;
    return (
        <>
        {choice}
        <Records
            resource="tasks" fields={TASK} add={['Add a task', 'إضافة مهمة']}
            scene={{
                id: 'tasks', label: ['tasks by when they are due', 'المهام حسب موعدها'], eyebrow: ['Task', 'المهمة'],
                item: (r) => ({ ...of.tasks(r), owner: nameOf(r), facts: [[tr('Due', 'الموعد'), r.due_at && moment(r.due_at)], [tr('Priority', 'الأولوية'), label(PRIORITY, r.priority)], [tr('Steps', 'الخطوات'), r.checklist.length ? stepsDone(r.checklist) : null]], note: r.notes }),
                draw: (all) => <TaskTrack {...all} />,
            }}
            empty={['No tasks yet. Give one a deadline and its owner is reminded before it.', 'لا توجد مهام بعد. حدد موعدًا للمهمة وسيصل تذكير لصاحبها قبله.']}
            filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATUS }, { name: 'assignee_id', label: ['Person', 'الشخص'], options: (team?.members ?? []).map((m: Row) => [m.user.id, [m.user.name, m.user.name]] as const) }]}
            columns={[
                { key: 'title', label: ['Task', 'المهمة'], render: (r) => <span className={cn(['done', 'cancelled'].includes(r.status) && 'text-carbon-500 line-through')}>{r.title}{r.checklist.length > 0 && <span className="font-normal text-carbon-500"> · {stepsDone(r.checklist)}</span>}</span> },
                { key: 'assignee_id', label: ['Person', 'الشخص'], render: (r) => <span dir="auto">{team?.members.find((m: Row) => m.user.id === r.assignee_id)?.user.name ?? staff.find((e) => e.employee_id === r.employee_id)?.name ?? '—'}</span> },
                { key: 'due_at', label: ['Due', 'الموعد'], render: (r) => <span className="inline-flex flex-wrap items-center gap-2">{moment(r.due_at)}{late(r) && <Badge tone="bad">{tr('Late', 'متأخرة')}</Badge>}</span> },
                { key: 'priority', label: ['Priority', 'الأولوية'], render: (r) => (r.priority === 'high' || r.priority === 'urgent' ? <Badge tone={r.priority === 'urgent' ? 'bad' : 'warn'}>{label(PRIORITY, r.priority)}</Badge> : label(PRIORITY, r.priority)) },
                { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={TONE[r.status]}>{label(STATUS, r.status)}</Badge> },
            ]}
            toolbar={(reload) => <><TimeHelp onAdded={reload} />{manager && <GiveToSeveral staff={staff} priorities={PRIORITY} onDone={reload} />}</>}
            actions={(r, reload) => <>{manager && <TaskPeople task={r} staff={staff} reload={reload} />}<CommentsButton task={r} people={people} />{!['done', 'cancelled'].includes(r.status) && <Button size="sm" variant="secondary" loading={busy === r.id} onClick={() => void run(r.id, () => patch(`/api/records/tasks/${r.id}`, { status: 'done' })).then(reload)}>{tr('Done', 'تمت')}</Button>}</>}
        />
        </>
    );
}

const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const localDay = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function Shifts() {
    const { tr, clock, day, lang } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    // The week starts on Sunday, the first working day in most of the region.
    const [from, setFrom] = useState(() => isoToday(-new Date().getDay()));
    const { data, error, reload } = useApi<Row>(`/api/time/shifts?from=${from}`);
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.employees.length) return <Empty text={tr('Add employees in HR & Team first, then plan their week here.', 'أضف الموظفين في قسم الموارد البشرية أولًا، ثم خطط أسبوعهم هنا.')} />;
    const days = Array.from({ length: 7 }, (_, i) => plus(from, i));
    const fields: Field[] = [
        { name: 'employee_id', label: ['Employee', 'الموظف'], type: 'ref', from: 'employees', required: true },
        { name: 'starts_at', label: ['Starts', 'البداية'], type: 'moment', required: true, half: true }, { name: 'ends_at', label: ['Ends', 'النهاية'], type: 'moment', required: true, half: true },
        { name: 'note', label: ['Note', 'ملاحظة'] },
    ];
    const edit = (shift?: Row, employee?: string, date?: string) =>
        dialogs.form(shift ? tr('Edit shift', 'تعديل الوردية') : tr('Add a shift', 'إضافة وردية'), {
            fields, initial: shift ?? { employee_id: employee, starts_at: `${date ?? isoToday()}T09:00`, ends_at: `${date ?? isoToday()}T17:00` }, keepEmpty: Boolean(shift),
            save: (body) => (shift ? patch(`/api/records/shifts/${shift.id}`, body) : post('/api/records/shifts', body)), onDone: reload,
            children: shift && <Button type="button" variant="ghost" size="sm" onClick={() => dialogs.remove(`/api/records/shifts/${shift.id}`, tr('this shift', 'هذه الوردية'), reload)}><Trash2 size={14} />{tr('Delete this shift', 'حذف هذه الوردية')}</Button>,
        });
    const weekday = (d: string) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(d));
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" className="px-3" aria-label={tr('Previous week', 'الأسبوع السابق')} onClick={() => setFrom(plus(from, -7))}><ChevronLeft size={16} className="rtl:-scale-x-100" /></Button>
                <span className="text-body-sm font-medium tabular-nums">{day(from)} – {day(days[6])}</span>
                <Button variant="secondary" className="px-3" aria-label={tr('Next week', 'الأسبوع التالي')} onClick={() => setFrom(plus(from, 7))}><ChevronRight size={16} className="rtl:-scale-x-100" /></Button>
                {admin && <Button variant="secondary" className="ms-auto" loading={busy === 'copy'} onClick={() => void run('copy', () => post<Row>('/api/time/shifts/copy', { from: new Date(`${from}T00:00`).toISOString() })).then((r) => { if (r) { notice(tr(`${r.copied} shifts copied, ${r.skipped} left out.`, `نُسخت ${r.copied} وردية، وتُركت ${r.skipped}.`)); reload(); } })}><Copy size={16} />{tr('Copy last week', 'نسخ الأسبوع الماضي')}</Button>}
                {admin && <Button onClick={() => edit()}><Plus size={16} />{tr('Add a shift', 'إضافة وردية')}</Button>}
            </div>
            <ShiftScene data={data} from={from} onOpen={admin ? edit : undefined}>
            <div className="relative overflow-x-auto rounded-2xl border border-carbon-200 bg-card">
                <table className="w-full min-w-[760px] table-fixed text-xs">
                    <thead><tr className="border-b border-carbon-100 text-carbon-500"><th scope="col" className="w-36 px-3 py-3 text-start font-medium">{tr('Employee', 'الموظف')}</th>{days.map((d) => <th key={d} scope="col" className={cn('px-1 py-3 text-center font-medium', d === isoToday() && 'font-bold text-carbon-900')}>{weekday(d)}</th>)}</tr></thead>
                    <tbody>
                        {data.employees.map((e: Row) => (
                            <tr key={e.id} className="border-b border-carbon-100 last:border-0">
                                <th scope="row" className="px-3 py-2 text-start font-medium"><span dir="auto" className="block truncate text-body-sm">{e.name}</span><span dir="auto" className="block truncate font-normal text-carbon-500">{e.job_title}</span></th>
                                {days.map((d) => {
                                    const off = data.leaves.some((l: Row) => l.employee_id === e.id && l.from_date.slice(0, 10) <= d && l.to_date.slice(0, 10) >= d);
                                    const inside = data.shifts.filter((s: Row) => s.employee_id === e.id && localDay(s.starts_at) === d);
                                    return (
                                        <td key={d} className="space-y-1 p-1 text-center align-middle">
                                            {off && <Badge tone="warn">{tr('Leave', 'إجازة')}</Badge>}
                                            {inside.map((s: Row) => <button key={s.id} type="button" disabled={!admin} title={s.note ?? undefined} onClick={() => edit(s)} className="block w-full rounded-md bg-carbon-100 px-1 py-1.5 font-medium tabular-nums text-carbon-800 enabled:hover:bg-carbon-200">{clock(s.starts_at)}<br />{clock(s.ends_at)}</button>)}
                                            {admin && !off && !inside.length && <button type="button" aria-label={`${tr('Add a shift for', 'إضافة وردية لـ')} ${e.name}, ${weekday(d)}`} onClick={() => edit(undefined, e.id, d)} className="mx-auto flex size-8 items-center justify-center rounded-md text-carbon-400 hover:bg-carbon-100 hover:text-carbon-900"><Plus size={14} /></button>}
                                        </td>
                                    );
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            </ShiftScene>
        </div>
    );
}

export default function Time() {
    return (
        <Section module="time" wide={['timer', 'tasks', 'shifts', 'projects']} tabs={[{ key: 'timer', label: ['Timer', 'المؤقت'] }, { key: 'tasks', label: ['Tasks', 'المهام'] }, { key: 'calendar', label: ['Calendar', 'التقويم'] }, { key: 'planner', label: ['Planner', 'المخطط'], admin: true }, { key: 'shifts', label: ['Shifts', 'الورديات'] }, { key: 'projects', label: ['Projects', 'المشاريع'] }, { key: 'timesheet', label: ['Week sheet', 'كشف الأسبوع'] }]}>
            {(tab) => <>{tab === 'timer' && <Timer />}{tab === 'tasks' && <Tasks />}{tab === 'calendar' && <TimeCalendar priorities={PRIORITY} statuses={STATUS} />}{tab === 'planner' && <Planner />}{tab === 'shifts' && <Shifts />}{tab === 'projects' && <Projects />}{tab === 'timesheet' && <Timesheet />}</>}
        </Section>
    );
}
