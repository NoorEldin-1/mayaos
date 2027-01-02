'use client';

import axios from 'axios';
import { ArrowLeft, ArrowRight, Check, Loader2, RotateCw, Sparkles, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Logo from '@components/Brand/Logo';
import Loops from '@components/Brand/Loops';
import { useNewPassword } from '@components/Layout/AppLayout';
import Button from '@components/UI/Button';
import Modal from '@components/UI/Modal';
import Tabs from '@components/UI/Tabs';
import ThemeLangSwitcher from '@components/UI/ThemeLangSwitcher';
import Toast from '@components/UI/Toast';
import { Head, router } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Badge, Loading, post, Row, useApi, useRun, useWords } from '../kit';
import { Library } from '../knowledge';
import { type Answers, AXES, fromBank, isAnswered, missing, moduleName, only, type Question, questionsOf, SCENES, suggested } from './data';
import { Questions } from './questions';
import { reasonOf, type Run, useLibraryRun } from './run';

const LATER = SCENES.slice(3).flatMap((s) => s.questions ?? []);
const RECOMMENDED = [
    [['Products or services, with prices', 'المنتجات أو الخدمات بأسعارها'], 2], [['Common questions', 'الأسئلة الشائعة'], 2], [['Company policies', 'سياسات الشركة'], 1], [['Case studies', 'قصص نجاح'], 0], [['Technical details', 'المواصفات الفنية'], 0], [['Company brochure', 'تعريف بالشركة'], 0],
] as const;

export default function Wizard() {
    const { tr } = useWords();
    const { data, error, reload } = useApi<Row>('/api/onboarding');
    useNewPassword();
    useEffect(() => {
        if (data?.completed) void router.visit('/dashboard');
    }, [data?.completed]);
    let body: ReactNode;
    if (!data) body = <div className="mx-auto w-full max-w-3xl p-6"><Loading error={error} reload={reload} /></div>;
    else if (data.completed) body = null;
    else if (!data.may_edit) {
        body = (
            <div className="mx-auto max-w-md space-y-4 p-8 text-center">
                <p className="text-pretty text-body text-carbon-700">{tr('An admin of this workspace does the setup. You can already use the sections open to you.', 'إعداد مساحة العمل يقوم به أحد المديرين. يمكنك استخدام الأقسام المتاحة لك الآن.')}</p>
                <Button onClick={() => void router.visit('/dashboard')}>{tr('Go to the workspace', 'الذهاب إلى مساحة العمل')}</Button>
            </div>
        );
    } else body = <Steps saved={data} />;
    return (
        <div className="flex h-dvh flex-col bg-carbon-50 font-sans text-carbon-900">
            <Head title={tr('Set up your workspace', 'إعداد مساحة العمل')} />
            {body}
            <Modal />
            <Toast />
        </div>
    );
}

