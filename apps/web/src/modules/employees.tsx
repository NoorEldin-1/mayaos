'use client';

/** The people of the team: their files, their logins, and what the AI sees in the numbers. */
import { Check, TextArea } from '@components/Controls';
import { AlertTriangle, Banknote, CalendarOff, Check as Tick, Copy, KeyRound, ListPlus, LucideIcon, MessagesSquare, Scale, Shuffle, Sparkles, Trash2, Upload, UserCheck, Users } from 'lucide-react';
import axios from 'axios';
import { useMemo, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { accessFor } from '@shared/people';
import { oneOf, plain, readSheet } from '@shared/sheet';
import { readCsv } from './csv';
import { Badge, Bars, Field, inputClass, Option, patch, post, Records, Row, Tone, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';
import { TeamScene } from '@/scenes/people';
import { useItems } from '@/scenes/rows';
import { aiNote } from './leads';
import { Steps, stepsDone } from './steps';
import { MEANING } from './team';

export const team = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/operations-hub/run', { action, input });
const hr = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/hr/run', { action, input });

const JOBS: readonly Option[] = [['agent', ['Agent', 'موظف']], ['lead', ['Team lead', 'قائد فريق']], ['manager', ['Manager', 'مدير']], ['admin', ['Admin', 'مسؤول']]];
const STATUS: readonly Option[] = [['active', ['Active', 'نشط']], ['on_leave', ['On leave', 'في إجازة']], ['remote', ['Works remotely', 'يعمل عن بُعد']], ['left', ['Left', 'ترك العمل']]];
const STATUS_TONE: Record<string, Tone> = { active: 'good', on_leave: 'warn', remote: 'info', left: 'neutral' };
/** A lead does more, and may do no more here than an agent. */
const ACCESS: readonly Option[] = JOBS.filter(([v]) => v !== 'lead');
const ROLE_OF: Record<string, string> = { USER: 'agent', MANAGER: 'manager', ADMIN: 'admin' };
const STORED: Record<string, string> = { agent: 'USER', manager: 'MANAGER', admin: 'ADMIN' };

const EMPLOYEE: (Field & { admin?: boolean })[] = [
    { name: 'name', label: ['Name', 'الاسم'], required: true, half: true },
    { name: 'job_title', label: ['Job title', 'المسمى الوظيفي'], half: true },
    { name: 'department', label: ['Department', 'القسم'], half: true },
    { name: 'employee_role', label: ['Place in the team', 'الموقع في الفريق'], type: 'select', options: JOBS, half: true },
    { name: 'start_date', label: ['Start date', 'تاريخ البدء'], type: 'date', half: true },
    { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', half: true },
    { name: 'phone', label: ['Phone', 'الهاتف'], type: 'tel', half: true },
    { name: 'salary', label: ['Monthly salary', 'الراتب الشهري'], type: 'number', half: true, admin: true },
    { name: 'leave_days', label: ['Annual leave days', 'أيام الإجازة السنوية'], type: 'number', step: '1', half: true, required: true, admin: true },
    { name: 'user_id', label: ['MayaOS account', 'حساب MayaOS'], type: 'member', half: true, hint: ['Lets them ask for leave themselves.', 'يتيح له طلب الإجازة بنفسه.'], admin: true },
    { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: STATUS, half: true },
    { name: 'onboarding', label: ['First steps', 'خطوات البداية'], type: 'custom', render: (v, set) => <FirstSteps value={v} onChange={set} /> },
];
const LOGIN: Field[] = [
    { name: 'grant_access', label: ['Give them a login', 'إعطاؤه حساب دخول'], type: 'switch', hint: ['Needs an email. The first password is shown once.', 'يحتاج إلى بريد إلكتروني. تظهر كلمة المرور الأولى مرة واحدة.'] },
    { name: 'access_role', label: ['What they may do', 'الصلاحية'], type: 'select', options: ACCESS, half: true, when: (all) => Boolean(all.grant_access) },
];

/** What a new person needs in the first days. The list can be kept for everyone who comes after. */
function FirstSteps({ value, onChange }: { value: Row[] | ''; onChange: (steps: Row[]) => void }) {
    const { tr } = useWords();
    const admin = useIsAdmin();
    const { busy, run } = useRun();
    const steps = (value || []).map((s) => s.title.trim()).filter(Boolean);
    return <><Steps value={value} onChange={onChange} />{admin && steps.length > 0 && <Button type="button" size="sm" variant="ghost" className="mt-2" loading={busy === 'keep'} onClick={() => void run('keep', () => post('/api/hr/onboarding/standard', { steps }), tr('New employees will start with this list.', 'سيبدأ الموظفون الجدد بهذه القائمة.'))}>{tr('Use this list for new employees', 'استخدام القائمة للموظفين الجدد')}</Button>}</>;
}

/* ── Logins ───────────────────────────────────────────────────────────── */

/** Shown once: only its hash is kept. */
function FirstPassword({ email, password }: { email: string; password: string }) {
    const { tr } = useWords();
    const { notice } = useRun();
    const copy = () => void navigator.clipboard.writeText(password).then(() => notice(tr('Copied.', 'تم النسخ.')), () => notice(tr('Copy it by hand.', 'انسخها يدويًا.'), false));
    return (
        <div className="space-y-4 text-body-sm">
            <p>{tr('Send these to them. The password is not shown again, so copy it now.', 'أرسل هذه البيانات إلى الموظف. لن تظهر كلمة المرور مرة أخرى، فانسخها الآن.')}</p>
            <dl className="space-y-3 rounded-xl border border-carbon-200 p-4">
                <div><dt className="text-xs text-carbon-500">{tr('Email', 'البريد الإلكتروني')}</dt><dd dir="ltr" className="font-medium [overflow-wrap:anywhere] rtl:text-right">{email}</dd></div>
                <div className="flex flex-wrap items-end justify-between gap-3"><div><dt className="text-xs text-carbon-500">{tr('First password', 'كلمة المرور الأولى')}</dt><dd dir="ltr" className="select-all font-mono text-base font-semibold">{password}</dd></div><Button size="sm" variant="secondary" onClick={copy}><Copy size={14} />{tr('Copy', 'نسخ')}</Button></div>
            </dl>
        </div>
    );
}

function useLogins(changed: () => void) {
    const { tr } = useWords();
    const dialogs = useDialogs();
    const { notice } = useRun();
    /** What became of the login that was asked for. */
    const show = (access: Row | null) => {
        if (!access) return;
        if (access.status !== 'ok') notice(tr('The employee was added, but without a login: ', 'أُضيف الموظف بدون حساب دخول: ') + say(tr, access), false);
        else if (access.password) dialogs.open(tr('The login is ready', 'حساب الدخول جاهز'), <FirstPassword email={access.email} password={access.password} />);
        else notice(tr('They can sign in with the account they already have.', 'يمكنه الدخول بحسابه الحالي.'));
    };
    const give = (e: Row, now?: Row) =>
        dialogs.form(tr(`Login of ${e.name}`, `حساب دخول ${e.name}`), {
            fields: [{ name: 'access_role', label: ['What they may do', 'الصلاحية'], type: 'select', options: ACCESS }], initial: { access_role: now?.access ? ROLE_OF[now.access] : accessFor(e.employee_role) },
            submit: now?.access ? tr('Save', 'حفظ') : tr('Give login', 'إعطاء الحساب'), save: (body) => post(`/api/hr/employees/${e.id}/access`, body), onDone: (r: Row) => { changed(); show(r); },
            children: (
                <>
                    <ul className="space-y-1 text-xs text-carbon-500">{ACCESS.map(([v, words]) => <li key={v}><b>{tr(...words)}</b>: {tr(...MEANING[STORED[v]])}</li>)}</ul>
                    {now?.access && <Button type="button" size="sm" variant="ghost" className="text-error" onClick={() => take(e)}>{tr('Take the login away', 'سحب حساب الدخول')}</Button>}
                </>
            ),
        });
    const take = (e: Row) => dialogs.confirm(tr('Take the login away', 'سحب حساب الدخول'), tr(`${e.name} will no longer reach this workspace. Their file and tasks stay.`, `لن يصل ${e.name} إلى مساحة العمل بعد الآن. يبقى ملفه ومهامه.`), tr('Take away', 'سحب'), () => axios.delete(`/api/hr/employees/${e.id}/access`), changed);
    return { give, show };
}
const say = (tr: (en: string, ar: string) => string, r: Row): string => (({
    EMPLOYEE_HAS_NO_EMAIL: tr('write their email first.', 'اكتب بريده الإلكتروني أولًا.'), SEAT_LIMIT_REACHED: tr('your plan has no free seat.', 'لا يوجد مقعد متاح في باقتك.'), ACCOUNT_TAKEN: tr('this account belongs to another employee.', 'هذا الحساب مرتبط بموظف آخر.'),
}) as Record<string, string>)[r.reason_code] ?? tr('try again from the key beside the name.', 'حاول مرة أخرى من زر المفتاح بجوار الاسم.');

/* ── A whole list ─────────────────────────────────────────────────────── */

const HEADERS: Record<string, string[]> = {
    name: ['name', 'employee', 'full name', 'employee name', 'الاسم', 'اسم الموظف', 'الموظف'], email: ['email', 'e-mail', 'mail', 'البريد', 'البريد الإلكتروني', 'الايميل'], phone: ['phone', 'mobile', 'tel', 'الهاتف', 'الموبايل', 'رقم الهاتف', 'الجوال'],
    job_title: ['job title', 'title', 'position', 'المسمى الوظيفي', 'المسمى', 'الوظيفة'], department: ['department', 'team', 'القسم', 'الإدارة'], employee_role: ['role', 'employee role', 'الدور', 'الموقع في الفريق'], status: ['status', 'الحالة'], external_id: ['external id', 'employee id', 'id', 'code', 'number', 'رقم الموظف', 'الكود'],
};
const words = (options: readonly Option[]) => Object.fromEntries(options.flatMap(([v, [en, ar]]) => [[plain(en), v], [plain(ar), v]]));
const ROLE_WORDS = { ...words(JOBS), employee: 'agent', staff: 'agent' };
const STATUS_WORDS = { ...words(STATUS), inactive: 'left' };
const WHY: Record<string, readonly [string, string]> = {
    name_required: ['The name is missing', 'الاسم ناقص'], invalid_email: ['The email is not valid', 'البريد الإلكتروني غير صحيح'], duplicate_email_in_batch: ['This email is twice in the list', 'البريد مكرر في القائمة'], invalid_role: ['Unknown role', 'دور غير معروف'],
    invalid_status: ['Unknown status', 'حالة غير معروفة'], duplicate_external_id_in_batch: ['This number is twice in the list', 'الرقم مكرر في القائمة'], too_long: ['A cell is too long', 'خانة أطول من المسموح'], not_an_object: ['This row cannot be read', 'لا يمكن قراءة هذا الصف'],
};

function peopleIn(text: string): Row[] {
    const { headers, rows } = readSheet(text);
    const field = (h: string) => Object.keys(HEADERS).find((f) => HEADERS[f].some((w) => plain(w) === plain(h)));
    const map = headers.map((h) => [h, field(h)] as const);
    // A list without a line of titles: only names, one on each line.
    if (!map.some(([, f]) => f === 'name')) return headers.length === 1 ? [headers[0], ...rows.map((r) => r[headers[0]])].map((name) => ({ name })) : [];
    return rows.map((r) => {
        const person: Row = {};
        for (const [h, f] of map) if (f && r[h] && person[f] === undefined) person[f] = f === 'employee_role' ? (oneOf(r[h], ['agent', 'lead', 'manager', 'admin'], ROLE_WORDS) ?? r[h]) : f === 'status' ? (oneOf(r[h], ['active', 'on_leave', 'remote', 'left'], STATUS_WORDS) ?? r[h]) : r[h];
        return person;
    });
}

function Several({ onDone }: { onDone: () => void }) {
    const { tr, num } = useWords();
    const { close } = useDialogs();
    const { busy, run, notice } = useRun();
    const [text, setText] = useState('');
    const [partial, setPartial] = useState(false);
    const [bad, setBad] = useState<Row[]>([]);
    const file = useRef<HTMLInputElement>(null);
    const people = useMemo(() => peopleIn(text), [text]);
    // The same list sent twice is one list; a corrected one is a new one.
    const key = useMemo(() => crypto.randomUUID(), [text, partial]); // eslint-disable-line react-hooks/exhaustive-deps
    const write = (value: string) => { setText(value); setBad([]); };
    const send = () => run('send', async () => {
        try {
            return await team('bulk_add_employees', { employees: people, mode: partial ? 'partial' : 'atomic', idempotency_key: key });
        } catch (e) {
            const rows = (e as { response?: { data?: Row } }).response?.data?.rows;
            if (rows) setBad(rows);
            throw e;
        }
    }).then((r) => {
        if (!r) return;
        onDone();
        notice(tr(`${r.inserted} added, ${r.updated} changed.`, `أُضيف ${r.inserted} وعُدّل ${r.updated}.`));
        if (r.errors.length) setBad(r.errors); else close();
    });
    return (
        <div className="space-y-4">
            <p className="text-body-sm text-carbon-600">{tr('Paste rows from a spreadsheet, or choose a CSV file. The first line names the columns: Name, Email, Phone, Job title, Department, Role, Status, ID. Only the name is needed.', 'ألصق صفوفًا من جدول بيانات أو اختر ملف CSV. السطر الأول لأسماء الأعمدة: الاسم، البريد، الهاتف، المسمى الوظيفي، القسم، الدور، الحالة، رقم الموظف. الاسم وحده مطلوب.')}</p>
            <TextArea dir="auto" rows={8} value={text} onChange={(e) => write(e.target.value)} aria-label={tr('People', 'الموظفون')} placeholder={tr('Name\tEmail\tJob title', 'الاسم\tالبريد\tالمسمى الوظيفي')} className={cn(inputClass, 'py-2 font-mono text-xs')} />
            <input ref={file} type="file" accept=".csv,text/csv,.txt" aria-label={tr('CSV file', 'ملف CSV')} className="sr-only" tabIndex={-1} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readCsv(f).then(write); }} />
            <label className="flex items-center gap-2 text-body-sm"><Check type="checkbox" checked={partial} onChange={(e) => setPartial(e.target.checked)} />{tr('Add the right rows even when others have a mistake', 'إضافة الصفوف الصحيحة حتى لو كان في غيرها خطأ')}</label>
            {bad.length > 0 && <div role="alert" className="max-h-48 overflow-y-auto rounded-lg bg-error-bg p-3 text-body-sm text-error"><p className="font-semibold">{tr('Correct these rows:', 'صحّح هذه الصفوف:')}</p><ul className="mt-1 space-y-0.5">{bad.map((b) => <li key={b.index}>{num(b.index + 1)}. <span dir="auto">{people[b.index]?.name ?? '—'}</span>: {tr(...(WHY[b.reason] ?? WHY.not_an_object))}</li>)}</ul></div>}
            {text.trim() && !people.length && <p className="text-body-sm text-error">{tr('No column is called Name.', 'لا يوجد عمود باسم "الاسم".')}</p>}
            <div className="flex flex-wrap items-center justify-between gap-2"><Button variant="secondary" onClick={() => file.current?.click()}><Upload size={16} />{tr('Choose a file', 'اختيار ملف')}</Button><Button disabled={!people.length} loading={busy === 'send'} onClick={() => void send()}>{people.length ? tr(`Add ${people.length} people`, `إضافة ${people.length} موظف`) : tr('Add', 'إضافة')}</Button></div>
        </div>
    );
}

/* ── What the AI sees ─────────────────────────────────────────────────── */

type Tool = 'insights' | 'workload' | 'optimize' | 'discussion';
const TOOLS: { key: Tool; icon: LucideIcon; label: readonly [string, string]; what: readonly [string, string] }[] = [
    { key: 'insights', icon: Sparkles, label: ['State of the team', 'حالة الفريق'], what: ['Reads the numbers of the team and says what stands out.', 'يقرأ أرقام الفريق ويوضح أهم ما فيها.'] },
    { key: 'workload', icon: Scale, label: ['Workload', 'توزيع العمل'], what: ['Counts the open tasks of each person and says who has too many.', 'يحسب المهام المفتوحة لكل شخص ويوضح من لديه أكثر من طاقته.'] },
    { key: 'optimize', icon: Shuffle, label: ['Share out tasks', 'إعادة التوزيع'], what: ['Suggests who should take which task. Nothing moves until you press.', 'يقترح من يأخذ كل مهمة. لا ينتقل شيء قبل موافقتك.'] },
    { key: 'discussion', icon: MessagesSquare, label: ['Sum up a talk', 'تلخيص نقاش'], what: ['Paste a review or a discussion and get its points and next steps.', 'ألصق تقييمًا أو نقاشًا لاستخراج نقاطه وخطواته.'] },
];
const MOOD: readonly Option[] = [['positive', ['Positive', 'إيجابي']], ['neutral', ['Neutral', 'محايد']], ['negative', ['Negative', 'سلبي']]];

const Points = ({ title, list }: { title: string; list?: string[] }) => !list?.length ? null : <div><h3 className="font-semibold">{title}</h3><ul dir="auto" className="mt-1 list-disc space-y-1 ps-5 text-carbon-700">{list.map((p, i) => <li key={i}>{p}</li>)}</ul></div>;

function Moves({ rows, unassigned, onDone }: { rows: Row[]; unassigned: number; onDone: () => void }) {
    const { tr, num } = useWords();
    const { busy, run } = useRun();
    const [done, setDone] = useState<number[]>([]);
    const move = (s: Row, i: number) => void run(String(i), () => team('update_task_assignment', { task_id: s.task_id, assignee_id: s.to_employee_id })).then((r) => { if (r) { setDone((all) => [...all, i]); onDone(); } });
    return (
        <>
            <p className="text-carbon-600">{tr(`${num(unassigned)} open tasks have nobody.`, `${num(unassigned)} مهمة مفتوحة بلا مسؤول.`)}</p>
            {rows.length > 0 && <ul className="divide-y divide-carbon-100">{rows.map((s, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0 flex-1 basis-52"><p dir="auto" className="font-medium">{s.task}</p><p dir="auto" className="text-xs text-carbon-500">{s.from || tr('Nobody', 'لا أحد')} {tr('→', '←')} {s.to}</p>{s.reason && <p dir="auto" className="mt-1 text-carbon-600">{s.reason}</p>}</div>
                    {done.includes(i) ? <Badge tone="good"><Tick size={12} />{tr('Given', 'أُسندت')}</Badge> : s.task_id && s.to_employee_id ? <Button size="sm" variant="secondary" loading={busy === String(i)} onClick={() => move(s, i)}>{tr('Give it', 'إسناد')}</Button> : null}</li>
            ))}</ul>}
        </>
    );
}

function TeamIntelligence({ onMoved }: { onMoved: () => void }) {
    const { tr, say, lang, num, label } = useWords();
    const { busy, run } = useRun();
    const [tool, setTool] = useState<Tool>('insights');
    const [text, setText] = useState('');
    const [results, setResults] = useState<Partial<Record<Tool, Row>>>({});
    const it = TOOLS.find((t) => t.key === tool)!;
    const r = results[tool];
    const ACTIONS: Record<Tool, string> = { insights: 'generate_insights', workload: 'analyze_workload', optimize: 'optimize_tasks', discussion: 'summarize_discussion' };
    const go = () => void run('tool', () => hr(ACTIONS[tool], { language: lang, ...(tool === 'discussion' ? { text } : {}) })).then((out) => out && setResults((all) => ({ ...all, [tool]: out })));
    return (
        <div className="space-y-5">
            <div role="group" aria-label={tr('Tools', 'الأدوات')} className="grid grid-cols-2 gap-2">
                {TOOLS.map((t) => <button key={t.key} type="button" aria-pressed={t.key === tool} disabled={busy !== null} onClick={() => setTool(t.key)} className={cn('flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-start text-body-sm', t.key === tool ? 'border-carbon-900 bg-carbon-50 font-semibold' : 'border-carbon-200 text-carbon-600 hover:bg-carbon-50')}><t.icon size={15} className="shrink-0" />{say(t.label)}</button>)}
            </div>
            <p className="text-body-sm text-carbon-600">{say(it.what)}</p>
            {tool === 'discussion' && <TextArea dir="auto" rows={6} maxLength={50_000} value={text} onChange={(e) => setText(e.target.value)} aria-label={tr('Discussion', 'النقاش')} className={cn(inputClass, 'py-2')} />}
            {r && (
                <div aria-live="polite" className="space-y-4 rounded-xl border border-carbon-200 p-4 text-body-sm">
                    {r.ai_failure && <p className="flex items-start gap-2 text-carbon-600"><AlertTriangle size={16} className="mt-0.5 shrink-0" />{aiNote(tr, r)}</p>}
                    {(r.summary || r.assessment) && <p dir="auto" className="text-carbon-800">{r.summary || r.assessment}</p>}
                    {tool === 'insights' && <><Points title={tr('What stands out', 'أهم الملاحظات')} list={r.insights} /><Points title={tr('Advice', 'توصيات')} list={r.recommendations} /></>}
                    {tool === 'workload' && (
                        <>
                            <Bars empty={tr('Nobody has open tasks.', 'لا توجد مهام مفتوحة لأحد.')} rows={r.workload.employees.slice(0, 12).map((e: Row) => ({ name: e.name, value: e.active_load, text: e.overdue ? tr(`${num(e.active_load)} · ${num(e.overdue)} late`, `${num(e.active_load)} · ${num(e.overdue)} متأخرة`) : num(e.active_load) }))} />
                            <Points title={tr('Too much', 'فوق الطاقة')} list={r.overloaded} /><Points title={tr('Has room', 'لديه متسع')} list={r.underloaded} /><Points title={tr('Advice', 'توصيات')} list={r.recommendations} />
                        </>
                    )}
                    {tool === 'optimize' && <Moves key={JSON.stringify(r.suggestions)} rows={r.suggestions} unassigned={r.unassigned_count} onDone={onMoved} />}
                    {tool === 'discussion' && !r.ai_failure && <><Badge tone={r.sentiment === 'positive' ? 'good' : r.sentiment === 'negative' ? 'bad' : 'neutral'}>{label(MOOD, r.sentiment)}</Badge><Points title={tr('Main points', 'النقاط الرئيسية')} list={r.key_points} /><Points title={tr('Next steps', 'الخطوات التالية')} list={r.action_items} /></>}
                </div>
            )}
            <Button loading={busy === 'tool'} disabled={tool === 'discussion' && !text.trim()} variant={r ? 'secondary' : 'primary'} onClick={go}>{r ? tr('Run again', 'تشغيل مرة أخرى') : tr('Run', 'تشغيل')}</Button>
        </div>
    );
}

/* ── The list ─────────────────────────────────────────────────────────── */

export function Employees({ currency, payroll }: { currency: string; payroll: () => void }) {
    const { tr, money, day, num, label, say: word } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { data, reload } = useApi<Row>('/api/hr/overview');
    const logins = useLogins(reload);
    const given = useRef<Row | null>(null);
    const [version, setVersion] = useState(0);
    const fields = EMPLOYEE.filter((f) => admin || !f.admin);
    const beside = (r: Row): Row | undefined => data?.people.find((p: Row) => p.id === r.id);
    const s = data?.snapshot;
    const of = useItems(currency);
    const again = () => { reload(); if (given.current) { logins.show(given.current); given.current = null; } };
    const fresh = () => { reload(); setVersion((v) => v + 1); };
    /** Open work cannot be left behind, so it asks who takes it. */
    const reassign = (e: Row, load: number, changed: () => void) =>
        dialogs.form(tr(`Delete ${e.name}`, `حذف ${e.name}`), {
            fields: [{ name: 'reassign_to', label: ['Who takes the open tasks', 'من يستلم المهام المفتوحة'], type: 'select', options: [['', ['Choose', 'اختر']], ...(data?.people ?? []).filter((p: Row) => p.id !== e.id).map((p: Row) => [p.id, [p.name, p.name]] as Option)], required: true }],
            submit: tr('Give them and delete', 'نقل المهام والحذف'), save: (body) => team('delete_employee', { employee_id: e.id, ...body }), onDone: changed,
            children: <p className="text-body-sm text-carbon-600">{tr(`${load} open tasks belong to this person. The file, leaves, payslips and login are deleted.`, `لدى هذا الموظف ${load} مهمة مفتوحة. سيُحذف ملفه وإجازاته وقسائمه وحساب دخوله.`)}</p>,
        });
    const bars = (counts: Row, options?: readonly Option[]) => Object.entries(counts as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => ({ name: options ? label(options, k) : k, value: v, text: num(v) }));
    const nothing = tr('Nothing to show yet.', 'لا يوجد ما يُعرض بعد.');
    return (
        <div className="space-y-5">
            {s?.headcount > 0 && (
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                    <KpiCard accent="neutral" icon={Users} label={tr('On the team', 'أفراد الفريق')} value={num(s.headcount)} />
                    <KpiCard accent="neutral" icon={CalendarOff} label={tr('Away today', 'غائبون اليوم')} value={num(s.on_leave)} hint={s.pending_leaves ? tr(`${s.pending_leaves} requests to decide`, `${s.pending_leaves} طلبات بانتظار القرار`) : undefined} />
                    <KpiCard accent="neutral" icon={UserCheck} label={tr('Attendance', 'الحضور')} value={s.attendance_avg === null ? '—' : `${num(s.attendance_avg, 1)}%`} hint={s.attendance_avg === null ? tr('Counted from planned shifts', 'يُحسب من الورديات المخططة') : tr('Last 30 days', 'آخر 30 يومًا')} />
                    <KpiCard accent={s.tasks_overdue ? 'warning' : 'neutral'} icon={AlertTriangle} label={tr('Late tasks', 'مهام متأخرة')} value={num(s.tasks_overdue)} hint={tr(`${s.tasks_open + s.tasks_in_progress} open`, `${s.tasks_open + s.tasks_in_progress} مفتوحة`)} />
                </div>
            )}
            <Records
                key={version} resource="employees" fields={fields} addFields={admin ? [...fields.filter((f) => f.name !== 'user_id'), ...LOGIN, fields.find((f) => f.name === 'user_id')!] : fields} defaults={admin ? { leave_days: 21 } : undefined} add={['Add an employee', 'إضافة موظف']} onChanged={again}
                save={async (body, row) => {
                    if (row) return patch(`/api/records/employees/${row.id}`, body);
                    const { access } = await post('/api/hr/employees', body);
                    given.current = access;
                }}
                remove={(r) => team('delete_employee', { employee_id: r.id })} canDelete={(r) => admin && !beside(r)?.active_load}
                scene={{
                    id: 'hr', label: ['the team, by department', 'الفريق حسب القسم'], eyebrow: ['Team member', 'من الفريق'],
                    item: (r) => {
                        const b = beside(r);
                        const it = of.employees(r);
                        return {
                            ...it, ...(r.status === 'active' && b?.away ? { status: word(STATUS[1][1]), tone: 'warn' as const } : {}),
                            facts: [...(it.facts ?? []), [tr('Open tasks', 'مهام مفتوحة'), b && num(b.active_load)], [tr('Leave used', 'الإجازة المستخدمة'), b && `${num(b.leave_used, 1)} / ${b.leave_total}`], [tr('Attendance', 'الحضور'), typeof b?.attendance_rate === 'number' ? `${num(b.attendance_rate)}%` : null]],
                        };
                    },
                    draw: (all) => <TeamScene {...all} />,
                }}
                empty={['No employees yet. Their leaves, shifts and salaries start from here.', 'لا يوجد موظفون بعد. من هنا تبدأ الإجازات والورديات والرواتب.']}
                filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATUS }, { name: 'employee_role', label: ['Place in the team', 'الموقع في الفريق'], options: JOBS }]}
                toolbar={() => (
                    <>
                        {admin && <Button variant="secondary" onClick={payroll}><Banknote size={16} />{tr('Salaries', 'الرواتب')}</Button>}
                        <Button variant="secondary" onClick={() => dialogs.open(tr('Team Intelligence', 'ذكاء الفريق'), <TeamIntelligence onMoved={reload} />, true)}><Sparkles size={16} />{tr('Team Intelligence', 'ذكاء الفريق')}</Button>
                        <Button variant="secondary" onClick={() => dialogs.open(tr('Add several people', 'إضافة عدة موظفين'), <Several onDone={fresh} />, true)}><ListPlus size={16} />{tr('Add several', 'إضافة عدة موظفين')}</Button>
                    </>
                )}
                columns={[
                    { key: 'name', label: ['Name', 'الاسم'] },
                    { key: 'job_title', label: ['Job title', 'المسمى'], render: (r) => <><span dir="auto">{r.job_title ?? '—'}</span>{r.employee_role !== 'agent' && <span className="block text-xs text-carbon-500">{label(JOBS, r.employee_role)}</span>}</> },
                    { key: 'department', label: ['Department', 'القسم'], render: (r) => <span dir="auto">{r.department ?? '—'}</span> },
                    { key: 'start_date', label: ['Since', 'منذ'], render: (r) => <>{day(r.start_date)}{r.onboarding.some((x: Row) => !x.done) && <span className="block text-xs text-carbon-500">{tr('First steps', 'خطوات البداية')} {stepsDone(r.onboarding)}</span>}</> },
                    { key: 'leave_days', label: ['Leave used', 'الإجازة المستخدمة'], end: true, render: (r) => { const b = beside(r); return b ? <>{num(b.leave_used, 1)} / {b.leave_total}{b.attendance_rate !== null && <span className="block text-xs text-carbon-500">{tr('Attendance', 'الحضور')} {num(b.attendance_rate, 1)}%</span>}</> : '—'; } },
                    ...(admin ? [{ key: 'salary', label: ['Salary', 'الراتب'] as const, end: true, render: (r: Row) => (r.salary === null ? '—' : money(r.salary, currency)) }] : []),
                    { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={beside(r)?.away ? 'warn' : STATUS_TONE[r.status]}>{r.status === 'active' && beside(r)?.away ? word(STATUS[1][1]) : label(STATUS, r.status)}</Badge> },
                ]}
                actions={(r, changed) => {
                    const b = beside(r);
                    const has = b?.access ? label(JOBS, ROLE_OF[b.access] ?? 'admin') : null;
                    return (
                        <>
                            {admin && b && b.access !== 'SUPERADMIN' && <Button size="sm" variant="ghost" className={cn('px-2', !has && 'text-carbon-400')} title={has ? tr(`Signs in as: ${has}`, `يدخل بصلاحية: ${has}`) : tr('No login', 'بدون حساب دخول')} aria-label={has ? tr(`Login of ${r.name}`, `حساب دخول ${r.name}`) : tr(`Give ${r.name} a login`, `إعطاء ${r.name} حساب دخول`)} onClick={() => logins.give(r, b)}><KeyRound size={15} /></Button>}
                            {admin && b?.active_load > 0 && <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Delete', 'حذف')} ${r.name}`} onClick={() => reassign(r, b!.active_load, changed)}><Trash2 size={15} /></Button>}
                        </>
                    );
                }}
            />
            {s?.headcount > 0 && (
                <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                    <Panel title={tr('Today', 'اليوم')}><Bars empty={nothing} rows={bars(s.by_status, STATUS)} /></Panel>
                    <Panel title={tr('By place in the team', 'حسب الموقع في الفريق')}><Bars empty={nothing} rows={bars(s.by_role, JOBS)} /></Panel>
                    <Panel title={tr('By department', 'حسب القسم')}><Bars empty={tr('No department was written yet.', 'لم تُكتب أقسام بعد.')} rows={bars(s.by_department)} /></Panel>
                </div>
            )}
        </div>
    );
}
