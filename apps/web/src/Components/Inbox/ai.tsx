'use client';

/** Everything in the inbox that reads or writes with AI, and the WhatsApp templates. */
import { Check } from '@components/Controls';
import axios from 'axios';
import { ArrowRight, Bot, Frown, Meh, Pause, Play, Smile, Sparkles, UserRound, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Badge, Empty, Field, Form, inputClass, Loading, Option, patch, post, Row, useApi, useDialogs, useIsAdmin, useRun, useWords, Words } from '@/modules/kit';
import { localize } from '@/modules/messages';
import { channelName, type Channel, type Conversation } from './parts';

export interface Insights { sentiment: 'positive' | 'neutral' | 'negative'; summary: string; wants: string; next_step: string; reply: string; labels: string[]; at: string; last_message_id: string | null }

const MODES: readonly Option[] = [
    ['off', ['Off', 'متوقف']], ['draft', ['Prepares a draft, a person sends it', 'يجهز مسودة ويرسلها موظف']], ['auto', ['Answers customers by itself', 'يرد على العملاء بنفسه']],
];
const FIELDS: Field[] = [
    { name: 'mode', label: ['What it does', 'ماذا يفعل'], type: 'select', options: MODES },
    { name: 'hours', label: ['When', 'متى'], type: 'select', options: [['always', ['All the time', 'طوال الوقت']], ['closed', ['Only outside opening hours', 'خارج ساعات العمل فقط']]], half: true, when: (v) => v.mode !== 'off', hint: ['Opening hours are set in Voice.', 'تُضبط ساعات العمل من قسم المكالمات.'] },
    { name: 'max_replies', label: ['Replies per conversation in a day', 'عدد الردود في المحادثة يوميًا'], type: 'number', step: '1', half: true, when: (v) => v.mode === 'auto', hint: ['Then a person takes over.', 'بعدها يتولى موظف.'] },
    { name: 'channels', label: ['Channels', 'القنوات'], type: 'custom', when: (v) => v.mode !== 'off', render: (value, onChange) => <ChannelBoxes value={value} onChange={onChange} /> },
    { name: 'tone', label: ['Tone', 'الأسلوب'], hint: ['For example: friendly, Egyptian Arabic, no emojis.', 'مثال: ودود، بالعامية المصرية، بلا رموز تعبيرية.'], when: (v) => v.mode !== 'off' },
    { name: 'instructions', label: ['What it should know', 'ما يجب أن يعرفه'], type: 'textarea', rows: 5, when: (v) => v.mode !== 'off', hint: ['It also reads the published help articles, the products and the opening hours. It never makes up prices or promises.', 'يقرأ أيضًا مقالات المساعدة المنشورة والمنتجات وساعات العمل، ولا يخترع أسعارًا أو وعودًا.'] },
    { name: 'handoff_message', label: ['Message when a person must take over', 'رسالة عند التحويل إلى موظف'], type: 'textarea', rows: 2, when: (v) => v.mode === 'auto', hint: ['Empty sends a short standard message in the language of the customer.', 'إذا تركتها فارغة تُرسل رسالة قصيرة جاهزة بلغة العميل.'] },
    { name: 'open_ticket', label: ['Also open a support ticket', 'فتح تذكرة دعم أيضًا'], type: 'switch', when: (v) => v.mode === 'auto' },
];

const CHANGED = 'inbox-agent-changed';
/** What the agent does now, read again after somebody changes it here. */
function useAgentMode(): string | undefined {
    const { data, reload } = useApi<Row>('/api/inbox/agent');
    useEffect(() => {
        window.addEventListener(CHANGED, reload);
        return () => window.removeEventListener(CHANGED, reload);
    }, [reload]);
    return data?.mode;
}

function ChannelBoxes({ value, onChange }: { value: Channel[] | null; onChange: (v: Channel[]) => void }) {
    const { lang } = useWords();
    const all: Channel[] = ['whatsapp', 'messenger', 'instagram', 'telegram', 'sms', 'email', 'x'];
    // The rest only when somebody asks for them: a mailbox holds much that is not from customers.
    const on = value?.length ? value : all.slice(0, 3);
    return (
        <div className="flex flex-wrap gap-x-5 gap-y-2">
            {all.map((c) => <label key={c} className="flex items-center gap-2 text-sm"><Check type="checkbox" checked={on.includes(c)} disabled={on.length === 1 && on[0] === c} onChange={() => onChange(on.includes(c) ? on.filter((x) => x !== c) : [...on, c])} />{channelName(c, lang)}</label>)}
        </div>
    );
}

