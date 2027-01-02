'use client';

import { TextArea } from '@components/Controls';
import { ArrowRight, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container } from '@components/Landing/ui';
import Button from '@components/UI/Button';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { inputClass, post, Row, useRun, useWords, Words } from '@/modules/kit';

const QUESTIONS: { q: Words; options: Words[] }[] = [
    { q: ['What takes most of your day?', 'ما الذي يأخذ معظم يومك؟'], options: [['Answering customers', 'الرد على العملاء'], ['Following up on sales', 'متابعة المبيعات'], ['Invoices and collecting money', 'الفواتير وتحصيل المستحقات'], ['Marketing and posts', 'التسويق والمنشورات']] },
    { q: ['How do customers reach you most?', 'كيف يصل إليك العملاء غالبًا؟'], options: [['WhatsApp', 'واتساب'], ['Facebook and Instagram', 'فيسبوك وإنستجرام'], ['Phone calls', 'المكالمات الهاتفية'], ['Several places at once', 'أكثر من مكان في الوقت نفسه']] },
    { q: ['Where does your work go wrong most?', 'أين يتعطل العمل غالبًا؟'], options: [['Messages get lost', 'رسائل تضيع'], ['Nobody follows up', 'لا أحد يتابع'], ['I see the numbers too late', 'أرى الأرقام متأخرًا'], ['The same task is done by hand again and again', 'المهمة نفسها تتكرر يدويًا']] },
    { q: ['How big is your team?', 'كم عدد فريقك؟'], options: [['Just me', 'أنا فقط'], ['2 to 10 people', 'من 2 إلى 10 أشخاص'], ['11 to 50 people', 'من 11 إلى 50 شخصًا'], ['More than 50', 'أكثر من 50']] },
    { q: ['What do you want first?', 'ما الذي تريده أولًا؟'], options: [['Save time', 'توفير الوقت'], ['Sell more', 'زيادة المبيعات'], ['Happier customers', 'عملاء أكثر رضا'], ['See everything in one place', 'رؤية كل شيء في مكان واحد']] },
];

/** Five questions and a problem in the visitor's own words, each with a short answer. */
export default function Evaluate() {
    const { tr, say, lang, num } = useWords();
    const { busy, run } = useRun();
    const [step, setStep] = useState(0);
    const [answers, setAnswers] = useState<string[]>([]);
    const [reply, setReply] = useState<string | null>(null);
    const [problem, setProblem] = useState('');
    const title = useRef<HTMLHeadingElement>(null);
    const last = step === QUESTIONS.length;
    // The buttons that were pressed are gone after a step: the keyboard goes on from the new question.
    useEffect(() => { if (step) title.current?.focus(); }, [step]);

    const ask = (body: object) => run('ask', () => post<Row>('/api/public/evaluate', { ...body, language: lang }));
    const choose = async (text: string) => {
        setAnswers([...answers.slice(0, step), text]);
        setReply(null);
        const r = await ask({ action: 'mcq_response', question_index: step, answer_text: text });
        if (r) setReply(r.response);
    };
    const describe = async () => {
        setReply(null);
        const r = await ask({ action: 'freetext_response', user_message: problem.trim(), previous_answers: Object.fromEntries(answers.map((text, i) => [say(QUESTIONS[i].q), { text }])) });
        if (r) setReply(r.response);
    };
    const go = (to: number) => { setStep(to); setReply(null); };

    return (
        <MarketingLayout title={tr('Is it right for your business?', 'هل يناسب نشاطك؟')} description={tr('Answer five short questions and see how the platform fits your work.', 'أجب عن خمسة أسئلة قصيرة واعرف كيف تناسب المنصة عملك.')}>
            <MarketingHero eyebrow={tr('Two minutes', 'دقيقتان')} title={tr('Is it right for your business?', 'هل يناسب نشاطك؟')} subtitle={tr('Five short questions, no sign-up. Your answers are not saved.', 'خمسة أسئلة قصيرة من غير تسجيل. إجاباتك لا تُحفظ.')} />
            <Container className="pb-24 pt-4">
                <section aria-label={tr('Questions', 'الأسئلة')} className="rounded-2xl border border-carbon-200 bg-card p-5 sm:p-8">
                    <p className="text-xs font-medium text-carbon-500">{last ? tr('Last step', 'الخطوة الأخيرة') : tr(`Question ${num(step + 1)} of ${num(QUESTIONS.length)}`, `السؤال ${num(step + 1)} من ${num(QUESTIONS.length)}`)}</p>
                    <h2 ref={title} tabIndex={-1} className="mt-2 text-balance font-display text-h4 text-carbon-900 outline-none">{last ? tr('Tell us about one problem you want to solve', 'احكِ لنا عن مشكلة تريد حلها') : say(QUESTIONS[step].q)}</h2>
                    {last ? (
                        <form className="mt-5 space-y-3" onSubmit={(e) => { e.preventDefault(); void describe(); }}>
                            <TextArea required minLength={5} maxLength={2000} rows={4} dir="auto" aria-label={tr('Your problem', 'مشكلتك')} value={problem} onChange={(e) => setProblem(e.target.value)} placeholder={tr('For example: I lose track of who asked for a price.', 'مثال: أنسى من طلب عرض سعر.')} className={cn(inputClass, 'min-h-28 py-2.5')} />
                            <Button type="submit" loading={busy !== null}><Sparkles size={15} />{tr('How can it help?', 'كيف يمكن أن تساعد؟')}</Button>
                        </form>
                    ) : (
                        <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
                            {QUESTIONS[step].options.map((o) => {
                                const text = say(o);
                                const on = answers[step] === text;
                                return <button key={o[0]} type="button" aria-pressed={on} disabled={busy !== null} onClick={() => void choose(text)} className={cn('min-h-12 rounded-xl border px-4 py-3 text-start text-body-sm font-medium transition-colors disabled:opacity-60', on ? 'border-carbon-900 bg-carbon-50 text-carbon-900' : 'border-carbon-200 text-carbon-700 hover:border-carbon-400')}>{text}</button>;
                            })}
                        </div>
                    )}
                    <div aria-live="polite">
                        {busy !== null && <p className="mt-5 text-body-sm text-carbon-500">{tr('Thinking…', 'لحظة…')}</p>}
                        {reply && <p dir="auto" className="mt-5 whitespace-pre-line text-pretty rounded-xl bg-carbon-50 p-4 text-body-sm leading-relaxed text-carbon-800">{reply}</p>}
                    </div>
                    <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                        {step > 0 ? <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => go(step - 1)}>{tr('Back', 'السابق')}</Button> : <span />}
                        {/* An answer that did not come must not hold anybody up. */}
                        {!last && answers[step] && <Button size="sm" disabled={busy !== null} onClick={() => go(step + 1)}>{tr('Next', 'التالي')}<ArrowRight size={15} className="rtl:-scale-x-100" /></Button>}
                    </div>
                </section>
                {last && reply && (
                    <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
                        <Link href="/register" className="inline-flex h-11 items-center rounded-xl bg-carbon-900 px-5 text-body-sm font-semibold text-carbon-0 dark:text-carbon-50">{tr('Create a free account', 'أنشئ حسابًا مجانيًا')}</Link>
                        <Link href="/enterprise" className="text-body-sm font-semibold underline underline-offset-4">{tr('Talk to us', 'تحدث إلينا')}</Link>
                    </div>
                )}
            </Container>
        </MarketingLayout>
    );
}
