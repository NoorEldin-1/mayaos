'use client';

/** The conversation with the agent: what was said, what was done, and what waits for a yes. On its page and in the panel beside every other one. */
import { TextArea } from '@components/Controls';
import { AudioLines, Check, CircleAlert, ListChecks, Mic, Send, Volume2, VolumeX, X } from 'lucide-react';
import { lazy, ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import Loops from '@components/Brand/Loops';
import Button from '@components/UI/Button';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { answerCard, ask, Card, decide, Done, Turn, useAgent } from '@stores/useAgent';
import { Badge, Row, useWords } from './kit';
import { localize } from './messages';
import { ENTITIES } from './shared';
import { useVoice } from './voice';

const VoiceMode = lazy(() => import('./voice-mode'));

const plain = (v: unknown) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));
const box = 'rounded-2xl border border-carbon-200 bg-card p-4 text-body-sm';

function Details({ data }: { data: Row }) {
    const rows = Object.entries(data).filter(([, v]) => v !== null && v !== '');
    if (!rows.length) return null;
    return <dl className="mt-1.5 space-y-1">{rows.map(([k, v]) => <div key={k} className="flex gap-2"><dt dir="ltr" className="shrink-0 text-carbon-500">{k.replace(/_/g, ' ')}</dt><dd dir="auto" className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{plain(v)}</dd></div>)}</dl>;
}

/** What the agent wants to change in a record, in plain words, before anything happens. */
function Pending({ items, busy }: { items: Row[]; busy: string | null }) {
    const { tr, say, lang } = useWords();
    return (
        <div className={cn(box, 'border-carbon-300')}>
            <h3 className="text-body font-semibold">{tr('Confirm these changes', 'أكّد هذه التغييرات')}</h3>
            <ul className="mt-3 space-y-3">
                {items.map((p, i) => (
                    <li key={i} className="rounded-xl bg-carbon-50 p-3">
                        <b>{p.action === 'remember' ? tr('Remember', 'تذكّر') : p.action === 'draft_post' ? tr('New draft post', 'مسودة منشور جديدة') : `${p.action === 'create' ? tr('Add', 'إضافة') : tr('Change', 'تعديل')} ${ENTITIES[p.resource] ? say(ENTITIES[p.resource]) : p.resource}`}</b>
                        <Details data={Object.fromEntries(Object.entries(p.data).filter(([k]) => !k.endsWith('_id')))} />
                    </li>
                ))}
            </ul>
            <div className="mt-4 flex gap-2"><Button loading={busy === 'yes'} disabled={Boolean(busy)} onClick={() => void decide(true, lang)}>{tr('Do it', 'نفّذ')}</Button><Button variant="secondary" loading={busy === 'no'} disabled={Boolean(busy)} onClick={() => void decide(false, lang)}>{tr('Cancel', 'إلغاء')}</Button></div>
        </div>
    );
}