function AgentSettings() {
    const { tr, num, label } = useWords();
    const admin = useIsAdmin();
    const { busy, run } = useRun();
    const { data, error, reload, setData } = useApi<Row>('/api/inbox/agent');
    const [question, setQuestion] = useState('');
    const [answer, setAnswer] = useState<Row | null>(null);
    if (!data) return <Loading error={error} reload={reload} />;
    return (
        <div className="space-y-6">
            <p className="text-pretty text-body-sm text-carbon-600">{tr('It answers from your help articles, products and opening hours. When it is not sure, or the customer is upset or wants to pay or cancel, it stops and calls a person.', 'يرد من مقالات المساعدة والمنتجات وساعات العمل. وإذا لم يكن متأكدًا، أو كان العميل منزعجًا أو يريد الدفع أو الإلغاء، يتوقف وينادي موظفًا.')}</p>
            <dl className="grid grid-cols-3 gap-2 text-center">
                {([[tr('Answered in 30 days', 'ردود خلال 30 يومًا'), data.answered], [tr('Waiting for a person', 'تنتظر موظفًا'), data.waiting], [tr('Help articles', 'مقالات المساعدة'), data.articles]] as [string, number][]).map(([name, n]) => <div key={name} className="flex flex-col-reverse rounded-xl bg-carbon-50 px-2 py-3"><dt className="text-xs text-carbon-500">{name}</dt><dd className="text-lg font-semibold tabular-nums">{num(n)}</dd></div>)}
            </dl>
            <p className="text-body-sm"><Link href="/operations-hub#hub" className="font-medium text-carbon-600 underline underline-offset-2 hover:text-carbon-900">{tr('What it may do alone, and its limits', 'ما يفعله وحده وحدوده')}</Link></p>
            {!data.ai && <p role="note" className="rounded-lg bg-warning-bg px-3 py-2 text-body-sm">{tr('AI is switched off on this platform, so the agent cannot answer yet.', 'الذكاء الاصطناعي متوقف على المنصة، لذلك لا يستطيع الوكيل الرد بعد.')}</p>}
            {data.articles === 0 && <p role="note" className="rounded-lg bg-carbon-50 px-3 py-2 text-body-sm text-carbon-700">{tr('It has no help articles to read yet, so it will pass most questions to a person.', 'لا توجد مقالات مساعدة ليقرأها بعد، لذلك سيحول أغلب الأسئلة إلى موظف.')} <Link href="/support#articles" className="font-medium underline underline-offset-2">{tr('Write articles', 'كتابة مقالات')}</Link></p>}
            {admin ? (
                <>
                    <Form fields={FIELDS} initial={{ ...data, channels: data.channels }} keepEmpty save={(body) => run('save', () => axios.put('/api/inbox/agent', { ...body, ...(body.max_replies === null ? { max_replies: 8 } : {}) }).then((r) => { setData(r.data); window.dispatchEvent(new Event(CHANGED)); return r.data; }), tr('Saved', 'تم الحفظ'))} />
                    <section className="space-y-3 border-t border-carbon-100 pt-5">
                        <h3 className="text-body-sm font-semibold">{tr('Try it', 'جربه')}</h3>
                        <p className="text-xs text-carbon-500">{tr('Ask what a customer would ask. Nothing is sent. Save your changes first.', 'اسأل ما قد يسأله العميل. لن يُرسل شيء. احفظ تعديلاتك أولًا.')}</p>
                        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run('try', () => post('/api/inbox/agent/try', { text: question })).then((r) => r && setAnswer(r)); }}>
                            <input dir="auto" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={1000} aria-label={tr('Question of a customer', 'سؤال من عميل')} placeholder={tr('What are your opening hours?', 'ما هي ساعات العمل؟')} className={cn(inputClass, 'h-10')} />
                            <Button type="submit" variant="secondary" loading={busy === 'try'} disabled={!question.trim() || !data.ai}>{tr('Ask', 'اسأل')}</Button>
                        </form>
                        {answer && <div role="status" className="space-y-2 rounded-xl bg-carbon-50 p-4 text-body-sm">
                            {answer.handover ? <p><Badge tone="warn">{tr('Would call a person', 'سينادي موظفًا')}</Badge> <span dir="auto">{answer.reason}</span></p> : <p dir="auto" className="whitespace-pre-line">{answer.reply}</p>}
                        </div>}
                    </section>
                </>
            ) : <p className="text-body-sm text-carbon-600">{label(MODES, data.mode)} · {tr('Only admins can change this.', 'التعديل متاح للمديرين فقط.')}</p>}
        </div>
    );
}

