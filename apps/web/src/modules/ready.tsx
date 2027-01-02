'use client';

/** Ready prompts from the platform's library, and the composer's AI writer that uses them. */
import { TextArea } from '@components/Controls';
import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { inputClass, post, Row, useApi, useRun, useWords } from './kit';

export function ReadyPrompts({ feature, onPick }: { feature: string; onPick: (text: string) => void }) {
    const { tr, lang } = useWords();
    const prompts: Row[] = useApi<Row>(`/api/prompts?feature=${feature}&language=${lang}`).data?.prompts ?? [];
    if (!prompts.length) return null;
    return (
        <div role="group" aria-label={tr('Ready prompts', 'طلبات جاهزة')} className="flex flex-wrap gap-2">
            {prompts.map((p) => <button key={p.id} type="button" title={p.body} onClick={() => { onPick(p.body); void post(`/api/prompts/${p.id}/used`).catch(() => undefined); }} className="max-w-full truncate rounded-full border border-carbon-200 px-3 py-1.5 text-xs font-medium text-carbon-600 transition-colors hover:border-carbon-300 hover:text-carbon-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">{p.title}</button>)}
        </div>
    );
}

/** Plain text as the paragraphs of the post editor. */
export const toHtml = (text: string): string =>
    text.split(/\n+/).map((line) => `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`).join('');

export function WritePost({ platform, onWrite }: { platform?: string; onWrite: (text: string) => void }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const [open, setOpen] = useState(false);
    const [topic, setTopic] = useState('');
    const write = () => void run('write', () => post<{ posts: string[] }>('/api/ai/generate-posts', { topic, count: 1, ...(platform ? { platform } : {}) })).then((r) => { if (r?.posts[0]) { onWrite(r.posts[0]); setOpen(false); } });
    if (!open) return <Button type="button" variant="secondary" size="sm" className="self-start" onClick={() => setOpen(true)}><Sparkles size={14} />{tr('Write with AI', 'اكتب بالذكاء الاصطناعي')}</Button>;
    return (
        <div className="space-y-3 rounded-xl border border-carbon-200 p-4">
            <ReadyPrompts feature="content" onPick={setTopic} />
            <TextArea dir="auto" autoFocus rows={3} maxLength={500} value={topic} onChange={(e) => setTopic(e.target.value)} aria-label={tr('What is the post about?', 'عمّ يتحدث المنشور؟')} placeholder={tr('What is the post about?', 'عمّ يتحدث المنشور؟')} className={cn(inputClass, 'py-2')} />
            <div className="flex flex-wrap items-center gap-2"><Button type="button" size="sm" loading={busy === 'write'} disabled={!topic.trim()} onClick={write}><Sparkles size={14} />{tr('Write', 'اكتب')}</Button><Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>{tr('Cancel', 'إلغاء')}</Button><span className="text-xs text-carbon-500">{tr('It replaces the text of the post.', 'سيحل محل نص المنشور.')}</span></div>
        </div>
    );
}
