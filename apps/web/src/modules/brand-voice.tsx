'use client';

import axios from 'axios';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { Empty, Field, Form, Loading, Row, Section, useApi, useRun, useWords, type Words } from './kit';
import { type Answers, fromBank, missing, only, type Question, SCENES } from './onboarding/data';
import { Questions } from './onboarding/questions';
import { reasonOf, useLibraryRun } from './onboarding/run';
import { BySubject } from './onboarding/wizard';

const area = (name: string, label: Words, rows = 4, hint?: Words): Field => ({ name, label, type: 'textarea', rows, hint });
const VOICE: Field[] = [
    { name: 'brand_tagline', label: ['Tagline', 'الشعار'] },
    area('brand_voice_block', ['How the brand speaks', 'كيف تتحدث العلامة'], 8, ['Every section follows it.', 'تلتزم به كل الأقسام.']),
    area('domain_context', ['About the business', 'عن النشاط'], 4),
];
const SECTIONS: [string, Words][] = [['marketing', ['Marketing', 'التسويق']], ['support', ['Support', 'الدعم']], ['sales', ['Sales', 'المبيعات']], ['hr', ['HR', 'الموارد البشرية']], ['finance', ['Finance', 'المالية']], ['operations', ['Operations', 'العمليات']], ['legal', ['Legal', 'القانوني']], ['reputation', ['Reputation', 'السمعة']]];
const FULL: Field[] = SECTIONS.slice(0, 6).map(([key, name]) => area(`system_${key}`, name, 8));
const EXTRA: Field[] = SECTIONS.map(([key, name]) => area(`extra_${key}`, name, 3));

/** Where the brand stands on every scale that was answered, beside its own words. */
function Sound({ data, change }: { data: Row; change: () => void }) {
    const { tr, say, num } = useWords();
    const scales = (data.scene3_questions as Row[]).map(fromBank).filter((q) => q.scale && typeof data.scene3_answers?.[q.id] === 'number');
    if (!scales.length) return null;
    return (
        <Panel title={tr('How it sounds', 'كيف تبدو')} sub={tr('From your answers in the business profile.', 'من إجاباتك في ملف النشاط.')} action={data.may_edit && <Button size="sm" variant="secondary" onClick={change}>{tr('Change the answers', 'تعديل الإجابات')}</Button>}>
            <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
                {scales.map((q) => {
                    const { min, max, left, right } = q.scale!;
                    const at = Number(data.scene3_answers[q.id]);
                    const share = ((at - min) / Math.max(1, max - min)) * 100;
                    return (
                        <div key={q.id} className="min-w-0">
                            <p className="flex items-baseline justify-between gap-3 text-body-sm font-medium text-carbon-900"><span dir="auto" className="min-w-0">{say(q.label)}</span><span className="shrink-0 tabular-nums">{num(at)} / {num(max)}</span></p>
                            <div aria-hidden className="relative my-3 h-1.5 rounded-full bg-carbon-200"><span className="absolute inset-y-0 start-0 rounded-full bg-blaze-400" style={{ width: `${share}%` }} /><span className="absolute top-1/2 size-4 -translate-y-1/2 rounded-full border-2 border-card bg-pulse-600" style={{ insetInlineStart: `calc(${share}% - 8px)` }} /></div>
                            <div className="flex justify-between gap-4 text-xs text-carbon-500"><span dir="auto">{left && say(left)}</span><span dir="auto" className="text-end">{right && say(right)}</span></div>
                        </div>
                    );
                })}
            </div>
        </Panel>
    );
}

/** What the AI is told about how to speak. Saving adds a version; the ones before it stay. */
function Voice({ data, reload }: { data: Row; reload: () => void }) {
    const { tr, day } = useWords();
    const { notice } = useRun();
    const { persona } = data;
    const extra = Object.fromEntries(SECTIONS.map(([key]) => [`extra_${key}`, persona?.agent_instructions?.[key]]));
    const save = async (body: Row) => {
        const own = Object.fromEntries(Object.entries(body).filter(([k]) => !k.startsWith('extra_')));
        const more = Object.keys(body).some((k) => k.startsWith('extra_')) ? { agent_instructions: Object.fromEntries(SECTIONS.map(([key]) => [key, body[`extra_${key}`]])) } : {};
        return (await axios.put<Row>('/api/onboarding/persona', { ...own, ...more })).data;
    };
    const done = () => { notice(tr('Saved. The AI follows it from now on.', 'تم الحفظ. يلتزم به الذكاء الاصطناعي من الآن.')); reload(); };
    // A new version from elsewhere must show its own texts.
    const version = persona?.version ?? 0;
    return (
        <div className="space-y-5">
            {!persona && (
                <Empty
                    text={tr('The AI speaks in a general, professional voice for now. Finish the setup and it learns yours, or write it here yourself.', 'يتحدث الذكاء الاصطناعي الآن بنبرة مهنية عامة. أكمل الإعداد ليتعلم نبرتك، أو اكتبها هنا بنفسك.')}
                    action={data.may_edit && !data.completed && <Link href="/onboarding" className="inline-flex h-8 items-center rounded-lg bg-carbon-900 px-3 text-xs font-semibold text-carbon-0">{tr('Start the setup', 'بدء الإعداد')}</Link>}
                />
            )}
            <Panel title={tr('Voice', 'النبرة')} sub={persona && tr(`Version ${version}, ${day(persona.generated_at)}`, `الإصدار ${version}، ${day(persona.generated_at)}`)}>
                <fieldset disabled={!data.may_edit}><Form key={version} fields={VOICE} initial={persona ?? {}} keepEmpty save={save} onDone={done} /></fieldset>
            </Panel>
            <Panel title={tr('Extra instructions for each section', 'تعليمات إضافية لكل قسم')} sub={tr('They win over everything above them. Leave empty what needs none.', 'لها الأولوية على ما سبق. اترك ما لا يحتاج فارغًا.')}>
                <fieldset disabled={!data.may_edit}><Form key={version} fields={EXTRA} initial={extra} keepEmpty save={save} onDone={done} /></fieldset>
            </Panel>
            {persona && (
                <details className="rounded-2xl border border-carbon-200 bg-card">
                    <summary className="cursor-pointer px-5 py-4 text-body font-bold">{tr('Full instructions', 'التعليمات الكاملة')}</summary>
                    <div className="border-t border-carbon-100 p-5"><fieldset disabled={!data.may_edit}><Form key={version} fields={FULL} initial={persona} keepEmpty save={save} onDone={done} /></fieldset></div>
                </details>
            )}
        </div>
    );
}

