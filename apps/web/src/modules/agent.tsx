'use client';

import { Bot, Mic, Plus, RotateCw, Send, Sunrise, Trash2, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { Empty, inputClass, Loading, post, Row, Section, useApi, useDialogs, useIsAdmin, useRun, useWords, Words } from './kit';
import { ReadyPrompts } from './ready';
import { ENTITIES } from './shared';
import { useVoice } from './voice';

/** What the agent wants to change, in plain words, before anything happens. */
function Pending({ items, busy, onDecide }: { items: Row[]; busy: string | null; onDecide: (accept: boolean) => void }) {
    const { tr, say } = useWords();
    const plain = (v: unknown) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));
    return (
        <div className="rounded-2xl border border-carbon-300 bg-card p-4">
            <h3 className="font-semibold">{tr('Confirm these changes', 'أكّد هذه التغييرات')}</h3>
            <ul className="mt-3 space-y-3">
                {items.map((p, i) => (
                    <li key={i} className="rounded-xl bg-carbon-50 p-3 text-body-sm">
                        <b>{p.action === 'remember' ? tr('Remember', 'تذكّر') : p.action === 'draft_post' ? tr('New draft post', 'مسودة منشور جديدة') : `${p.action === 'create' ? tr('Add', 'إضافة') : tr('Change', 'تعديل')} ${ENTITIES[p.resource] ? say(ENTITIES[p.resource]) : p.resource}`}</b>
                        <dl className="mt-1.5 space-y-1">{Object.entries(p.data).filter(([k, v]) => v !== null && v !== '' && !k.endsWith('_id')).map(([k, v]) => <div key={k} className="flex gap-2"><dt dir="ltr" className="shrink-0 text-carbon-500">{k.replace(/_/g, ' ')}</dt><dd dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{plain(v)}</dd></div>)}</dl>
                    </li>
                ))}
            </ul>
            <div className="mt-4 flex gap-2"><Button loading={busy === 'yes'} disabled={busy === 'no'} onClick={() => onDecide(true)}>{tr('Do it', 'نفّذ')}</Button><Button variant="secondary" loading={busy === 'no'} disabled={busy === 'yes'} onClick={() => onDecide(false)}>{tr('Cancel', 'إلغاء')}</Button></div>
        </div>
    );
}

/** The day in a few lines, kept until tomorrow. */
function Brief() {
    const { tr, lang, moment } = useWords();
    const { data, setData } = useApi<Row>(`/api/agent/brief?language=${lang}`);
    const { busy, run } = useRun();
    const write = () => void run('brief', () => post<Row>('/api/agent/brief', { language: lang })).then((r) => r && setData(r));
    if (!data) return null;
    return (
        <section aria-label={tr('Brief of today', 'ملخص اليوم')} className="mb-5 flex flex-wrap items-start gap-x-4 gap-y-3 rounded-2xl border border-carbon-200 bg-card p-4 sm:p-5">
            <Sunrise size={20} className="mt-0.5 shrink-0 text-carbon-500" aria-hidden />
            <div className="min-w-0 flex-1 basis-56">
                <h2 className="font-semibold">{tr('Brief of today', 'ملخص اليوم')}</h2>
                {data.brief ? <p dir="auto" className="mt-1.5 whitespace-pre-wrap text-body-sm leading-relaxed text-carbon-800 [overflow-wrap:anywhere]">{data.brief.text}</p> : <p className="mt-1 text-body-sm text-carbon-600">{tr('What waits, today’s appointments and tasks, and how the week goes. One AI request.', 'ما ينتظرك، ومواعيد اليوم ومهامه، وسير الأسبوع. طلب واحد للذكاء الاصطناعي.')}</p>}
                {data.brief && <p className="mt-2 text-xs text-carbon-500">{moment(data.brief.at)}</p>}
            </div>
            <Button size="sm" variant="secondary" loading={busy === 'brief'} onClick={write}>{data.brief ? <><RotateCw size={14} />{tr('Write it again', 'أعد كتابته')}</> : tr('Write my brief', 'اكتب ملخصي')}</Button>
        </section>
    );
}

