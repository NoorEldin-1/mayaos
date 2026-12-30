'use client';

import { Bot, Maximize2, Plus, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import Button from '@components/UI/Button';
import { router } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { newThread, useAgent } from '@stores/useAgent';
import { useRecorder } from '@stores/useRecorder';
import { Talk } from './agent-talk';
import { Empty, Loading, Row, useApi, useWords, Words } from './kit';

/** Something to begin with, only from what this person can really do. */
const IDEAS: [tool: string, text: Words][] = [
    ['ops.create_task', ['Add a task to call the supplier tomorrow', 'أضف مهمة للاتصال بالمورد غدًا']],
    ['sales.create_lead', ['Add a lead: Sara, 01000000000, interested in training', 'أضف عميلًا محتملًا: سارة، 01000000000، مهتمة بالتدريب']],
    ['finance.create_invoice', ['Draft an invoice for a customer', 'جهّز مسودة فاتورة لعميل']],
    ['support.create_ticket', ['Open a support ticket', 'افتح تذكرة دعم']],
    ['marketing.generate_content', ['Write a post about our best product', 'اكتب منشورًا عن أفضل منتج لدينا']],
    ['marketing.build_campaign', ['Build a campaign for a new offer', 'جهّز حملة لعرض جديد']],
    ['client.start_meeting_recording', ['Record a voice note', 'سجّل ملاحظة صوتية']],
];

/** The agent beside whatever page is open. */
export default function AgentPanel() {
    const { tr, say } = useWords();
    const { data, error, reload } = useApi<Row>('/api/agent/threads');
    const recording = useRecorder((s) => s.status !== 'idle');
    const panel = useRef<HTMLElement>(null);
    const close = () => useAgent.setState({ open: false });
    useEffect(() => {
        const before = document.activeElement as HTMLElement | null;
        panel.current?.focus();
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && panel.current?.contains(document.activeElement)) useAgent.setState({ open: false }); };
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('keydown', onKey); if (before?.isConnected) before.focus(); };
    }, []);
    const icon = 'px-2';
    return (
        <aside ref={panel} tabIndex={-1} role="dialog" aria-label={tr('AI Agent', 'وكيل الذكاء الاصطناعي')} className={cn('fixed inset-x-0 bottom-0 top-16 z-40 flex flex-col border-carbon-200 bg-card shadow-modal outline-none duration-200 animate-in fade-in-0 motion-reduce:animate-none sm:start-auto sm:w-[25rem] sm:border-s', recording && 'pb-24')}>
            <header className="flex items-center gap-1 border-b border-carbon-100 px-4 py-2.5">
                <h2 className="flex min-w-0 flex-1 items-center gap-2 font-semibold"><Bot size={18} aria-hidden className="shrink-0 text-carbon-500" /><span className="truncate">{tr('AI Agent', 'وكيل الذكاء الاصطناعي')}</span></h2>
                <Button size="sm" variant="ghost" className={icon} aria-label={tr('New conversation', 'محادثة جديدة')} title={tr('New conversation', 'محادثة جديدة')} onClick={newThread}><Plus size={16} /></Button>
                <Button size="sm" variant="ghost" className={icon} aria-label={tr('Open its page', 'فتح صفحته')} title={tr('Open its page', 'فتح صفحته')} onClick={() => { close(); void router.visit('/ai-agent'); }}><Maximize2 size={15} /></Button>
                <Button size="sm" variant="ghost" className={icon} aria-label={tr('Close', 'إغلاق')} onClick={close}><X size={16} /></Button>
            </header>
            {!data ? <div className="p-4"><Loading error={error} reload={reload} /></div>
                : !data.enabled ? <div className="p-4"><Empty icon={<Bot size={20} />} text={tr('The AI key is not set on the server yet, so the agent cannot answer.', 'مفتاح الذكاء الاصطناعي غير مضبوط على الخادم بعد، لذلك لا يستطيع الوكيل الرد.')} /></div>
                    : <Talk className="min-h-0 flex-1" empty={(ask) => (
                        <div className="space-y-4">
                            <p className="text-pretty text-body-sm text-carbon-600">{tr('Ask about anything here, or ask it to do something. It knows which record is open.', 'اسأل عن أي شيء هنا أو اطلب تنفيذ عمل. يعرف الوكيل السجل المفتوح أمامك.')}</p>
                            <ul className="space-y-2">{IDEAS.filter(([id]) => data.can.includes(id)).slice(0, 4).map(([id, text]) => <li key={id}><button type="button" onClick={() => ask(say(text))} className="w-full rounded-xl border border-carbon-200 px-4 py-2.5 text-start text-body-sm hover:border-carbon-300 hover:bg-carbon-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">{say(text)}</button></li>)}</ul>
                        </div>
                    )} />}
        </aside>
    );
}