/** The agent's place in the channel rail. */
export function AgentButton() {
    const { t, tr } = useWords();
    const dialogs = useDialogs();
    const mode = useAgentMode();
    const on = mode && mode !== 'off';
    return (
        <button type="button" onClick={() => dialogs.open(t('inbox.aiAgent'), <AgentSettings />)} aria-label={`${t('inbox.aiAgent')}: ${on ? tr('on', 'يعمل') : tr('off', 'متوقف')}`} className="group flex w-full flex-col items-center gap-1 rounded-lg py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
            <span className="relative flex size-11 items-center justify-center rounded-xl bg-secondary text-primary"><Bot className="size-5" /><span className={cn('absolute -end-0.5 -top-0.5 size-3 rounded-full border-2 border-card', on ? 'bg-success' : 'bg-carbon-300')} aria-hidden /></span>
            <span className="text-center text-xs leading-tight text-muted-foreground">{t('inbox.aiAgent')}</span>
        </button>
    );
}

/** What the agent is doing in this conversation, and a switch for it. */
export function AgentBar({ c, onChange, onUse }: { c: Conversation; onChange: (part: Partial<Conversation>) => void; onUse: (text: string) => void }) {
    const { tr, lang } = useWords();
    const { busy, run } = useRun();
    const mode = useAgentMode();
    const flip = (paused: boolean) => void run('agent', () => patch(`/api/inbox/conversations/${c.id}/agent`, { paused })).then((r) => r && onChange(paused ? { ai_paused: true, ai_draft: null } : { ai_paused: false, ai_quiet: false, ai_handover: null }));
    if (!mode || (mode === 'off' && !c.ai_handover && !c.ai_draft)) return null;
    const silent = c.ai_paused || c.ai_quiet;
    return (
        <div className="space-y-2 border-t border-border bg-card px-4 pt-3 text-xs">
            {c.ai_handover ? (
                <div role="status" className="flex items-center gap-2 rounded-lg bg-warning-bg px-3 py-2">
                    <UserRound className="size-4 shrink-0" />
                    <p className="min-w-0 flex-1"><b className="font-semibold">{tr('Waiting for a person', 'تنتظر موظفًا')}</b> <span dir="auto">{localize(c.ai_handover, lang)}</span></p>
                    {mode !== 'off' && <Button size="sm" variant="ghost" loading={busy === 'agent'} onClick={() => flip(false)}>{tr('Give back to the agent', 'إعادتها إلى الوكيل')}</Button>}
                </div>
            ) : mode !== 'off' && (
                <div className="flex items-center gap-2 text-muted-foreground">
                    <Bot className="size-4 shrink-0" />
                    <p className="min-w-0 flex-1">{c.ai_paused ? tr('The agent is stopped in this conversation.', 'الوكيل متوقف في هذه المحادثة.') : c.ai_quiet ? tr('A person answered, so the agent stays silent for 12 hours.', 'رد موظف، لذلك يصمت الوكيل 12 ساعة.') : mode === 'auto' ? tr('The agent answers this conversation.', 'الوكيل يرد على هذه المحادثة.') : tr('The agent prepares drafts here.', 'الوكيل يجهز مسودات هنا.')}</p>
                    <Button size="sm" variant="ghost" loading={busy === 'agent'} onClick={() => flip(!silent)}>{silent ? <Play size={13} /> : <Pause size={13} />}{silent ? tr('Let it answer', 'اسمح له بالرد') : tr('Stop it here', 'أوقفه هنا')}</Button>
                </div>
            )}
            {c.ai_draft && (
                <div className="rounded-2xl border border-pulse-500 bg-glass p-3.5">
                    <p className="mb-1 font-semibold text-carbon-900">{tr('Draft of the agent', 'مسودة الوكيل')}</p>
                    <p dir="auto" className="max-h-28 overflow-y-auto whitespace-pre-line text-sm text-foreground">{c.ai_draft}</p>
                    <Button size="sm" variant="secondary" className="mt-2" onClick={() => onUse(c.ai_draft!)}>{tr('Use it', 'استخدامها')}</Button>
                </div>
            )}
        </div>
    );
}

