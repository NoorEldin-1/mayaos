'use client';

import { DateInput, Select } from '@components/Controls';
import { CalendarPlus, Sparkles, UserPlus } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { useOnScreen } from '@stores/useOnScreen';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Dial, Track } from '@components/Scene';
import { Employees } from './employees';
import { Back, Badge, Empty, Field, isoToday, Loading, Option, patch, post, Records, Row, Section, ShareLink, useApi, useDialogs, useRun, useWords } from './kit';
import { KINDS, LEAVE, LEAVE_FIELDS, LEAVE_TONE, Leaves, useAsked } from './leaves';
import { Appraisals, Attendance, MyWork, Papers, Payslips } from './people';
import { Referrals } from './referrals';
import { useSettings } from './shared';
import Team from './team';

const STAGES: readonly Option[] = [
    ['applied', ['Applied', 'تقدّم']], ['screening', ['Screening', 'فرز']], ['interview', ['Interview', 'مقابلة']], ['offer', ['Offer', 'عرض']], ['hired', ['Hired', 'تم التعيين']], ['rejected', ['Rejected', 'مرفوض']],
];
function Mine() {
    const { currency } = useSettings();
    const { tr, day, label } = useWords();
    const { data, error, reload } = useApi<Row>('/api/hr/me');
    const dialogs = useDialogs();
    const warn = useAsked();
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
            <Panel title={tr('My leaves', 'إجازاتي')} action={<Button size="sm" onClick={() => dialogs.form(tr('Ask for leave', 'طلب إجازة'), { fields: LEAVE_FIELDS, submit: tr('Send request', 'إرسال الطلب'), save: (body) => post('/api/hr/me/leaves', body), onDone: (r: Row) => { warn(r); reload(); } })}><CalendarPlus size={15} />{tr('Ask for leave', 'طلب إجازة')}</Button>}>
                {!leaves.length ? <p className="text-body-sm text-carbon-500">{tr('No leaves yet.', 'لا توجد إجازات بعد.')}</p> : (
                    <ul className="divide-y divide-carbon-100 text-body-sm">
                        {leaves.map((l: Row) => <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"><span>{label(KINDS, l.kind)} · {day(l.from_date)} – {day(l.to_date)} · {tr(`${l.days} days`, `${l.days} يوم`)}{l.decision_note && <span dir="auto" className="block text-xs text-carbon-500">{l.decision_note}</span>}</span><Badge tone={LEAVE_TONE[l.status]}>{label(LEAVE, l.status)}</Badge></li>)}
                    </ul>
                )}
            </Panel>
            <MyWork data={data} currency={currency} reload={reload} />
        </div>
    );
}

function Candidate({ row, onBack, onChanged }: { row: Row; onBack: () => void; onChanged: () => void }) {
    const { tr, label, lang } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/records/candidates/${row.id}`);
    useOnScreen('candidate', row.id, row.name);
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
                            <div className="flex justify-center"><Dial size={188} value={data.score} text={`${data.score} / 100`} label={tr('fit for the job', 'الملاءمة للوظيفة')} tone={data.score < 40 ? 'warn' : undefined} /></div>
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
                    scene={{
                        id: 'hiring', label: ['the candidates, from applying to the decision', 'المرشحون من التقديم إلى القرار'], eyebrow: ['Candidate', 'المرشح'],
                        item: (r) => ({
                            id: r.id, title: r.name, value: r.score === null ? undefined : `${r.score}/100`, status: r.score === null ? tr('Not compared yet', 'لم يُقارن بعد') : undefined, tone: r.stage === 'hired' ? 'good' : 'neutral', owner: r.source === 'page' ? tr('Job page', 'صفحة الوظيفة') : undefined,
                            note: r.assessment?.summary, facts: [[tr('Stage', 'المرحلة'), label(STAGES, r.stage)], [tr('Email', 'البريد'), r.email], [tr('Phone', 'الهاتف'), r.phone && <bdi dir="ltr">{r.phone}</bdi>]],
                        }),
                        draw: ({ items, rows, picked, onPick }) => <Track picked={picked} onPick={onPick} none={tr('Nobody here.', 'لا أحد هنا.')} stops={STAGES.map(([key, name]) => ({ id: key, title: say(name), items: items.filter((_, i) => rows[i].stage === key) }))} />,
                    }}
                    empty={['No candidates yet. Add one and paste the CV to compare it with the job.', 'لا يوجد مرشحون بعد. أضف مرشحًا وألصق سيرته لمقارنتها بالوظيفة.']}
                    filters={[{ name: 'stage', label: ['Stage', 'المرحلة'], options: STAGES }]}
                    columns={[
                        { key: 'name', label: ['Name', 'الاسم'] },
                        { key: 'source', label: ['Came from', 'المصدر'], render: (r) => (r.source === 'page' ? tr('Job page', 'صفحة الوظيفة') : tr('Added by hand', 'إضافة يدوية')) },
                        { key: 'score', label: ['Fit', 'الملاءمة'], end: true, render: (r) => (r.score === null ? '—' : `${r.score}/100`) },
                        { key: 'stage', label: ['Stage', 'المرحلة'], render: (r) => <Badge tone={r.stage === 'hired' ? 'good' : r.stage === 'rejected' ? 'bad' : 'neutral'}>{label(STAGES, r.stage)}</Badge> },
                    ]}
                    actions={(r, reload) => (
                        <Select aria-label={`${tr('Move', 'نقل')} ${r.name}`} value={r.stage} disabled={r.stage === 'hired'} onChange={(e) => void run(r.id, () => patch(`/api/records/candidates/${r.id}`, { stage: e.target.value })).then(reload)} className="h-8 rounded-lg border border-carbon-200 bg-card px-2 text-xs">
                            {STAGES.filter(([v]) => v !== 'hired' || r.stage === 'hired').map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}
                        </Select>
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
    const { tr, money } = useWords();
    const { currency } = useSettings();
    const dialogs = useDialogs();
    const { notice } = useRun();
    const payroll = () =>
        dialogs.form(tr('Add salaries to the expenses', 'تسجيل الرواتب في المصروفات'), {
            fields: [{ name: 'month', label: ['Month', 'الشهر'], type: 'custom', render: (v, set) => <DateInput type="month" required aria-label={tr('Month', 'الشهر')} value={v} onChange={(e) => set(e.target.value)} className="h-10 w-full rounded-lg border border-carbon-200 bg-card px-3 text-sm" /> }],
            initial: { month: isoToday().slice(0, 7) }, submit: tr('Add', 'تسجيل'),
            save: (body) => post('/api/hr/payroll', body),
            onDone: (r: Row) => notice(tr(`${money(r.amount, r.currency)} for ${r.employees} people added to Finance.`, `سُجّل ${money(r.amount, r.currency)} لعدد ${r.employees} في المالية.`)),
        });
    return (
        <Section
            module="hr" wide={['employees', 'hiring']}
            tabs={[{ key: 'employees', label: ['Employees', 'الموظفون'], manager: true }, { key: 'attendance', label: ['Attendance', 'الحضور'], admin: true }, { key: 'payslips', label: ['Payslips', 'القسائم'], admin: true }, { key: 'leaves', label: ['Leaves', 'الإجازات'], manager: true }, { key: 'hiring', label: ['Hiring', 'التوظيف'], admin: true }, { key: 'papers', label: ['Papers', 'الوثائق'], admin: true }, { key: 'reviews', label: ['Reviews', 'التقييمات'], admin: true }, { key: 'access', label: ['Team access', 'حسابات الفريق'], admin: true }, { key: 'me', label: ['My file', 'ملفي'] }, { key: 'companies', label: ['Company leads', 'شركات مرشّحة'] }]}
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
                    {tab === 'employees' && <Employees currency={currency} payroll={payroll} />}
                    {tab === 'companies' && <Referrals currency={currency} />}
                    {tab === 'access' && <Team />}
                </>
            )}
        </Section>
    );
}
