'use client';

/** What the AI does with the tasks: what comes next, a plan for the day, a project in parts, a question. */
import { NumberInput, TextArea } from '@components/Controls';
import { Sparkles } from 'lucide-react';
import { ReactNode, useState } from 'react';
import Button from '@components/UI/Button';
import Tabs from '@components/UI/Tabs';
import { cn } from '@/lib/utils';
import { Bars, FieldBox, inputClass, Option, post, Row, useDialogs, useRun, useWords } from './kit';
import { aiNote } from './leads';
import { time } from './planner';

export const CATEGORY: readonly Option[] = [['internal', ['Internal', 'داخلي']], ['billable', ['Charged to a client', 'محسوب على عميل']], ['meeting', ['Meeting', 'اجتماع']], ['break', ['Break', 'استراحة']]];

function Help({ onAdded }: { onAdded: () => void }) {
    const { tr, day, num, lang } = useWords();
    const { busy, run } = useRun();
    const [tab, setTab] = useState('next');
    const [result, setResult] = useState<Record<string, Row>>({});
    const [hours, setHours] = useState('8');
    const [project, setProject] = useState('');
    const [budget, setBudget] = useState('');
    const [question, setQuestion] = useState('');
    const [added, setAdded] = useState(false);
    const ask = (action: string, input: object) => void run('ai', () => time(action, { ...input, language: lang })).then((r) => { if (r) { setResult((all) => ({ ...all, [tab]: r })); setAdded(false); } });
    const answer = result[tab];
    const button = (text: string, off = false) => <Button type="submit" loading={busy === 'ai'} disabled={off}><Sparkles size={16} />{text}</Button>;
    const box = (children: ReactNode, send: () => void) => <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send(); }}>{children}</form>;
    const line = 'flex items-start justify-between gap-3 py-2.5 text-body-sm';
    const amount = (n: number | null) => (n === null ? '' : tr(`${num(n, 1)} h`, `${num(n, 1)} س`));
    const addAll = () => void run('add', async () => { for (const s of answer.subtasks) await post('/api/records/tasks', { title: s.title, notes: s.notes || null }); }, tr('The tasks were added.', 'أُضيفت المهام.')).then(() => { setAdded(true); onAdded(); });
    return (
        <div className="space-y-5">
            <Tabs tabs={[{ key: 'next', label: tr('What next', 'ما التالي') }, { key: 'day', label: tr('My day', 'خطة اليوم') }, { key: 'project', label: tr('A project', 'تقسيم مشروع') }, { key: 'ask', label: tr('Ask', 'سؤال') }]} active={tab} onChange={setTab} ariaLabel={tr('AI help', 'مساعدة الذكاء الاصطناعي')} />
            {tab === 'next' && box(<><p className="text-body-sm text-carbon-600">{tr('The open tasks, by how important and how close they are.', 'المهام المفتوحة مرتبة حسب الأهمية وقرب الموعد.')}</p>{button(tr('Show me', 'اعرضها'))}</>, () => ask('suggest_tasks', { limit: 5, with_rationale: true }))}
            {tab === 'day' && box(<><label className="block space-y-1.5 text-sm font-medium text-carbon-800">{tr('Hours I can work', 'الساعات المتاحة')}<NumberInput min={1} max={16} required value={hours} onChange={(e) => setHours(e.target.value)} className={cn(inputClass, 'h-10 font-normal')} /></label>{button(tr('Plan my day', 'خطط يومي'))}</>, () => ask('generate_daily_plan', { capacity_hours: Number(hours) }))}
            {tab === 'project' && box(<><label className="block space-y-1.5 text-sm font-medium text-carbon-800">{tr('The project', 'المشروع')}<TextArea dir="auto" rows={4} required maxLength={4000} value={project} onChange={(e) => setProject(e.target.value)} className={cn(inputClass, 'py-2 font-normal')} /></label><label className="block space-y-1.5 text-sm font-medium text-carbon-800">{tr('Hours for all of it, if you know', 'إجمالي الساعات إن كان معروفًا')}<NumberInput min={1} value={budget} onChange={(e) => setBudget(e.target.value)} className={cn(inputClass, 'h-10 font-normal')} /></label>{button(tr('Break it down', 'قسّمه'))}</>, () => ask('breakdown_project', { project, budget_hours: budget ? Number(budget) : null }))}
            {tab === 'ask' && box(<><label className="block space-y-1.5 text-sm font-medium text-carbon-800">{tr('Your question about time and planning', 'سؤالك عن الوقت والتخطيط')}<TextArea dir="auto" rows={3} required maxLength={4000} value={question} onChange={(e) => setQuestion(e.target.value)} className={cn(inputClass, 'py-2 font-normal')} /></label>{button(tr('Ask', 'اسأل'))}</>, () => ask('chat', { message: question }))}
            {answer && (
                <div className="space-y-3 border-t border-carbon-100 pt-4">
                    {answer.ai_failure && <p role="alert" className="rounded-lg bg-warning-bg px-3 py-2 text-body-sm text-warning">{aiNote(tr, answer)}</p>}
                    {answer.rationale && <p dir="auto" className="text-pretty text-body-sm text-carbon-700">{answer.rationale}</p>}
                    {answer.tasks && (answer.tasks.length ? <ol className="divide-y divide-carbon-100">{answer.tasks.map((t: Row) => <li key={t.task_id} className={line}><span dir="auto" className="font-medium [overflow-wrap:anywhere]">{t.title}</span>{t.due_date && <span className="shrink-0 text-xs text-carbon-500">{day(t.due_date)}</span>}</li>)}</ol> : <p className="text-body-sm text-carbon-500">{tr('There are no open tasks.', 'لا توجد مهام مفتوحة.')}</p>)}
                    {answer.blocks?.length > 0 && <ol className="divide-y divide-carbon-100">{answer.blocks.map((b: Row, i: number) => <li key={i} className={line}><span className="min-w-0"><span dir="ltr" className="tabular-nums text-carbon-500">{b.start}</span> <span dir="auto" className="font-medium [overflow-wrap:anywhere]">{b.task}</span></span><span className="shrink-0 tabular-nums">{amount(b.hours)}</span></li>)}</ol>}
                    {answer.subtasks?.length > 0 && <><ol className="divide-y divide-carbon-100">{answer.subtasks.map((s: Row, i: number) => <li key={i} className={line}><span dir="auto" className="min-w-0"><b className="font-medium [overflow-wrap:anywhere]">{s.title}</b>{s.notes && <span className="block text-xs text-carbon-500">{s.notes}</span>}</span><span className="shrink-0 tabular-nums">{amount(s.estimate_hours)}</span></li>)}</ol><Button variant="secondary" loading={busy === 'add'} disabled={added} onClick={addAll}>{added ? tr('Added', 'أُضيفت') : tr('Add them as tasks', 'إضافتها كمهام')}</Button></>}
                    {answer.notes && <p dir="auto" className="text-body-sm text-carbon-700">{answer.notes}</p>}
                    {answer.reply && <p dir="auto" className="whitespace-pre-wrap text-pretty text-body-sm text-carbon-800">{answer.reply}</p>}
                </div>
            )}
        </div>
    );
}

