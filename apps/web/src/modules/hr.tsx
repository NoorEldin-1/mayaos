'use client';

import { Banknote, CalendarPlus, Sparkles, UserPlus } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Back, Badge, Empty, Field, isoToday, Loading, Option, patch, post, Records, Row, Section, ShareLink, Tone, useApi, useDialogs, useRun, useWords } from './kit';
import { Appraisals, Attendance, MyWork, Papers, Payslips } from './people';
import { useSettings } from './shared';
import { Steps, stepsDone } from './steps';

const KINDS: readonly Option[] = [['annual', ['Annual', 'سنوية']], ['sick', ['Sick', 'مرضية']], ['unpaid', ['Unpaid', 'بدون راتب']], ['other', ['Other', 'أخرى']]];
const LEAVE: readonly Option[] = [['pending', ['Waiting', 'قيد الانتظار']], ['approved', ['Approved', 'معتمدة']], ['rejected', ['Rejected', 'مرفوضة']]];
const LEAVE_TONE: Record<string, Tone> = { pending: 'warn', approved: 'good', rejected: 'bad' };
const STAGES: readonly Option[] = [
    ['applied', ['Applied', 'تقدّم']], ['screening', ['Screening', 'فرز']], ['interview', ['Interview', 'مقابلة']], ['offer', ['Offer', 'عرض']], ['hired', ['Hired', 'تم التعيين']], ['rejected', ['Rejected', 'مرفوض']],
];
const EMPLOYEE: Field[] = [
    { name: 'name', label: ['Name', 'الاسم'], required: true, half: true },
    { name: 'job_title', label: ['Job title', 'المسمى الوظيفي'], half: true },
    { name: 'department', label: ['Department', 'القسم'], half: true },
    { name: 'start_date', label: ['Start date', 'تاريخ البدء'], type: 'date', half: true },
    { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', half: true },
    { name: 'phone', label: ['Phone', 'الهاتف'], type: 'tel', half: true },
    { name: 'salary', label: ['Monthly salary', 'الراتب الشهري'], type: 'number', half: true },
    { name: 'leave_days', label: ['Annual leave days', 'أيام الإجازة السنوية'], type: 'number', step: '1', half: true, required: true },
    { name: 'user_id', label: ['MayaOS account', 'حساب MayaOS'], type: 'member', half: true, hint: ['Lets them ask for leave themselves.', 'يتيح له طلب الإجازة بنفسه.'] },
    { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: [['active', ['Active', 'نشط']], ['left', ['Left', 'ترك العمل']]], half: true },
    { name: 'onboarding', label: ['First steps', 'خطوات البداية'], type: 'custom', render: (v, set) => <FirstSteps value={v} onChange={set} /> },
];

/** What a new person needs in the first days. The list can be kept for everyone who comes after. */
function FirstSteps({ value, onChange }: { value: Row[] | ''; onChange: (steps: Row[]) => void }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const steps = (value || []).map((s) => s.title.trim()).filter(Boolean);
    return <><Steps value={value} onChange={onChange} />{steps.length > 0 && <Button type="button" size="sm" variant="ghost" className="mt-2" loading={busy === 'keep'} onClick={() => void run('keep', () => post('/api/hr/onboarding/standard', { steps }), tr('New employees will start with this list.', 'سيبدأ الموظفون الجدد بهذه القائمة.'))}>{tr('Use this list for new employees', 'استخدام القائمة للموظفين الجدد')}</Button>}</>;
}
const LEAVE_FIELDS: Field[] = [
    { name: 'kind', label: ['Type', 'النوع'], type: 'select', options: KINDS },
    { name: 'from_date', label: ['First day', 'أول يوم'], type: 'date', required: true, half: true },
    { name: 'to_date', label: ['Last day', 'آخر يوم'], type: 'date', required: true, half: true },
    { name: 'reason', label: ['Reason', 'السبب'], type: 'textarea', rows: 2 },
];

function Mine() {
    const { currency } = useSettings();
    const { tr, day, label } = useWords();
    const { data, error, reload } = useApi<Row>('/api/hr/me');
    const dialogs = useDialogs();
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.employee) return <Empty text={tr('Your account is not linked to an employee file yet. An admin links it from Employees → MayaOS account.', 'حسابك غير مرتبط بملف موظف بعد. يربطه المدير من: الموظفون ← حساب MayaOS.')} />;
    const { employee, leaves, used } = data;
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <KpiCard accent="neutral" label={tr('Annual leave left', 'المتبقي من الإجازة السنوية')} value={employee.leave_days - used} hint={tr(`of ${employee.leave_days} days`, `من ${employee.leave_days} يومًا`)} />
                <KpiCard accent="neutral" label={tr('Used this year', 'المستخدم هذا العام')} value={used} />
                <KpiCard accent="neutral" label={tr('Waiting for an answer', 'بانتظار الرد')} value={leaves.filter((l: Row) => l.status === 'pending').length} />
            </div>
            <Panel title={tr('My leaves', 'إجازاتي')} action={<Button size="sm" onClick={() => dialogs.form(tr('Ask for leave', 'طلب إجازة'), { fields: LEAVE_FIELDS, submit: tr('Send request', 'إرسال الطلب'), save: (body) => post('/api/hr/me/leaves', body), onDone: reload })}><CalendarPlus size={15} />{tr('Ask for leave', 'طلب إجازة')}</Button>}>
                {!leaves.length ? <p className="text-body-sm text-carbon-500">{tr('No leaves yet.', 'لا توجد إجازات بعد.')}</p> : (
                    <ul className="divide-y divide-carbon-100 text-body-sm">
                        {leaves.map((l: Row) => <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"><span>{label(KINDS, l.kind)} · {day(l.from_date)} – {day(l.to_date)}</span><Badge tone={LEAVE_TONE[l.status]}>{label(LEAVE, l.status)}</Badge></li>)}
                    </ul>
                )}
            </Panel>
            <MyWork data={data} currency={currency} reload={reload} />
        </div>
    );
}

function Leaves() {
    const { tr, day, label } = useWords();
    const { data, error, reload } = useApi<Row>('/api/hr/leaves');
    const { busy, run, notice } = useRun();
    const dialogs = useDialogs();
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.balances.length) return <Empty text={tr('Add employees first; their leave balances appear here.', 'أضف الموظفين أولًا، وستظهر أرصدة إجازاتهم هنا.')} />;
    const decide = (l: Row, status: string) => void run(l.id + status, () => post(`/api/hr/leaves/${l.id}/decide`, { status })).then(reload);
    const add = () => dialogs.form(tr('Enter a leave', 'تسجيل إجازة'), { fields: [{ name: 'employee_id', label: ['Employee', 'الموظف'], type: 'ref', from: 'employees', required: true }, ...LEAVE_FIELDS], save: (body) => post('/api/hr/leaves', body), onDone: reload });
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
            <Panel className="lg:col-span-2" title={tr('Requests', 'الطلبات')} action={<Button size="sm" onClick={add}><CalendarPlus size={15} />{tr('Enter a leave', 'تسجيل إجازة')}</Button>}>
                {!data.leaves.length ? <p className="text-body-sm text-carbon-500">{tr('No leaves yet.', 'لا توجد إجازات بعد.')}</p> : (
                    <ul className="divide-y divide-carbon-100 text-body-sm">
                        {data.leaves.map((l: Row) => (
                            <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                                <div className="min-w-0"><p dir="auto" className="font-medium">{l.employee_name}</p><p className="text-xs text-carbon-500">{label(KINDS, l.kind)} · {day(l.from_date)} – {day(l.to_date)} · {tr(`${l.days} days`, `${l.days} يوم`)}</p>{l.reason && <p dir="auto" className="mt-1 text-carbon-600">{l.reason}</p>}</div>
                                {l.status === 'pending'
                                    ? <span className="flex gap-1"><Button size="sm" loading={busy === `${l.id}approved`} onClick={() => decide(l, 'approved')}>{tr('Approve', 'اعتماد')}</Button><Button size="sm" variant="secondary" loading={busy === `${l.id}rejected`} onClick={() => decide(l, 'rejected')}>{tr('Reject', 'رفض')}</Button></span>
                                    : <Badge tone={LEAVE_TONE[l.status]}>{label(LEAVE, l.status)}</Badge>}
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>
            <Panel title={tr('Annual leave left', 'المتبقي من الإجازة السنوية')}>
                <ul className="space-y-3 text-body-sm">{data.balances.map((b: Row) => <li key={b.id} className="flex justify-between gap-3"><span dir="auto" className="min-w-0 truncate">{b.name}</span><span className="shrink-0 tabular-nums"><b>{b.total - b.used}</b> / {b.total}</span></li>)}</ul>
            </Panel>
        </div>
    );
}

function Candidate({ row, onBack, onChanged }: { row: Row; onBack: () => void; onChanged: () => void }) {
    const { tr, label, lang } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/records/candidates/${row.id}`);
    const { busy, run, notice } = useRun();
    if (!data) return <><Back onClick={onBack} /><Loading error={error} /></>;
    const a = data.assessment;
    const changed = () => { reload(); onChanged(); };
    return (
        <>
            <Back onClick={onBack} />
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={<span dir="auto">{data.name}</span>} sub={label(STAGES, data.stage)} action={!data.employee_id && <Button size="sm" loading={busy === 'hire'} onClick={() => void run('hire', () => post(`/api/hr/candidates/${data.id}/hire`), tr('Added to the employees.', 'أُضيف إلى الموظفين.')).then(changed)}><UserPlus size={15} />{tr('Hire', 'تعيين')}</Button>}>
                    <p dir="ltr" className="text-body-sm text-carbon-600 rtl:text-right">{[data.email, data.phone].filter(Boolean).join(' · ')}</p>
                    {data.link && <a href={data.link} target="_blank" rel="noopener noreferrer" dir="ltr" className="mt-1 block text-body-sm underline underline-offset-2 [overflow-wrap:anywhere] rtl:text-right">{data.link}</a>}
                    <pre dir="auto" className="mt-4 max-h-96 overflow-auto whitespace-pre-wrap font-sans text-body-sm leading-relaxed text-carbon-700">{data.resume || tr('No CV text yet. Edit the candidate and paste it.', 'لا يوجد نص للسيرة الذاتية. عدّل المرشح وألصقه.')}</pre>
                </Panel>
                <Panel title={tr('Fit for the job', 'الملاءمة للوظيفة')} sub={tr('Advice only: it reads skills and experience, never the name. The decision is yours.', 'للاستئناس فقط: يقرأ المهارات والخبرة دون الاسم. القرار لك.')}>
                    {a && (
                        <div className="mb-5 space-y-4 text-body-sm">
                            <p className="font-display text-3xl font-bold tabular-nums">{data.score}<span className="text-body font-medium text-carbon-500"> / 100</span></p>
                            <p dir="auto" className="text-carbon-700">{a.summary}</p>
                            {([['strengths', tr('Strengths', 'نقاط القوة')], ['gaps', tr('Gaps', 'نقاط ناقصة')], ['questions', tr('Ask in the interview', 'أسئلة للمقابلة')]] as const).map(([key, name]) => a[key]?.length > 0 && (
                                <div key={key}><h3 className="font-semibold">{name}</h3><ul dir="auto" className="mt-1 list-disc space-y-1 ps-5 text-carbon-700">{a[key].map((s: string, i: number) => <li key={i}>{s}</li>)}</ul></div>
                            ))}
                        </div>
                    )}
                    <Button variant="secondary" loading={busy === 'screen'} disabled={!data.resume} onClick={() => void run('screen', () => post(`/api/hr/candidates/${data.id}/screen`, { language: lang })).then(changed)}><Sparkles size={16} />{a ? tr('Compare again', 'قارن مرة أخرى') : tr('Compare CV with the job', 'قارن السيرة بالوظيفة')}</Button>
                </Panel>
            </div>
        </>
    );
}

function Hiring() {
    const { tr, say, label, lang } = useWords();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const [job, setJob] = useState<Row | null>(null);
    const [person, setPerson] = useState<Row | null>(null);
    const JOB: Field[] = [
        { name: 'title', label: ['Job title', 'المسمى الوظيفي'], required: true, half: true },
        { name: 'department', label: ['Department', 'القسم'], half: true },
        { name: 'description', label: ['Description', 'الوصف'], type: 'textarea', rows: 8 },
        { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: [['open', ['Open', 'مفتوحة']], ['closed', ['Closed', 'مغلقة']]] },
        { name: 'published', label: ['Open a page where people apply', 'فتح صفحة للتقديم'], type: 'switch' },
    ];
    if (person) return <Candidate row={person} onBack={() => setPerson(null)} onChanged={() => undefined} />;
    if (job) {
        return (
            <>
                <Back onClick={() => setJob(null)} />
                <h2 dir="auto" className="mb-4 text-balance font-display text-xl font-bold">{job.title}</h2>
                {job.published && job.status === 'open' && <div className="mb-5 max-w-xl"><ShareLink path={`/job/${job.slug}`} /></div>}
                <Records
                    resource="candidates" query={`job_id=${job.id}`} defaults={{ job_id: job.id }} add={['Add a candidate', 'إضافة مرشح']} onOpen={setPerson}
                    fields={[
                        { name: 'name', label: ['Name', 'الاسم'], required: true },
                        { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', half: true },
                        { name: 'phone', label: ['Phone', 'الهاتف'], type: 'tel', half: true },
                        { name: 'link', label: ['Link to CV or work', 'رابط السيرة أو الأعمال'], type: 'url' },
                        { name: 'resume', label: ['CV text', 'نص السيرة الذاتية'], type: 'textarea', rows: 8 },
                    ]}
                    empty={['No candidates yet. Add one and paste the CV to compare it with the job.', 'لا يوجد مرشحون بعد. أضف مرشحًا وألصق سيرته لمقارنتها بالوظيفة.']}
                    filters={[{ name: 'stage', label: ['Stage', 'المرحلة'], options: STAGES }]}
                    columns={[
                        { key: 'name', label: ['Name', 'الاسم'] },
                        { key: 'source', label: ['Came from', 'المصدر'], render: (r) => (r.source === 'page' ? tr('Job page', 'صفحة الوظيفة') : tr('Added by hand', 'إضافة يدوية')) },
                        { key: 'score', label: ['Fit', 'الملاءمة'], end: true, render: (r) => (r.score === null ? '—' : `${r.score}/100`) },
                        { key: 'stage', label: ['Stage', 'المرحلة'], render: (r) => <Badge tone={r.stage === 'hired' ? 'good' : r.stage === 'rejected' ? 'bad' : 'neutral'}>{label(STAGES, r.stage)}</Badge> },
                    ]}
                    actions={(r, reload) => (
                        <select aria-label={`${tr('Move', 'نقل')} ${r.name}`} value={r.stage} disabled={r.stage === 'hired'} onChange={(e) => void run(r.id, () => patch(`/api/records/candidates/${r.id}`, { stage: e.target.value })).then(reload)} className="h-8 rounded-lg border border-carbon-200 bg-card px-2 text-xs">
                            {STAGES.filter(([v]) => v !== 'hired' || r.stage === 'hired').map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}
                        </select>
                    )}
                />
            </>
        );
    }
    const write = (reload: () => void) =>
        dialogs.form(tr('Write a job description', 'كتابة وصف وظيفي'), {
            fields: [{ name: 'title', label: ['Job title', 'المسمى الوظيفي'], required: true, half: true }, { name: 'department', label: ['Department', 'القسم'], half: true }, { name: 'notes', label: ['What should it mention?', 'ماذا يجب أن يذكر؟'], type: 'textarea' }],
            submit: tr('Write', 'اكتب'),
            save: async (body) => {
                const { description } = await post('/api/hr/jobs/write', { ...body, language: lang });
                return post('/api/records/jobs', { title: body.title, department: body.department, description });
            },
            onDone: reload,
        });
    return (
        <Records
            resource="jobs" fields={JOB} add={['Add a job', 'إضافة وظيفة']} onOpen={setJob}
            empty={['No open jobs. Add one and collect its candidates here.', 'لا توجد وظائف. أضف وظيفة واجمع مرشحيها هنا.']}
            toolbar={(reload) => <Button variant="secondary" loading={busy === 'write'} onClick={() => write(reload)}><Sparkles size={16} />{tr('Write with AI', 'اكتب بالذكاء الاصطناعي')}</Button>}
            columns={[
                { key: 'title', label: ['Job', 'الوظيفة'] },
                { key: 'department', label: ['Department', 'القسم'], render: (r) => <span dir="auto">{r.department ?? '—'}</span> },
                { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={r.status === 'open' ? 'good' : 'neutral'}>{r.status === 'open' ? tr('Open', 'مفتوحة') : tr('Closed', 'مغلقة')}</Badge> },
            ]}
        />
    );
}

export default function Hr() {
    const { tr, money, day } = useWords();
    const { currency } = useSettings();
    const dialogs = useDialogs();
    const { run, notice } = useRun();
    const payroll = () =>
        dialogs.form(tr('Add salaries to the expenses', 'تسجيل الرواتب في المصروفات'), {
            fields: [{ name: 'month', label: ['Month', 'الشهر'], type: 'custom', render: (v, set) => <input type="month" required aria-label={tr('Month', 'الشهر')} value={v} onChange={(e) => set(e.target.value)} className="h-10 w-full rounded-lg border border-carbon-200 bg-card px-3 text-sm" /> }],
            initial: { month: isoToday().slice(0, 7) }, submit: tr('Add', 'تسجيل'),
            save: (body) => post('/api/hr/payroll', body),
            onDone: (r: Row) => notice(tr(`${money(r.amount, r.currency)} for ${r.employees} people added to Finance.`, `سُجّل ${money(r.amount, r.currency)} لعدد ${r.employees} في المالية.`)),
        });
    return (
        <Section
            module="hr"
            tabs={[{ key: 'employees', label: ['Employees', 'الموظفون'], admin: true }, { key: 'attendance', label: ['Attendance', 'الحضور'], admin: true }, { key: 'payslips', label: ['Payslips', 'القسائم'], admin: true }, { key: 'leaves', label: ['Leaves', 'الإجازات'], admin: true }, { key: 'hiring', label: ['Hiring', 'التوظيف'], admin: true }, { key: 'papers', label: ['Papers', 'الوثائق'], admin: true }, { key: 'reviews', label: ['Reviews', 'التقييمات'], admin: true }, { key: 'me', label: ['My file', 'ملفي'] }]}
        >
            {(tab) => (
                <>
                    {tab === 'me' && <Mine />}
                    {tab === 'leaves' && <Leaves />}
                    {tab === 'attendance' && <Attendance />}
                    {tab === 'payslips' && <Payslips currency={currency} />}
                    {tab === 'papers' && <Papers />}
                    {tab === 'reviews' && <Appraisals />}
                    {tab === 'hiring' && <Hiring />}
                    {tab === 'employees' && (
                        <Records
                            resource="employees" fields={EMPLOYEE} defaults={{ leave_days: 21 }} add={['Add an employee', 'إضافة موظف']}
                            empty={['No employees yet. Their leaves, shifts and salaries start from here.', 'لا يوجد موظفون بعد. من هنا تبدأ الإجازات والورديات والرواتب.']}
                            filters={[{ name: 'status', label: ['Status', 'الحالة'], options: [['active', ['Active', 'نشط']], ['left', ['Left', 'ترك العمل']]] }]}
                            toolbar={() => <Button variant="secondary" onClick={payroll}><Banknote size={16} />{tr('Salaries', 'الرواتب')}</Button>}
                            columns={[
                                { key: 'name', label: ['Name', 'الاسم'] },
                                { key: 'job_title', label: ['Job title', 'المسمى'], render: (r) => <span dir="auto">{r.job_title ?? '—'}</span> },
                                { key: 'department', label: ['Department', 'القسم'], render: (r) => <span dir="auto">{r.department ?? '—'}</span> },
                                { key: 'start_date', label: ['Since', 'منذ'], render: (r) => <>{day(r.start_date)}{r.onboarding.some((s: Row) => !s.done) && <span className="block text-xs text-carbon-500">{tr('First steps', 'خطوات البداية')} {stepsDone(r.onboarding)}</span>}</> },
                                { key: 'salary', label: ['Salary', 'الراتب'], end: true, render: (r) => (r.salary === null ? '—' : money(r.salary, currency)) },
                                { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={r.status === 'active' ? 'good' : 'neutral'}>{r.status === 'active' ? tr('Active', 'نشط') : tr('Left', 'ترك العمل')}</Badge> },
                            ]}
                        />
                    )}
                </>
            )}
        </Section>
    );
}
