'use client';

import { askFirst } from '@components/UI/Ask';
import { Check } from '@components/Controls';
import { Bot, Plus, RotateCw, Sunrise, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { ask, newThread, openThread, useAgent } from '@stores/useAgent';
import { Talk } from './agent-talk';
import { Empty, Loading, patch, post, Row, Section, useApi, useDialogs, useIsAdmin, useRun, useWords, Words } from './kit';
import { ReadyPrompts } from './ready';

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
                        {r.by_agent && !r.shared && <Bot size={13} className="mt-2 shrink-0 text-carbon-400" aria-label={tr('The agent wrote it down', 'سجّله الوكيل')} />}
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

/** Whether what goes out, costs money or is hard to undo waits for a yes. */
function AsksFirst({ on }: { on: boolean }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const [ask, setAsk] = useState(on);
    const flip = async () => (!ask || await askFirst({ title: tr('Let it act without asking?', 'السماح له بالتنفيذ دون سؤال؟'), text: tr('For everyone in the workspace, messages can go out and money can be spent without a yes from a person.', 'لكل من في مساحة العمل: قد تخرج رسائل أو تُصرف أموال دون موافقة شخص.'), action: tr('Stop asking', 'عدم السؤال') })) && void run('ask', () => patch('/api/agent/settings', { confirm_risky: !ask }), tr('Saved.', 'تم الحفظ.')).then((r) => r && setAsk(r.confirm_risky));
    return (
        <label className="flex items-start gap-3 rounded-xl border border-carbon-200 bg-card p-3 text-body-sm">
            <Check type="checkbox" checked={ask} disabled={busy !== null} onChange={() => void flip()} className="mt-0.5 shrink-0" />
            <span><span className="font-medium">{tr('Ask before anything goes out or costs money', 'السؤال قبل أي إرسال أو صرف')}</span><span className="mt-1 block text-xs text-carbon-500">{tr('For everyone in the workspace. What cannot be undone always asks.', 'لكل من في مساحة العمل. ما لا يمكن التراجع عنه يسأل دائمًا.')}</span></span>
        </label>
    );
}

function Chat() {
    const { tr, lang } = useWords();
    const admin = useIsAdmin();
    const list = useApi<Row>('/api/agent/threads');
    const memos = useApi<Row>('/api/agent/memos');
    const thread = useAgent((s) => s.thread);
    const dialogs = useDialogs();
    // Every answer may have started a conversation or changed what is remembered.
    useEffect(() => { list.reload(); memos.reload(); }, [thread]);

    if (!list.data) return <Loading error={list.error} reload={list.reload} />;
    if (!list.data.open) return <Empty icon={<Bot size={20} />} text={tr('The agent is switched off for this workspace.', 'الوكيل متوقف لمساحة العمل هذه.')} />;
    if (!list.data.enabled) return <Empty icon={<Bot size={20} />} text={tr('The AI key is not set on the server yet, so the agent cannot answer.', 'مفتاح الذكاء الاصطناعي غير مضبوط على الخادم بعد، لذلك لا يستطيع الوكيل الرد.')} />;
    const ideas = [tr('What needs my attention today?', 'ما الذي يحتاج انتباهي اليوم؟'), tr('Which deals are close to being won?', 'ما الصفقات القريبة من الإغلاق؟'), tr('Add a task to call the supplier tomorrow', 'أضف مهمة للاتصال بالمورد غدًا'), tr('Write a draft post about our best product', 'اكتب مسودة منشور عن أفضل منتج لدينا')];
    return (
        <><Brief />
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-4 lg:grid-rows-[auto_1fr]">
            <aside className="space-y-2 lg:col-start-4 lg:row-start-1">
                <Button variant="secondary" className="w-full" onClick={newThread}><Plus size={16} />{tr('New conversation', 'محادثة جديدة')}</Button>
                <ul className="max-h-72 space-y-1 overflow-y-auto">
                    {list.data.threads.map((x: Row) => (
                        <li key={x.id} className={cn('flex items-center rounded-lg hover:bg-carbon-100', x.id === thread?.id && 'bg-carbon-100')}>
                            <button type="button" dir="auto" onClick={() => void openThread(x.id, lang)} className="min-w-0 flex-1 truncate rounded-lg px-3 py-2 text-start text-body-sm">{x.title}</button>
                            <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Delete', 'حذف')}: ${x.title}`} onClick={() => dialogs.remove(`/api/agent/threads/${x.id}`, x.title, () => { if (thread?.id === x.id) newThread(); list.reload(); })}><Trash2 size={14} /></Button>
                        </li>
                    ))}
                </ul>
            </aside>
            <Talk className="h-[70dvh] min-h-[420px] rounded-2xl border border-carbon-200 bg-card lg:col-span-3 lg:col-start-1 lg:row-span-2 lg:row-start-1" empty={(ask) => (
                <div className="py-6 text-center">
                    <p className="mx-auto max-w-md text-pretty text-body-sm text-carbon-600">{tr('Ask about anything in your workspace, or ask it to do something. A change of several steps is shown to you as a plan first.', 'اسأل عن أي شيء في مساحة عملك أو اطلب تنفيذ عمل. أي تغيير من عدة خطوات يُعرض عليك كخطة أولًا.')}</p>
                    <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">{ideas.map((i) => <button key={i} type="button" onClick={() => ask(i)} className="rounded-xl border border-carbon-200 px-4 py-3 text-start text-body-sm hover:border-carbon-300 hover:bg-carbon-50">{i}</button>)}</div>
                    <div className="mt-4 flex justify-center"><ReadyPrompts feature="agent" onPick={(draft) => useAgent.setState({ draft })} /></div>
                </div>
            )} />
            {memos.data && <aside className="space-y-2 lg:col-start-4 lg:row-start-2">
                <Memos kind="prompt" title={['Saved questions', 'أسئلة محفوظة']} about={['Press one to ask it.', 'اضغط على السؤال لإرساله.']} add={['Save a question', 'حفظ سؤال']} rows={memos.data.prompts} reload={memos.reload} onUse={(text) => void ask(text, lang)} />
                <Memos kind="note" title={['What it remembers', 'ما يتذكره']} about={['Kept in mind in every conversation.', 'يراعيه في كل محادثة.']} add={['Add a note', 'إضافة ملاحظة']} rows={memos.data.notes} reload={memos.reload} />
                {admin && <AsksFirst on={list.data.settings.confirm_risky} />}
            </aside>}
        </div></>
    );
}

export default function Agent() {
    return <Section module="ai-agent">{() => <Chat />}</Section>;
}