function Outcome({ r }: { r: Done }) {
    const { tr, say, lang } = useWords();
    const good = r.status === 'executed';
    const Icon = good ? Check : CircleAlert;
    return (
        <li className="flex gap-2.5">
            <Icon size={16} aria-hidden className={cn('mt-0.5 shrink-0', good ? 'text-success' : 'text-warning')} />
            <div className="min-w-0 flex-1">
                <p className="[overflow-wrap:anywhere]"><b className="font-medium">{say(r.label)}</b>{r.about && <span dir="auto" className="text-carbon-600"> · {r.about}</span>}{!good && <span className="sr-only"> {tr('was not done', 'لم يُنفذ')}</span>}</p>
                {!good && <p dir="auto" className="mt-0.5 text-carbon-600 [overflow-wrap:anywhere]">{localize(r.detail ?? '', lang)}</p>}
                {r.text && <p dir="auto" className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl bg-carbon-50 p-3 leading-relaxed [overflow-wrap:anywhere]">{r.text}</p>}
                {good && r.href && <Link href={r.href} className="mt-1 inline-block font-medium underline underline-offset-4 hover:text-carbon-600">{tr('Open the section', 'فتح القسم')}</Link>}
            </div>
        </li>
    );
}

const ENDED: Record<string, readonly [string, string]> = { rejected: ['Not done, as you chose.', 'لم يُنفذ كما اخترت.'], expired: ['This waited too long, so nothing was done. Ask for it again.', 'انتهت مهلة الانتظار ولم يُنفذ شيء. اطلبه مرة أخرى.'], running: ['Being done now…', 'يجري التنفيذ…'], failed: ['This was not finished.', 'لم يكتمل هذا.'] };

/** One thing the agent did, or a plan, or what it may only do after a yes. */
export function ActionCard({ card, busy }: { card: Card; busy: string | null }) {
    const { tr, say, num, lang } = useWords();
    if (card.results.length) return <ul className={cn(box, 'space-y-3')}>{card.results.map((r, i) => <Outcome key={i} r={r} />)}</ul>;
    const plan = card.kind === 'plan';
    const Steps = plan ? 'ol' : 'ul';
    const waits = card.status === 'pending';
    return (
        <div className={cn(box, waits && 'border-carbon-300')}>
            <h3 className="flex flex-wrap items-center gap-2 text-body font-semibold">
                {plan ? tr(`Plan in ${num(card.steps.length)} ${card.steps.length === 1 ? 'step' : 'steps'}`, `خطة من ${num(card.steps.length)} ${card.steps.length === 1 ? 'خطوة' : 'خطوات'}`) : tr('This needs your yes', 'يحتاج موافقتك')}
                {card.risk === 'critical' && <Badge tone="bad">{tr('Cannot be undone', 'لا يمكن التراجع')}</Badge>}
            </h3>
            <Steps className="mt-3 space-y-2">
                {card.steps.map((s, i) => <li key={i} className="rounded-xl bg-carbon-50 p-3"><b className="font-medium">{plan && <span className="tabular-nums text-carbon-500">{num(i + 1)}. </span>}{say(s.label)}</b><Details data={s.input} /></li>)}
            </Steps>
            {waits ? (
                <div className="mt-4 flex gap-2">
                    <Button loading={busy === `yes:${card.id}`} disabled={Boolean(busy)} onClick={() => void answerCard(card.id, true, lang)}>{plan ? tr('Run the plan', 'تنفيذ الخطة') : tr('Go ahead', 'موافق')}</Button>
                    <Button variant="secondary" loading={busy === `no:${card.id}`} disabled={Boolean(busy)} onClick={() => void answerCard(card.id, false, lang)}>{tr('Dismiss', 'تجاهل')}</Button>
                </div>
            ) : <p className="mt-3 text-carbon-600">{say(ENDED[card.status] ?? ENDED.failed)}</p>}
        </div>
    );
}

function Message({ m, cards, busy }: { m: Turn; cards: Card[]; busy: string | null }) {
    const { tr, say } = useWords();
    const mine = m.role === 'user';
    return (
        <div className="space-y-2">
            <div className={cn('w-fit max-w-[90%] rounded-2xl px-4 py-3 text-body-sm', mine ? 'ms-auto bg-carbon-900 text-carbon-0' : 'bg-carbon-100 text-carbon-900')}><p dir="auto" className="whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">{m.content}</p></div>
            {m.looked?.length ? <p className="text-xs text-carbon-500">{tr('Checked', 'راجع')}: {m.looked.map(say).join(' · ')}</p> : null}
            {(m.cards ?? []).map((id) => cards.find((c) => c.id === id)).filter((c) => c !== undefined).map((c) => <ActionCard key={c.id} card={c} busy={busy} />)}
        </div>
    );
}

/** `empty` is what stands there before the first word. */
export function Talk({ empty, className }: { empty: (say: (text: string) => void) => ReactNode; className?: string }) {
    const { tr, lang } = useWords();
    const { thread, sent, partial, busy, draft, planFirst, voice: spoken } = useAgent();
    const [aloud, setAloud] = useState(false);
    const voice = useVoice(lang);
    const end = useRef<HTMLDivElement>(null);
    const read = useRef(aloud);
    read.current = aloud;
    // Without braces the promise newer browsers return here would be taken for a clean-up.
    useEffect(() => { void end.current?.scrollIntoView({ block: 'nearest' }); }, [thread, sent, partial]);
    useEffect(() => () => voice.stop(), [voice.stop]);

    const say = async (text: string) => {
        const answer = await ask(text, lang);
        if (answer && read.current) void voice.speak(answer);
    };
    const messages: Turn[] = thread?.messages ?? [];
    return (
        <section aria-label={tr('Conversation', 'المحادثة')} className={cn('flex flex-col', className)}>
            <div aria-live="polite" className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
                {!messages.length && !sent && empty((text) => void say(text))}
                {messages.map((m, i) => <Message key={i} m={m} cards={thread!.cards} busy={busy} />)}
                {sent && <Message m={{ role: 'user', content: sent }} cards={[]} busy={busy} />}
                {sent && partial && <Message m={{ role: 'assistant', content: partial }} cards={[]} busy={busy} />}
                {busy === 'say' && !partial && <p role="status" className="flex items-center gap-3 text-body-sm text-carbon-500"><Loops size={34} className="motion-safe:animate-[spin_2.4s_linear_infinite]" />{tr('Looking through your workspace…', 'يراجع مساحة عملك…')}</p>}
                {thread && thread.pending?.length > 0 && !sent && <Pending items={thread.pending} busy={busy} />}
                <div ref={end} />
            </div>
            <form onSubmit={(e) => { e.preventDefault(); void say(draft); }} className="border-t border-carbon-100 p-3">
                <div className="field-box rounded-2xl border border-carbon-200 bg-card">
                    <TextArea chat dir="auto" rows={3} maxLength={4000} value={draft} onChange={(e) => useAgent.setState({ draft: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void say(draft); } }} aria-label={tr('Your message', 'رسالتك')} placeholder={voice.listening ? tr('Listening…', 'أسمعك…') : tr('Write or speak', 'اكتب أو تحدث')} className="block w-full bg-transparent px-4 pb-1 pt-3 text-sm leading-relaxed text-carbon-900 outline-none placeholder:text-carbon-400" />
                    <div className="flex flex-wrap items-center gap-1 px-2 pb-2">
                        <Button type="button" size="sm" variant="ghost" className="px-2" onClick={() => { voice.stop(); setAloud(false); useAgent.setState({ voice: true }); }}><AudioLines size={14} />{tr('Voice conversation', 'محادثة صوتية')}</Button>
                        <Button type="button" size="sm" variant="ghost" className={cn('px-2', planFirst && 'bg-carbon-100 text-carbon-900')} aria-pressed={planFirst} title={tr('Shows the steps before anything is done', 'يعرض الخطوات قبل تنفيذ أي شيء')} onClick={() => useAgent.setState({ planFirst: !planFirst })}><ListChecks size={14} />{tr('Plan first', 'الخطة أولًا')}</Button>
                        <Button type="button" size="sm" variant="ghost" className={cn('px-2', aloud && 'bg-carbon-100 text-carbon-900')} aria-pressed={aloud} onClick={() => { if (aloud) voice.stop(); setAloud(!aloud); }}>{aloud ? <Volume2 size={14} /> : <VolumeX size={14} />}{tr('Read answers aloud', 'قراءة الردود بصوت')}</Button>
                        <span className="ms-auto flex items-center gap-2">
                            {voice.canListen && <Button type="button" variant={voice.listening ? 'danger' : 'secondary'} className="px-3" aria-label={voice.listening ? tr('Stop listening', 'إيقاف الاستماع') : tr('Speak', 'تحدث')} onClick={() => { if (voice.listening) voice.stop(); else void voice.listen().then((said) => { if (said) void say(said); }); }}>{voice.listening ? <X size={16} /> : <Mic size={16} />}</Button>}
                            <Button type="submit" className="px-3" disabled={!draft.trim() || Boolean(busy)} aria-label={tr('Send', 'إرسال')}><Send size={16} className="rtl:-scale-x-100" /></Button>
                        </span>
                    </div>
                </div>
            </form>
            {spoken && <Suspense><VoiceMode onClose={() => useAgent.setState({ voice: false })} /></Suspense>}
        </section>
    );
}