const FIRST = SCENES.filter((s) => s.id === 'identity' || s.id === 'context');
const LATER = SCENES.slice(3).filter((s) => s.questions).map((s) => ({ ...s, questions: s.questions!.filter((q) => q.type !== 'contacts') }));

function Profile({ data, reload }: { data: Row; reload: () => void }) {
    const { tr, say, lang } = useWords();
    const { busy, run: act, notice } = useRun();
    const [answers, setAnswers] = useState<Answers>(() => ({ ...data.scene1, ...data.scene2, ...data.scene3_answers, ...data.answers }));
    const persona: Question[] = data.scene3_questions.map(fromBank);
    const library = useLibraryRun(data.generation, (end) => {
        notice(end.state === 'completed' ? tr(`The AI now works from your answers (version ${end.version}).`, `يعمل الذكاء الاصطناعي الآن بإجاباتك الجديدة (الإصدار ${end.version}).`) : reasonOf(end.error, lang) ?? tr('It could not be written. The version before it is still in use.', 'تعذرت الكتابة. الإصدار السابق ما زال مستخدمًا.'));
        reload();
    });
    const set = (id: string, value: unknown) => setAnswers((a) => ({ ...a, [id]: value }));
    const [identity, context] = FIRST.map((s) => s.questions!);
    const left = missing([...identity, ...context], answers).length;
    const working = library.run.state === 'running';
    const save = async () => {
        const r = await act('save', () => axios.put<Row>('/api/onboarding/profile', {
            scene1: only(identity, answers), scene2: only(context, answers), ...(persona.length ? { scene3_answers: only(persona, answers) } : {}), answers: only(LATER.flatMap((s) => s.questions), answers),
        }).then((x) => x.data));
        if (!r) return;
        notice(r.job_id ? tr('Saved. The AI is learning the new answers.', 'تم الحفظ. يتعلم الذكاء الاصطناعي الإجابات الجديدة.') : tr('Saved. The AI already knows these answers.', 'تم الحفظ. الذكاء الاصطناعي يعرف هذه الإجابات بالفعل.'));
        if (r.job_id) void library.follow(r.job_id);
    };
    return (
        <div className="space-y-5">
            {library.run.state === 'failed' && <p role="status" className="rounded-xl border border-carbon-200 bg-card px-4 py-3 text-body-sm text-carbon-700">{tr('The last writing failed; the version before it is still in use.', 'فشلت آخر كتابة، والإصدار السابق ما زال مستخدمًا.')} {reasonOf(library.run.error, lang)}</p>}
            <fieldset disabled={!data.may_edit} className="min-w-0 space-y-5">
                {FIRST.map((s) => <Panel key={s.id} title={say(s.title)}><Questions questions={s.questions!} answers={answers} onChange={set} /></Panel>)}
                {persona.length > 0 && <section><h2 className="mb-3 text-body font-bold">{say(SCENES[2].title)}</h2><BySubject questions={persona} answers={answers} onChange={set} /></section>}
                {LATER.map((s) => <Panel key={s.id} title={say(s.title)}><Questions questions={s.questions} answers={answers} onChange={set} /></Panel>)}
            </fieldset>
            {data.may_edit && (
                <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-end gap-3 border-t border-carbon-200 bg-carbon-50 px-4 py-3 sm:mx-0 sm:px-0">
                    <p aria-live="polite" className="me-auto inline-flex items-center gap-2 text-xs text-carbon-500">
                        {working ? <><Loader2 size={13} className="animate-spin" />{tr('The AI is learning the new answers', 'يتعلم الذكاء الاصطناعي الإجابات الجديدة')}{library.run.progress !== null && ` ${library.run.progress}%`}</> : left ? tr(`${left} required answers left`, `الإجابات المطلوبة المتبقية: ${left}`) : tr('The version in use stays until the new one is finished.', 'يبقى الإصدار الحالي مستخدمًا حتى يكتمل الجديد.')}
                    </p>
                    <Button disabled={left > 0 || working} loading={busy === 'save'} onClick={() => void save()}>{tr('Save', 'حفظ')}</Button>
                </div>
            )}
        </div>
    );
}

export default function BrandVoice() {
    const { data, error, reload } = useApi<Row>('/api/onboarding');
    return (
        <Section module="brand-voice" tabs={[{ key: 'voice', label: ['Voice', 'النبرة'] }, { key: 'profile', label: ['Business profile', 'ملف النشاط'] }]}>
            {(tab, go) => (!data ? <Loading error={error} reload={reload} /> : tab === 'voice' ? <div className="space-y-5"><Sound data={data} change={() => go('profile')} /><Voice data={data} reload={reload} /></div> : <Profile data={data} reload={reload} />)}
        </Section>
    );
}