/** What the agent keeps in mind, or the questions asked again and again. */
function Memos({ kind, title, about, add, rows, reload, onUse }: { kind: 'note' | 'prompt'; title: Words; about: Words; add: Words; rows: Row[]; reload: () => void; onUse?: (text: string) => void }) {
    const { tr, say } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    return (
        <details className="rounded-xl border border-carbon-200 bg-card p-3 text-body-sm" open={kind === 'prompt' && rows.length > 0}>
            <summary className="cursor-pointer font-medium">{say(title)} <span className="text-carbon-500">({rows.length})</span></summary>
            <p className="mt-2 text-xs text-carbon-500">{say(about)}</p>
            <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
                {rows.map((r) => (
                    <li key={r.id} className="flex items-start gap-1">
                        {onUse ? <button type="button" dir="auto" onClick={() => onUse(r.text)} className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-start hover:bg-carbon-100 [overflow-wrap:anywhere]">{r.text}</button> : <p dir="auto" className="min-w-0 flex-1 px-2 py-1.5 [overflow-wrap:anywhere]">{r.text}</p>}
                        {r.shared && <span className="mt-1.5 shrink-0 text-xs text-carbon-500">{tr('everyone', 'للجميع')}</span>}
                        {(r.mine || admin) && <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Delete', 'حذف')}: ${r.text}`} onClick={() => dialogs.remove(`/api/agent/memos/${r.id}`, r.text, reload)}><Trash2 size={14} /></Button>}
                    </li>
                ))}
            </ul>
            <Button size="sm" variant="secondary" className="mt-2" onClick={() => dialogs.form(say(add), {
                fields: [{ name: 'text', label: ['Text', 'النص'], type: 'textarea', rows: 3, required: true }, ...(admin ? [{ name: 'shared', label: ['For everyone in the workspace', 'لكل من في مساحة العمل'] as Words, type: 'switch' as const }] : [])],
                save: (body: Row) => post('/api/agent/memos', { ...body, kind }), onDone: reload,
            })}><Plus size={14} />{say(add)}</Button>
        </details>
    );
}

function Chat() {
    const { tr, lang } = useWords();
    const list = useApi<Row>('/api/agent/threads');
    const memos = useApi<Row>('/api/agent/memos');
    const [thread, setThread] = useState<Row | null>(null);
    const [text, setText] = useState('');
    const [sent, setSent] = useState<string | null>(null);
    const [aloud, setAloud] = useState(false);
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    const voice = useVoice(lang);
    const end = useRef<HTMLDivElement>(null);
    // Without braces the promise newer browsers return here would be taken for a clean-up.
    useEffect(() => { void end.current?.scrollIntoView({ block: 'nearest' }); }, [thread, sent]);

    const say = async (message: string) => {
        if (!message.trim() || busy) return;
        setSent(message);
        setText('');
        const answer = await run('say', () => post<Row>(thread ? `/api/agent/threads/${thread.id}/messages` : '/api/agent/threads', { message, language: lang }));
        setSent(null);
        // What was typed is not lost when the request fails.
        if (!answer) return setText(message);
        setThread(answer);
        list.reload();
        if (aloud) void voice.speak(answer.messages.at(-1).content);
    };
    const decide = (accept: boolean) => void run(accept ? 'yes' : 'no', () => post<Row>(`/api/agent/threads/${thread!.id}/decide`, { accept, language: lang })).then((r) => { if (r) { setThread(r); memos.reload(); } });
    const open = (id: string) => void run(id, async () => (await import('axios')).default.get<Row>(`/api/agent/threads/${id}`)).then((r) => r && setThread(r.data));

    if (!list.data) return <Loading error={list.error} reload={list.reload} />;
    if (!list.data.enabled) return <Empty icon={<Bot size={20} />} text={tr('The AI key is not set on the server yet, so the agent cannot answer.', 'مفتاح الذكاء الاصطناعي غير مضبوط على الخادم بعد، لذلك لا يستطيع الوكيل الرد.')} />;
    const messages: Row[] = [...(thread?.messages ?? []), ...(sent ? [{ role: 'user', content: sent }] : [])];
    const ideas = [tr('What needs my attention today?', 'ما الذي يحتاج انتباهي اليوم؟'), tr('Which deals are close to being won?', 'ما الصفقات القريبة من الإغلاق؟'), tr('Add a task to call the supplier tomorrow', 'أضف مهمة للاتصال بالمورد غدًا'), tr('Write a draft post about our best product', 'اكتب مسودة منشور عن أفضل منتج لدينا')];
    return (
        <><Brief />
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-4 lg:grid-rows-[auto_1fr]">
            <aside className="space-y-2 lg:col-start-4 lg:row-start-1">
                <Button variant="secondary" className="w-full" onClick={() => { voice.stop(); setThread(null); }}><Plus size={16} />{tr('New conversation', 'محادثة جديدة')}</Button>
                <ul className="max-h-72 space-y-1 overflow-y-auto">
                    {list.data.threads.map((x: Row) => (
                        <li key={x.id} className={cn('flex items-center rounded-lg hover:bg-carbon-100', x.id === thread?.id && 'bg-carbon-100')}>
                            <button type="button" dir="auto" onClick={() => open(x.id)} className="min-w-0 flex-1 truncate rounded-lg px-3 py-2 text-start text-body-sm">{x.title}</button>
                            <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Delete', 'حذف')}: ${x.title}`} onClick={() => dialogs.remove(`/api/agent/threads/${x.id}`, x.title, () => { if (thread?.id === x.id) setThread(null); list.reload(); })}><Trash2 size={14} /></Button>
                        </li>
                    ))}
                </ul>
            </aside>
            <section aria-label={tr('Conversation', 'المحادثة')} className="flex min-h-[420px] flex-col rounded-2xl border border-carbon-200 bg-card lg:col-span-3 lg:col-start-1 lg:row-span-2 lg:row-start-1">
                <div aria-live="polite" className="max-h-[60dvh] flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
                    {!messages.length && (
                        <div className="py-6 text-center">
                            <p className="mx-auto max-w-md text-pretty text-body-sm text-carbon-600">{tr('Ask about anything in your workspace, or ask for a change. It never changes anything before you confirm.', 'اسأل عن أي شيء في مساحة عملك أو اطلب تغييرًا. لا يغيّر شيئًا قبل أن تؤكد.')}</p>
                            <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">{ideas.map((i) => <button key={i} type="button" onClick={() => void say(i)} className="rounded-xl border border-carbon-200 px-4 py-3 text-start text-body-sm hover:border-carbon-300 hover:bg-carbon-50">{i}</button>)}</div>
                            <div className="mt-4 flex justify-center"><ReadyPrompts feature="agent" onPick={setText} /></div>
                        </div>
                    )}
                    {messages.map((m, i) => <div key={i} className={cn('w-fit max-w-[90%] rounded-2xl px-4 py-3 text-body-sm', m.role === 'user' ? 'ms-auto bg-carbon-900 text-carbon-0' : 'bg-carbon-100 text-carbon-900')}><p dir="auto" className="whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">{m.content}</p></div>)}
                    {busy === 'say' && <p role="status" className="text-body-sm text-carbon-500">{tr('Looking through your workspace…', 'يراجع مساحة عملك…')}</p>}
                    {thread && thread.pending?.length > 0 && !sent && <Pending items={thread.pending} busy={busy} onDecide={decide} />}
                    <div ref={end} />
                </div>
                <form onSubmit={(e) => { e.preventDefault(); void say(text); }} className="flex items-end gap-2 border-t border-carbon-100 p-3">
                    <textarea dir="auto" rows={1} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void say(text); } }} aria-label={tr('Your message', 'رسالتك')} placeholder={voice.listening ? tr('Listening…', 'أسمعك…') : tr('Write or speak', 'اكتب أو تحدث')} className={cn(inputClass, 'max-h-40 min-h-10 flex-1 resize-y py-2')} />
                    {voice.canListen && <Button type="button" variant={voice.listening ? 'danger' : 'secondary'} className="px-3" aria-label={voice.listening ? tr('Stop listening', 'إيقاف الاستماع') : tr('Speak', 'تحدث')} onClick={() => { if (voice.listening) voice.stop(); else void voice.listen().then((said) => { if (said) void say(said); }); }}><Mic size={16} /></Button>}
                    <Button type="button" variant="ghost" className="hidden px-3 sm:inline-flex" aria-pressed={aloud} aria-label={tr('Read answers aloud', 'قراءة الردود بصوت')} title={tr('Read answers aloud', 'قراءة الردود بصوت')} onClick={() => { if (aloud) voice.stop(); setAloud(!aloud); }}>{aloud ? <Volume2 size={16} /> : <VolumeX size={16} />}</Button>
                    <Button type="submit" className="px-3" disabled={!text.trim() || Boolean(busy)} aria-label={tr('Send', 'إرسال')}><Send size={16} className="rtl:-scale-x-100" /></Button>
                </form>
            </section>
            {memos.data && <aside className="space-y-2 lg:col-start-4 lg:row-start-2">
                <Memos kind="prompt" title={['Saved questions', 'أسئلة محفوظة']} about={['Press one to ask it.', 'اضغط على السؤال لإرساله.']} add={['Save a question', 'حفظ سؤال']} rows={memos.data.prompts} reload={memos.reload} onUse={(text) => void say(text)} />
                <Memos kind="note" title={['What it remembers', 'ما يتذكره']} about={['Kept in mind in every conversation.', 'يراعيه في كل محادثة.']} add={['Add a note', 'إضافة ملاحظة']} rows={memos.data.notes} reload={memos.reload} />
            </aside>}
        </div></>
    );
}

export default function Agent() {
    return <Section module="ai-agent">{() => <Chat />}</Section>;
}