function Steps({ saved }: { saved: Row }) {
    const { tr, say, lang } = useWords();
    const { busy, run: act } = useRun();
    const [step, setStep] = useState(() => Math.min(Math.max(saved.current_scene - 1, 0), SCENES.length - 1));
    const [answers, setAnswers] = useState<Answers>(() => ({ ...saved.scene1, ...saved.scene2, ...saved.scene3_answers, ...saved.answers }));
    const [persona, setPersona] = useState<{ state: 'idle' | 'loading' | 'ready' | 'error'; questions: Question[]; plain: boolean }>(() => {
        const questions = (saved.scene3_questions as Row[]).map(fromBank);
        return { state: questions.length ? 'ready' : 'idle', questions, plain: false };
    });
    const [hints, setHints] = useState<Record<string, { hint: string; examples: string[] }>>({});
    const library = useLibraryRun(saved.generation);
    /** The answers the library was last written from, so that looking back does not pay for the same one again. */
    const written = useRef<string | null>(saved.generation?.status === 'completed' || saved.generation?.status === 'running' ? JSON.stringify(only(persona.questions, answers)) : null);
    const scroller = useRef<HTMLElement>(null);
    const scene = SCENES[step];
    const about = { industry: (answers.industry as string) ?? null, company_name: (answers.name as string)?.slice(0, 160) ?? null, region: (answers.region as string) ?? null, language: lang };

    // One hint for each step and language, asked for once.
    const asked = useRef(new Set<string>());
    const key = `${scene.id}:${lang}`;
    useEffect(() => {
        if (!scene.known || !saved.ai_ready || asked.current.has(key)) return;
        asked.current.add(key);
        axios.post<Row>('/api/onboarding/scene-hint', { scene_name: scene.known, ...about }).then(
            ({ data }) => { if (!data.ai_failure) setHints((h) => ({ ...h, [key]: data as { hint: string; examples: string[] } })); },
            () => undefined,
        );
        // Typing in the step must not ask again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);

    const ask = () => {
        setPersona((p) => ({ ...p, state: 'loading' }));
        post('/api/onboarding/generate-questions', { scene1: only(questionsOf('identity'), answers), scene2: only(questionsOf('context'), answers), language: lang }).then(
            (r) => setPersona({ state: 'ready', questions: r.questions.map(fromBank), plain: r.ai_failure }),
            () => setPersona((p) => ({ ...p, state: 'error' })),
        );
    };
    useEffect(() => {
        if (scene.id === 'persona' && persona.state === 'idle') ask();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [scene.id, persona.state]);

    const set = (id: string, value: unknown) => setAnswers((a) => ({ ...a, [id]: value }));
    const enhance = async (id: string) => {
        const r = await act('enhance', () => post('/api/onboarding/enhance-field', { field: id, current_value: String(answers[id] ?? ''), industry: about.industry, company_name: about.company_name }));
        if (r?.ai_failure) await act('enhance', () => Promise.reject(new Error('The AI gave nothing back')));
        else if (r) set(id, r.enhanced);
    };
    const suggest = async (id: 'goals' | 'modules') => {
        const r = await act('suggest', () => post('/api/onboarding/suggest-setup', about), tr('Filled in. Change what does not fit.', 'تم ملء الاقتراحات. غيّر ما لا يناسبك.'));
        if (r) setAnswers((a) => ({ ...a, ...suggested(id, r) }));
    };

    const questions = scene.questions ?? (scene.id === 'persona' ? persona.questions : []);
    const left = missing(questions, answers).length;
    const may = scene.id === 'persona' ? persona.state === 'ready' && left === 0 : left === 0;
    const open = (next: number) => {
        setStep(next);
        scroller.current?.scrollTo({ top: 0 });
    };

    /** `stay` keeps this step as the one to come back to. */
    const save = (stay: boolean) => {
        if (scene.id === 'identity' || scene.id === 'context') return post('/api/onboarding/save-scene', { scene: step + 1, answers: only(questions, answers), current_scene: stay ? step + 1 : step + 2 });
        if (scene.id === 'persona') return post('/api/onboarding/save-answers', { answers: only(questions, answers), stay });
        return post('/api/onboarding/save-progress', { scene: stay ? step : step + 1, answers: only(LATER, answers) });
    };
    const next = async () => {
        if (scene.id === 'launch') {
            if (await act('next', () => post('/api/onboarding/complete', { answers: only(LATER, answers) }))) void router.visit('/dashboard');
            return;
        }
        if (!(await act('next', () => save(false)))) return;
        if (scene.id === 'persona') {
            const now = JSON.stringify(only(questions, answers));
            if (written.current !== now || library.run.state === 'failed') {
                written.current = now;
                void library.start();
            }
        }
        open(step + 1);
    };
    const leave = async () => {
        if (scene.id === 'launch' || (await act('leave', () => save(true)))) void router.visit('/dashboard');
    };

    const hint = hints[key];
    const note = scene.id === 'launch' ? null
        : scene.id === 'persona' && persona.state !== 'ready' ? null
        : left ? tr(left === 1 ? '1 required answer left' : `${left} required answers left`, `الإجابات المطلوبة المتبقية: ${left}`)
        : scene.optional ? tr('Optional, you can go on', 'اختياري، يمكنك المتابعة') : tr('All set', 'اكتملت الإجابات');
    const suggestion = scene.id === 'goals' || scene.id === 'modules' ? scene.id : null;

    return (
        <>
            <header className="shrink-0 border-b border-carbon-200 bg-card">
                <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
                    <Logo href={null} size="sm" showName={false} />
                    <p className="text-body-sm font-medium text-carbon-600">{tr(`Step ${step + 1} of ${SCENES.length}`, `الخطوة ${step + 1} من ${SCENES.length}`)}</p>
                    {library.run.state === 'running' && scene.id !== 'launch' && <span role="status" className="hidden items-center gap-1.5 text-xs text-carbon-500 sm:inline-flex"><Loader2 size={13} className="animate-spin" />{tr('Preparing your AI', 'جارٍ تجهيز الذكاء الاصطناعي')}</span>}
                    <ThemeLangSwitcher variant="app" className="ms-auto" />
                    <Button variant="ghost" size="sm" loading={busy === 'leave'} onClick={() => void leave()}>{tr('Save and exit', 'حفظ وخروج')}</Button>
                </div>
                <div role="progressbar" aria-label={tr('Progress', 'التقدم')} aria-valuemin={1} aria-valuemax={SCENES.length} aria-valuenow={step + 1} className="flex gap-1 px-4 pb-2 sm:px-6">
                    {SCENES.map((s, i) => <span key={s.id} className={cn('h-1 flex-1 rounded-full', i <= step ? 'bg-carbon-900' : 'bg-carbon-200')} />)}
                </div>
            </header>

            <main ref={scroller} className="scrollbar-custom min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
                    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                        <Loops size={72} thin lit={Math.floor(((step + 1) / SCENES.length) * 3)} className="self-center" />
                        <div className="min-w-0 flex-1 basis-60">
                            <h1 className="text-pretty font-display text-h2 font-bold">{say(scene.title)}</h1>
                            <p className="mt-1 max-w-xl text-pretty text-body-sm text-carbon-600">{say(scene.sub)}</p>
                        </div>
                        {suggestion && saved.ai_ready && <Button variant="secondary" size="sm" loading={busy === 'suggest'} onClick={() => void suggest(suggestion)}>{busy !== 'suggest' && <Sparkles size={14} />}{tr('Suggest for me', 'اقترح لي')}</Button>}
                    </div>
                    {(hint || scene.tip) && (
                        <div className="mb-6 border-s-2 border-carbon-300 ps-3 text-body-sm text-carbon-600">
                            <p dir="auto" className="text-pretty">{hint?.hint ?? say(scene.tip!)}</p>
                            {hint?.examples.length ? <ul className="mt-1 text-carbon-500">{hint.examples.map((e) => <li key={e} dir="auto">{e}</li>)}</ul> : null}
                        </div>
                    )}
                    {scene.id === 'persona' ? <Persona persona={persona} answers={answers} onChange={set} onRetry={ask} />
                        : scene.id === 'knowledge' ? <Documents />
                        : scene.id === 'launch' ? <Launch run={library.run} answers={answers} ready={saved.ai_ready} onRetry={() => void library.start()} />
                        : <div className="rounded-2xl border border-carbon-200 bg-card p-4 sm:p-6"><Questions questions={questions} answers={answers} onChange={set} onEnhance={saved.ai_ready ? enhance : undefined} /></div>}
                </div>
            </main>

            <footer className="shrink-0 border-t border-carbon-200 bg-card">
                <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
                    {step > 0 && <Button variant="secondary" onClick={() => open(step - 1)}><ArrowLeft size={16} className="rtl:-scale-x-100" />{tr('Back', 'رجوع')}</Button>}
                    <p aria-live="polite" className="min-w-0 flex-1 text-end text-xs text-carbon-500">{note}</p>
                    <Button disabled={!may} loading={busy === 'next'} onClick={() => void next()}>{scene.id === 'launch' ? tr('Open the workspace', 'فتح مساحة العمل') : tr('Continue', 'متابعة')}{scene.id !== 'launch' && <ArrowRight size={16} className="rtl:-scale-x-100" />}</Button>
                </div>
            </footer>
        </>
    );
}

/** The questions by subject, with what is still open in each. */
export function BySubject({ questions, answers, onChange }: { questions: Question[]; answers: Answers; onChange: (id: string, value: unknown) => void }) {
    const { tr, say, num } = useWords();
    const axes = useMemo(() => Object.keys(AXES).filter((a) => questions.some((q) => q.axis === a)), [questions]);
    const [chosen, setChosen] = useState(axes[0]);
    const axis = axes.includes(chosen) ? chosen : axes[0];
    if (!axis) return null;
    const of = (a: string) => questions.filter((q) => q.axis === a);
    const answered = questions.filter((q) => isAnswered(q, answers[q.id])).length;
    const following = axes[axes.indexOf(axis) + 1];
    return (
        <div>
            <p className="mb-3 text-body-sm tabular-nums text-carbon-600">{tr(`${num(answered)} of ${num(questions.length)} answered`, `أجبت عن ${num(answered)} من ${num(questions.length)}`)}</p>
            <Tabs
                className="mb-4" active={axis} onChange={setChosen} ariaLabel={tr('Subjects', 'المواضيع')}
                tabs={axes.map((a) => ({ key: a, label: say(AXES[a]), count: missing(of(a), answers).length, icon: of(a).every((q) => isAnswered(q, answers[q.id])) ? <Check size={14} aria-label={tr('Done', 'اكتمل')} /> : undefined }))}
            />
            <div className="rounded-2xl border border-carbon-200 bg-card p-4 sm:p-6"><Questions key={axis} questions={of(axis)} answers={answers} onChange={onChange} /></div>
            {following && <div className="mt-4 flex justify-end"><Button type="button" variant="secondary" size="sm" onClick={() => setChosen(following)}>{tr('Next subject', 'الموضوع التالي')}: {say(AXES[following])}</Button></div>}
        </div>
    );
}

function Persona({ persona, answers, onChange, onRetry }: { persona: { state: string; questions: Question[]; plain: boolean }; answers: Answers; onChange: (id: string, value: unknown) => void; onRetry: () => void }) {
    const { tr } = useWords();
    if (persona.state === 'error') {
        return (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-carbon-200 bg-card p-5">
                <p className="text-body-sm text-carbon-700">{tr('The questions could not be prepared. Your earlier answers are saved.', 'تعذر تجهيز الأسئلة. إجاباتك السابقة محفوظة.')}</p>
                <Button size="sm" variant="secondary" onClick={onRetry}><RotateCw size={14} />{tr('Try again', 'إعادة المحاولة')}</Button>
            </div>
        );
    }
    if (persona.state !== 'ready') return <div role="status" className="flex items-center gap-3 rounded-2xl border border-carbon-200 bg-card p-6 text-body-sm text-carbon-600"><Loader2 size={18} className="shrink-0 animate-spin" />{tr('Choosing the questions that fit your business. This can take a minute.', 'نختار الأسئلة المناسبة لنشاطك. قد يستغرق ذلك دقيقة.')}</div>;
    return (
        <>
            {persona.plain && <p role="status" className="mb-4 rounded-lg border border-carbon-200 bg-card px-4 py-3 text-body-sm text-carbon-600">{tr('These are our standard questions, because the AI could not adapt them right now. Your answers count just the same.', 'هذه أسئلتنا الأساسية لأن الذكاء الاصطناعي لم يتمكن من تخصيصها الآن. إجاباتك لها القيمة نفسها.')}</p>}
            <BySubject questions={persona.questions} answers={answers} onChange={onChange} />
        </>
    );
}

function Documents() {
    const { tr, say } = useWords();
    return (
        <div className="space-y-6">
            <section aria-label={tr('What helps most', 'الأكثر فائدة')}>
                <h2 className="mb-2 text-body-sm font-semibold">{tr('What helps most', 'الأكثر فائدة')}</h2>
                <ul className="flex flex-wrap gap-2">
                    {RECOMMENDED.map(([words, weight]) => <li key={words[0]} className="inline-flex items-center gap-2 text-body-sm text-carbon-700"><Badge tone={weight === 2 ? 'good' : 'neutral'}>{say(words)}</Badge></li>)}
                </ul>
            </section>
            <Library />
        </div>
    );
}

function Launch({ run, answers, ready, onRetry }: { run: Run; answers: Answers; ready: boolean; onRetry: () => void }) {
    const { tr, say, lang, num } = useWords();
    const { data } = useApi<Row>('/api/knowledge');
    const documents = data ? data.files.length + data.documents.length : 0;
    const modules = (answers.modules as string[] | undefined) ?? [];
    const reason = reasonOf(run.error, lang);
    const ai = run.state === 'completed' ? 'done' : run.state === 'running' ? 'wait' : run.state === 'failed' ? 'bad' : 'none';
    const rows: { name: string; note?: string; state: string }[] = [
        { name: tr('The voice of your brand', 'نبرة علامتك'), state: ai }, { name: tr('Instructions for marketing', 'تعليمات التسويق'), state: ai }, { name: tr('Instructions for support and sales', 'تعليمات الدعم والمبيعات'), state: ai },
        { name: tr('Your documents', 'مستنداتك'), note: documents ? num(documents) : tr('None yet, optional', 'لا يوجد بعد، اختياري'), state: documents ? 'done' : 'none' },
        { name: tr('Where you begin', 'من أين تبدأ'), note: modules.map((m) => say(moduleName(m))).join(lang === 'ar' ? '، ' : ', ') || tr('Not chosen', 'لم تختر'), state: modules.length ? 'done' : 'none' },
    ];
    return (
        <div className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">
            <div className="p-5 sm:p-6" aria-live="polite">
                {run.state === 'completed' && <><h2 className="text-body font-bold">{tr('Your AI is ready', 'الذكاء الاصطناعي جاهز')}</h2><p className="mt-1 text-body-sm text-carbon-600">{tr('Every section now writes in your voice.', 'كل الأقسام تكتب الآن بنبرتك.')}</p></>}
                {run.state === 'running' && (
                    <>
                        <h2 className="flex items-center gap-2 text-body font-bold"><Loader2 size={16} className="animate-spin" />{tr('Preparing your AI', 'جارٍ تجهيز الذكاء الاصطناعي')}</h2>
                        <p className="mt-1 text-body-sm text-carbon-600">{tr('It takes a few minutes. You can open the workspace now; it goes on by itself.', 'يستغرق ذلك بضع دقائق. يمكنك فتح مساحة العمل الآن وسيكتمل وحده.')}</p>
                        {run.progress !== null && <div role="progressbar" aria-label={tr('Preparing your AI', 'جارٍ تجهيز الذكاء الاصطناعي')} aria-valuenow={run.progress} aria-valuemin={0} aria-valuemax={100} className="mt-3 h-1.5 overflow-hidden rounded-full bg-carbon-100"><div className="h-full rounded-full bg-carbon-900 transition-[width] duration-500" style={{ width: `${run.progress}%` }} /></div>}
                    </>
                )}
                {(run.state === 'failed' || run.state === 'idle') && (
                    <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                            <h2 className="text-body font-bold">{run.state === 'failed' ? tr('Your AI could not be prepared', 'تعذر تجهيز الذكاء الاصطناعي') : tr('Your AI is not prepared yet', 'لم يُجهّز الذكاء الاصطناعي بعد')}</h2>
                            <p className="mt-1 text-pretty text-body-sm text-carbon-600">{tr('Your answers are saved. You can try now, or later from Brand voice.', 'إجاباتك محفوظة. يمكنك المحاولة الآن، أو لاحقًا من «صوت العلامة».')}</p>
                            {reason && <p dir="auto" className="mt-1 text-body-sm text-error">{reason}</p>}
                            {!ready && <p className="mt-1 text-body-sm text-carbon-600">{tr('The AI is not set up on this platform yet.', 'الذكاء الاصطناعي غير مُعد على المنصة بعد.')}</p>}
                        </div>
                        {ready && <Button size="sm" variant="secondary" onClick={onRetry}><RotateCw size={14} />{tr('Try again', 'إعادة المحاولة')}</Button>}
                    </div>
                )}
            </div>
            <ul className="space-y-3 p-5 sm:p-6">
                {rows.map((r) => (
                    <li key={r.name} className="flex items-start gap-3 text-body-sm">
                        <span className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full', r.state === 'done' ? 'bg-success-bg text-success' : r.state === 'bad' ? 'bg-error-bg text-error' : 'bg-carbon-100 text-carbon-400')} aria-hidden>
                            {r.state === 'wait' ? <Loader2 size={12} className="animate-spin" /> : r.state === 'bad' ? <TriangleAlert size={12} /> : r.state === 'done' ? <Check size={12} strokeWidth={3} /> : null}
                        </span>
                        <span className="min-w-0 flex-1 font-medium text-carbon-800">{r.name}</span>
                        {r.note && <span dir="auto" className="max-w-[55%] text-end text-carbon-500">{r.note}</span>}
                    </li>
                ))}
            </ul>
        </div>
    );
}