export function SuggestButton({ c, onUse }: { c: Conversation; onUse: (text: string) => void }) {
    const { t } = useWords();
    const { busy, run } = useRun();
    return (
        <div className="mb-2 flex items-center gap-2">
            <Button size="sm" variant="secondary" className="shrink-0" loading={busy === 'suggest'} onClick={() => void run('suggest', () => post<{ reply: string }>(`/api/inbox/conversations/${c.id}/suggest`)).then((r) => r && onUse(r.reply))}><Sparkles size={14} />{t('inbox.aiSuggested')}</Button>
            <span className="hidden min-w-0 truncate text-xs text-muted-foreground sm:inline">{t('inbox.aiDraftHint')}</span>
        </div>
    );
}

const MOODS = { positive: [Smile, ['Positive', 'إيجابية'], 'text-success'], neutral: [Meh, ['Neutral', 'محايدة'], 'text-foreground'], negative: [Frown, ['Negative', 'سلبية'], 'text-error'] } as const satisfies Record<Insights['sentiment'], readonly [typeof Smile, Words, string]>;

export function AiInsights({ c, lastMessageId, onChange, onUse, onLabel }: { c: Conversation; lastMessageId: string | null; onChange: (part: Partial<Conversation>) => void; onUse: (text: string) => void; onLabel: (label: string) => void }) {
    const { t, tr, say, lang, moment } = useWords();
    const { busy, run } = useRun();
    const found = c.insights;
    const analyze = () => void run('insights', () => post<Insights>(`/api/inbox/conversations/${c.id}/insights`, { language: lang })).then((insights) => insights && onChange({ insights }));
    const [Mood, mood, ink] = MOODS[found?.sentiment ?? 'neutral'];
    const more = found?.labels.filter((l) => !c.labels.includes(l)) ?? [];
    return (
        <div className="p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm"><Sparkles className="size-4 text-primary" />{t('inbox.aiInsights')}</h3>
            {!found ? <p className="mb-3 text-pretty text-sm text-muted-foreground">{tr('Read the mood of the customer, a short summary and what to do next.', 'اعرف حالة العميل وملخصًا قصيرًا وما الخطوة التالية.')}</p> : (
                <dl className="mb-3 space-y-4 text-sm">
                    <div><dt className="mb-1 text-xs text-muted-foreground">{t('inbox.sentiment')}</dt><dd className={cn('flex items-center gap-1.5 font-medium', ink)}><Mood className="size-4" />{say(mood)}</dd></div>
                    {([[t('inbox.summary'), found.summary], [tr('What they want', 'ما يريده'), found.wants], [tr('Next step', 'الخطوة التالية'), found.next_step]] as [string, string][]).filter(([, text]) => text).map(([name, text]) => <div key={name}><dt className="mb-1 text-xs text-muted-foreground">{name}</dt><dd dir="auto" className="leading-relaxed">{text}</dd></div>)}
                    {more.length > 0 && <div><dt className="mb-1.5 text-xs text-muted-foreground">{tr('Labels that fit', 'تصنيفات مناسبة')}</dt><dd className="flex flex-wrap gap-1.5">{more.map((l) => <button key={l} type="button" onClick={() => onLabel(l)} className="rounded-md border border-dashed border-border px-2 py-0.5 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">+ {t(`inbox.label.${l}`)}</button>)}</dd></div>}
                    {found.reply && <div className="rounded-xl border border-border p-3"><dt className="mb-1 text-xs text-muted-foreground">{t('inbox.suggestedReply')}</dt><dd><p dir="auto" className="whitespace-pre-line leading-relaxed">{found.reply}</p><Button size="sm" variant="secondary" className="mt-3 w-full" onClick={() => onUse(found.reply)}>{tr('Use this reply', 'استخدام هذا الرد')}<ArrowRight size={14} className="rtl:-scale-x-100" /></Button></dd></div>}
                </dl>
            )}
            {found && <p className="mb-2 text-xs text-muted-foreground">{moment(found.at)}{lastMessageId && found.last_message_id !== lastMessageId && ` · ${tr('New messages since then', 'وصلت رسائل بعدها')}`}</p>}
            <Button size="sm" variant={found ? 'secondary' : 'primary'} className="w-full" loading={busy === 'insights'} onClick={analyze}>{found ? tr('Read it again', 'قراءة من جديد') : tr('Read the conversation', 'قراءة المحادثة')}</Button>
        </div>
    );
}

