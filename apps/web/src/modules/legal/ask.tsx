'use client';

import { TextArea } from '@components/Controls';
import { Loader2, MessageSquarePlus, Send, ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Loading, Row, useRun, useWords } from '../kit';
import { messageOf } from '../messages';
import { Citations, Coverage, legal, Notice, Sure } from './parts';

const EXAMPLES: readonly [string, string][] = [
    ['What notice is needed to end a job contract?', 'ما مدة الإخطار قبل إنهاء عقد العمل؟'], ['When do I have to register for VAT?', 'متى يلزمني التسجيل في ضريبة القيمة المضافة؟'], ['What must a contract with a supplier contain?', 'ما الذي يجب أن يتضمنه عقد المورد؟'],
];

function Answer({ m }: { m: Row }) {
    const { tr } = useWords();
    return (
        <div className="space-y-3">
            {m.refused && <p className="flex items-center gap-1.5 text-xs font-semibold text-error"><ShieldAlert size={14} aria-hidden />{tr('For a specialist', 'يحتاج مختصًا')}</p>}
            <p dir="auto" className="whitespace-pre-wrap text-body-sm leading-7 text-carbon-900">{m.content ?? m.answer}</p>
            <div className="flex flex-wrap items-center gap-2">{!m.refused && <Sure value={m.confidence} />}{m.needs_lawyer && <span className="text-xs text-carbon-500">{tr('Speak to a lawyer before you act on it', 'استشر محاميًا قبل أن تبني عليه قرارًا')}</span>}</div>
            <Citations items={m.citations ?? []} />
            {m.disclaimer && <Notice text={m.disclaimer} />}
        </div>
    );
}

/** Questions answered from the legal library. */
export default function Ask() {
    const { tr, lang, moment } = useWords();
    const { busy, run } = useRun();
    const [about, setAbout] = useState<Row | null>(null);
    const [list, setList] = useState<Row[]>([]);
    const [failed, setFailed] = useState<string | null>(null);
    const [open, setOpen] = useState<string | null>(null);
    const [talk, setTalk] = useState<Row[]>([]);
    const [text, setText] = useState('');
    const end = useRef<HTMLDivElement>(null);
    const [round, setRound] = useState(0);
    useEffect(() => {
        Promise.all([legal('get_taxonomy'), legal('list_conversations')]).then(([a, l]) => { setAbout(a); setList(l.conversations); setFailed(null); }).catch((e) => setFailed(messageOf(e, lang)));
    }, [round, lang]);
    useEffect(() => { if (talk.length) end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [talk.length]);
    if (!about) return <Loading error={failed} reload={() => setRound((n) => n + 1)} />;

    const show = (id: string) => void run(`open:${id}`, () => legal('get_conversation', { conversation_id: id })).then((c) => { if (c) { setOpen(id); setTalk((c as Row).messages); } });
    const fresh = () => { setOpen(null); setTalk([]); };
    const send = async () => {
        const message = text.trim();
        if (message.length < 3 || busy) return;
        setTalk((t) => [...t, { role: 'user', content: message, message_id: 'new' }]);
        setText('');
        const said = (await run('ask', () => legal('chat', { message, conversation_id: open }))) as Row | null | undefined;
        if (!said) {
            // Nothing was kept, so the question goes back to where it was written.
            setTalk((t) => t.filter((m) => m.message_id !== 'new'));
            setText(message);
            return;
        }
        setTalk((t) => [...t.map((m) => (m.message_id === 'new' ? { ...m, message_id: `${said.message_id}-q` } : m)), { ...said, role: 'assistant', content: said.answer }]);
        setOpen(said.conversation_id);
        setRound((n) => n + 1);
    };
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
            <Panel title={tr('Ask the legal adviser', 'اسأل المستشار القانوني')}>
                <div className="mb-4"><Coverage about={about} kind="ask" /></div>
                {!about.use.limits.chat_enabled && <p role="status" className="mb-4 rounded-xl border border-carbon-200 px-4 py-3 text-body-sm text-carbon-700">{tr('The legal adviser is not part of your plan.', 'المستشار القانوني ليس ضمن باقتك.')}</p>}
                <div className="space-y-6" aria-live="polite">
                    {talk.map((m) => (m.role === 'user'
                        ? <p key={m.message_id} dir="auto" className="ms-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl bg-carbon-100 px-4 py-2.5 text-body-sm text-carbon-900">{m.content}</p>
                        : <Answer key={m.message_id} m={m} />))}
                    {busy === 'ask' && <p className="flex items-center gap-2 text-body-sm text-carbon-500"><Loader2 size={15} className="animate-spin" aria-hidden />{tr('Looking in the library…', 'جارٍ البحث في المكتبة…')}</p>}
                    <div ref={end} />
                </div>
                {!talk.length && <div className="mb-4 flex flex-wrap gap-2">{EXAMPLES.map((e) => <button key={e[0]} type="button" onClick={() => setText(lang === 'ar' ? e[1] : e[0])} className="rounded-lg border border-carbon-200 px-3 py-2 text-start text-xs text-carbon-700 transition-colors hover:border-carbon-400">{lang === 'ar' ? e[1] : e[0]}</button>)}</div>}
                <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="field-box mt-4 rounded-2xl border border-carbon-200 bg-card">
                    <TextArea
                        chat
                        dir="auto" rows={3} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} aria-label={tr('Your question', 'سؤالك')} placeholder={tr('Your question', 'سؤالك')}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} className="block w-full bg-transparent px-4 pb-1 pt-3 text-sm leading-relaxed text-carbon-900 outline-none placeholder:text-carbon-400"
                    />
                    <div className="flex justify-end px-2 pb-2"><Button type="submit" loading={busy === 'ask'} disabled={text.trim().length < 3 || !about.use.limits.chat_enabled} aria-label={tr('Ask', 'اسأل')}><Send size={16} className="rtl:-scale-x-100" /></Button></div>
                </form>
            </Panel>
            <Panel title={tr('Earlier questions', 'أسئلة سابقة')} action={<Button size="sm" variant="secondary" disabled={!talk.length} onClick={fresh}><MessageSquarePlus size={15} />{tr('New', 'جديد')}</Button>}>
                {list.length ? (
                    <ul className="-mx-2 max-h-[28rem] space-y-0.5 overflow-y-auto">
                        {list.map((c) => (
                            <li key={c.conversation_id}>
                                <button type="button" aria-current={c.conversation_id === open || undefined} disabled={busy !== null && busy !== ''} onClick={() => show(c.conversation_id)} className={cn('w-full rounded-lg px-2 py-2 text-start transition-colors hover:bg-carbon-100', c.conversation_id === open && 'bg-carbon-100')}>
                                    <span dir="auto" className="block truncate text-body-sm text-carbon-900">{c.title}</span>
                                    <span className="block truncate text-xs text-carbon-500">{[c.asked_by, moment(c.last_message_at)].filter(Boolean).join(' · ')}</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : <p className="text-body-sm text-carbon-500">{tr('What you ask is kept here.', 'ما تسأل عنه يُحفظ هنا.')}</p>}
            </Panel>
        </div>
    );
}