export function TimeHelp({ onAdded }: { onAdded: () => void }) {
    const { tr } = useWords();
    const dialogs = useDialogs();
    return <Button variant="secondary" onClick={() => dialogs.open(tr('AI help', 'مساعدة الذكاء الاصطناعي'), <Help onAdded={onAdded} />)}><Sparkles size={16} />{tr('AI help', 'مساعدة ذكية')}</Button>;
}

/** Hours written down against eight a day, and what the AI says about them. */
function Load() {
    const { tr, num, lang } = useWords();
    const { busy, run } = useRun();
    const [days, setDays] = useState('7');
    const [r, setR] = useState<Row | null>(null);
    const people = (title: string, all: string[]) => all.length > 0 && <p className="text-body-sm text-carbon-700"><b className="font-medium">{title}</b> <span dir="auto">{all.join(tr(', ', '، '))}</span></p>;
    return (
        <div className="space-y-4">
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run('load', () => time('analyze_workload', { days: Number(days), language: lang })).then((x) => x && setR(x)); }}>
                <FieldBox field={{ name: 'days', label: ['Days back', 'عدد الأيام السابقة'], type: 'select', options: [['7', ['7 days', '7 أيام']], ['14', ['14 days', '14 يومًا']], ['30', ['30 days', '30 يومًا']]] }} value={days} onChange={(v) => setDays(String(v))} />
                <Button type="submit" loading={busy === 'load'}><Sparkles size={16} />{tr('Compare', 'قارن')}</Button>
            </form>
            {r && <>
                <Bars of={100} rows={r.workload.employees.map((e: Row) => ({ name: e.employee, value: e.utilization_pct, text: `${num(e.hours, 1)} / ${num(e.capacity_hours)} · ${num(e.utilization_pct)}%` }))} empty={tr('Nobody wrote hours down in these days.', 'لم يسجل أحد ساعات في هذه الأيام.')} />
                {r.ai_failure && <p role="alert" className="text-body-sm text-carbon-500">{aiNote(tr, r)}</p>}
                {r.assessment && <p dir="auto" className="text-body-sm text-carbon-800">{r.assessment}</p>}
                {people(tr('Too much:', 'حمل زائد:'), r.over_utilized)}{people(tr('Has room:', 'لديه متسع:'), r.under_utilized)}
                {r.recommendations.length > 0 && <ul dir="auto" className="list-disc space-y-1 ps-5 text-body-sm text-carbon-700">{r.recommendations.map((x: string) => <li key={x}>{x}</li>)}</ul>}
            </>}
        </div>
    );
}
export function LoadButton() {
    const { tr } = useWords();
    const dialogs = useDialogs();
    return <Button variant="secondary" onClick={() => dialogs.open(tr('Hours against capacity', 'الساعات مقابل الطاقة'), <Load />)}>{tr('Who has too much?', 'من لديه حمل زائد؟')}</Button>;
}