/** Approved WhatsApp messages: the only kind that may be sent after 24 hours. */
export function Templates({ c, onSent }: { c: Conversation; onSent: (message: Row) => void }) {
    const { tr, num } = useWords();
    const { busy, run } = useRun();
    const { data, error, reload } = useApi<Row>(`/api/inbox/whatsapp/templates?conversation_id=${c.id}`);
    const [chosen, setChosen] = useState<Row | null>(null);
    const [values, setValues] = useState<string[]>([]);
    if (!data) return <Loading error={error} reload={reload} />;
    const usable = (data.templates as Row[]).filter((x) => x.status === 'APPROVED' && x.sendable);
    const rest = data.templates.length - usable.length;
    if (!usable.length) return <Empty text={tr('This WhatsApp number has no approved template that can be sent from here. Create one in your WhatsApp settings; Meta reviews it first.', 'لا يوجد لهذا الرقم قالب معتمد يمكن إرساله من هنا. أنشئ قالبًا من إعدادات واتساب، وتراجعه Meta أولًا.')} />;
    if (!chosen) {
        return (
            <div className="space-y-3">
                <ul className="max-h-96 space-y-2 overflow-y-auto">{usable.map((x) => (
                    <li key={`${x.name}-${x.language}`}><button type="button" onClick={() => { setChosen(x); setValues(Array.from({ length: x.variables }, (_, i) => (i === 0 ? c.contact_name : ''))); }} className="w-full rounded-xl border border-border p-3 text-start hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
                        <span className="flex items-center gap-2 text-xs text-muted-foreground"><bdi className="min-w-0 truncate font-medium text-foreground">{x.name}</bdi>{x.language}</span><span dir="auto" className="mt-1 line-clamp-3 block whitespace-pre-line text-sm">{x.body}</span>
                    </button></li>
                ))}</ul>
                {rest > 0 && <p className="text-xs text-muted-foreground">{tr(`${num(rest)} more are not approved yet or need a file or a button value.`, `${num(rest)} قوالب أخرى غير معتمدة بعد أو تحتاج إلى ملف أو قيمة زر.`)}</p>}
            </div>
        );
    }
    const text = String(chosen.body).replace(/\{\{(\d+)\}\}/g, (all, n: string) => values[Number(n) - 1]?.trim() || all);
    const send = () => run('send', () => post(`/api/inbox/conversations/${c.id}/template`, { name: chosen.name, language: chosen.language, values }), tr('Sent', 'أُرسلت'));
    return (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send().then((r) => r && onSent(r.message)); }}>
            {values.map((v, i) => <label key={i} className="block space-y-1.5 text-sm font-medium">{tr(`Blank ${num(i + 1)}`, `الفراغ ${num(i + 1)}`)}<input required dir="auto" maxLength={500} value={v} onChange={(e) => setValues((s) => s.map((x, k) => (k === i ? e.target.value : x)))} className={cn(inputClass, 'h-10 font-normal')} /></label>)}
            <p dir="auto" className="max-h-60 overflow-y-auto whitespace-pre-line rounded-xl bg-carbon-50 p-4 text-sm">{text}</p>
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setChosen(null)}><X size={14} />{tr('Choose another', 'اختيار قالب آخر')}</Button><Button type="submit" loading={busy === 'send'}>{tr('Send', 'إرسال')}</Button></div>
        </form>
    );
}
