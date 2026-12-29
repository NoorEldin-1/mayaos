'use client';

/** What makes a team answer faster and better: ready replies, answer times, ratings and missing articles. */
import { Merge, PenLine, Star, Tag, X } from 'lucide-react';
import axios from 'axios';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Bars, Form, inputClass, Loading, patch, post, Records, Row, ShareLink, useApi, useDialogs, useRun, useWords } from './kit';
import { useSettings } from './shared';

export function Macros() {
    return (
        <Records
            resource="macros" add={['Add a ready reply', 'إضافة رد جاهز']} empty={['No ready replies yet. Write what the team repeats every day; {{name}} becomes the customer’s name.', 'لا توجد ردود جاهزة بعد. اكتب ما يكرره الفريق كل يوم، و{{name}} يتحول إلى اسم العميل.']}
            fields={[{ name: 'title', label: ['Short name', 'اسم قصير'], required: true }, { name: 'body', label: ['The reply', 'نص الرد'], type: 'textarea', rows: 6, required: true, hint: ['Write {{name}} where the customer’s name goes.', 'اكتب {{name}} مكان اسم العميل.'] }]}
            columns={[{ key: 'title', label: ['Short name', 'الاسم'] }, { key: 'body', label: ['The reply', 'الرد'], render: (r) => <span dir="auto" className="line-clamp-2">{r.body}</span> }]}
        />
    );
}

export function ReadyReplies({ ticket, onPick }: { ticket: Row; onPick: (text: string) => void }) {
    const { tr } = useWords();
    const { data } = useApi<Row>('/api/records/macros?all=1');
    if (!data?.data.length) return null;
    return (
        <select aria-label={tr('Ready replies', 'الردود الجاهزة')} value="" onChange={(e) => { const m = data.data.find((x: Row) => x.id === e.target.value); if (m) onPick(m.body.replace(/\{\{\s*name\s*\}\}/g, () => ticket.contact_name ?? '').trim()); }} className={cn(inputClass, 'h-10')}>
            <option value="">{tr('Ready replies…', 'الردود الجاهزة…')}</option>
            {data.data.map((m: Row) => <option key={m.id} value={m.id}>{m.title}</option>)}
        </select>
    );
}

export function Tags({ ticket, onChange }: { ticket: Row; onChange: () => void }) {
    const { tr } = useWords();
    const { run } = useRun();
    const [text, setText] = useState('');
    const save = (tags: string[]) => void run('tags', () => patch(`/api/records/tickets/${ticket.id}`, { tags })).then(onChange);
    return (
        <div className="space-y-2">
            {ticket.tags.length > 0 && <ul className="flex flex-wrap gap-1.5">{ticket.tags.map((t: string) => <li key={t} className="inline-flex max-w-full items-center gap-1 rounded-full bg-carbon-100 py-1 pe-1 ps-2.5 text-xs font-medium"><span dir="auto" className="truncate">{t}</span><button type="button" aria-label={`${tr('Remove tag', 'حذف الوسم')} ${t}`} onClick={() => save(ticket.tags.filter((x: string) => x !== t))} className="rounded-full p-1 hover:bg-carbon-200"><X size={12} /></button></li>)}</ul>}
            {ticket.tags.length < 10 && (
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { save([...ticket.tags, text.trim()]); setText(''); } }}>
                    <input dir="auto" maxLength={40} value={text} onChange={(e) => setText(e.target.value)} aria-label={tr('New tag', 'وسم جديد')} placeholder={tr('New tag', 'وسم جديد')} className={cn(inputClass, 'h-9 min-w-0')} />
                    <Button type="submit" size="sm" variant="secondary" disabled={!text.trim()} aria-label={tr('Add the tag', 'إضافة الوسم')}><Tag size={14} /></Button>
                </form>
            )}
        </div>
    );
}

/** Things done after or beside the answer. */
export function TicketTools({ ticket, onChange }: { ticket: Row; onChange: () => void }) {
    const { tr, lang } = useWords();
    const { busy, run, notice } = useRun();
    const dialogs = useDialogs();
    const done = ['solved', 'closed'].includes(ticket.status) && !ticket.merged_into;
    const merge = async () => {
        const list = await axios.get<Row>('/api/records/tickets?all=1').then((r) => r.data.data.filter((t: Row) => t.id !== ticket.id && !t.merged_into));
        dialogs.form(tr('Bring another ticket here', 'ضم تذكرة أخرى هنا'), {
            submit: tr('Merge', 'دمج'), fields: [{ name: 'from', label: ['Ticket', 'التذكرة'], type: 'select', options: [['', ['Choose', 'اختر']], ...list.map((t: Row) => [t.id, [`#${t.number} ${t.subject}`, `#${t.number} ${t.subject}`]] as const)], hint: ['Its messages move here, and it is closed.', 'تنتقل رسائلها إلى هنا وتُغلق.'] }],
            save: (body) => post(`/api/support/tickets/${ticket.id}/merge`, body), onDone: onChange,
        });
    };
    const article = () =>
        void run('article', () => post<Row>(`/api/support/tickets/${ticket.id}/article`, { language: lang })).then((r) => r && dialogs.form(tr('Read it, correct it, then save', 'اقرأه وصححه ثم احفظه'), {
            initial: { ...r, published: false }, fields: [{ name: 'title', label: ['Question or title', 'السؤال أو العنوان'], required: true }, { name: 'body', label: ['Answer', 'الإجابة'], type: 'textarea', rows: 10, required: true }, { name: 'published', label: ['Published', 'منشور'], type: 'switch' }],
            save: (body) => post('/api/records/articles', body), onDone: () => notice(tr('Saved in the articles.', 'حُفظ في المقالات.')),
        }));
    return (
        <div className="space-y-3 border-t border-carbon-100 pt-4">
            {ticket.rating !== null && <div><p className="font-semibold">{tr(`Rated ${ticket.rating} of 5`, `التقييم ${ticket.rating} من 5`)}</p>{ticket.rating_note && <p dir="auto" className="text-carbon-600 [overflow-wrap:anywhere]">{ticket.rating_note}</p>}</div>}
            {done && ticket.rating === null && (ticket.rate_slug ? <ShareLink path={`/rate/${ticket.rate_slug}`} /> : <Button size="sm" variant="secondary" loading={busy === 'rate'} onClick={() => void run('rate', () => post(`/api/support/tickets/${ticket.id}/ask-rating`)).then(onChange)}><Star size={14} />{tr('Ask for a rating', 'طلب تقييم')}</Button>)}
            <div className="flex flex-wrap gap-2">
                {done && <Button size="sm" variant="secondary" loading={busy === 'article'} onClick={article}><PenLine size={14} />{tr('Make an article of it', 'تحويلها إلى مقال')}</Button>}
                {!ticket.merged_into && <Button size="sm" variant="ghost" onClick={() => void run('merge', merge)}><Merge size={14} />{tr('Merge another ticket', 'دمج تذكرة أخرى')}</Button>}
            </div>
            {ticket.merged_into && <p className="text-carbon-500">{tr('This ticket was merged into another one.', 'دُمجت هذه التذكرة في تذكرة أخرى.')}</p>}
        </div>
    );
}

export function Gaps() {
    const { tr, num } = useWords();
    const { data, reload } = useApi<Row>('/api/support/gaps');
    const dialogs = useDialogs();
    const { run } = useRun();
    if (!data?.gaps.length) return null;
    const close = (id: string) => axios.delete(`/api/support/gaps/${id}`).then(reload);
    return (
        <Panel className="mt-5" title={tr('Searched for, and not found', 'بحثوا عنه ولم يجدوه')} sub={tr('Visitors of the help page looked for these words.', 'كلمات بحث عنها زوار صفحة المساعدة.')}>
            <ul className="divide-y divide-carbon-100 text-body-sm">
                {data.gaps.map((g: Row) => (
                    <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span dir="auto" className="min-w-0 font-medium [overflow-wrap:anywhere]">{g.query}<span className="font-normal text-carbon-500"> × {num(g.count)}</span></span><span className="flex gap-1"><Button size="sm" variant="secondary" onClick={() => dialogs.form(tr('Write an article', 'كتابة مقال'), { initial: { title: g.query, published: true }, fields: [{ name: 'title', label: ['Question or title', 'السؤال أو العنوان'], required: true }, { name: 'body', label: ['Answer', 'الإجابة'], type: 'textarea', rows: 8, required: true }, { name: 'published', label: ['Published', 'منشور'], type: 'switch' }], save: (body) => post('/api/records/articles', body), onDone: () => void close(g.id) })}>{tr('Answer it', 'اكتب إجابته')}</Button><Button size="sm" variant="ghost" aria-label={`${tr('Ignore', 'تجاهل')} ${g.query}`} onClick={() => void run(g.id, () => close(g.id))}>{tr('Ignore', 'تجاهل')}</Button></span></li>
                ))}
            </ul>
        </Panel>
    );
}

const HOURS = { urgent: 4, high: 8, normal: 24, low: 72 };

export function Team() {
    const { tr, num } = useWords();
    const { data, error, reload } = useApi<Row>('/api/support/team');
    const { settings, reload: refresh } = useSettings();
    const { notice } = useRun();
    if (!data || !settings) return <Loading error={error} reload={reload} />;
    const wait = (n: number | null) => (n === null ? '—' : n < 60 ? tr(`${n} min`, `${n} د`) : tr(`${Math.round(n / 60)} h`, `${Math.round(n / 60)} س`));
    const percent = (n: number | null) => (n === null ? '—' : `${n}%`);
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <KpiCard accent="neutral" label={tr('Tickets, last 30 days', 'تذاكر آخر 30 يومًا')} value={num(data.all.tickets)} />
                <KpiCard accent="neutral" label={tr('Solved', 'محلولة')} value={num(data.all.solved)} />
                <KpiCard accent="neutral" label={tr('Answered in time', 'رد في الموعد')} value={percent(data.all.on_time)} />
                <KpiCard accent="neutral" label={tr('Rating', 'التقييم')} value={data.all.rating ?? '—'} hint={tr(`${data.all.rated} ratings`, `${data.all.rated} تقييم`)} />
            </div>
            <Panel title={tr('Each person', 'كل شخص')} bodyClassName="relative overflow-x-auto p-5">
                {!data.people.length ? <p className="text-body-sm text-carbon-500">{tr('Give tickets an owner to compare people here.', 'حدد مسؤولًا لكل تذكرة لتقارن الأداء هنا.')}</p> : (
                    <table className="w-full text-body-sm tabular-nums">
                        <thead><tr className="text-xs text-carbon-500"><th scope="col" className="pb-2 text-start font-medium">{tr('Person', 'الشخص')}</th>{[tr('Tickets', 'التذاكر'), tr('Solved', 'محلولة'), tr('First reply', 'أول رد'), tr('In time', 'في الموعد'), tr('Rating', 'التقييم')].map((h) => <th key={h} scope="col" className="px-2 pb-2 text-end font-medium">{h}</th>)}</tr></thead>
                        <tbody>{data.people.map((p: Row) => <tr key={p.name} className="border-t border-carbon-100"><th scope="row" className="max-w-48 py-2 text-start font-medium"><span dir="auto" className="[overflow-wrap:anywhere]">{p.name}</span></th><td className="px-2 py-2 text-end">{num(p.tickets)}</td><td className="px-2 py-2 text-end">{num(p.solved)}</td><td className="px-2 py-2 text-end">{wait(p.first_reply_minutes)}</td><td className="px-2 py-2 text-end">{percent(p.on_time)}</td><td className="px-2 py-2 text-end">{p.rating ?? '—'}</td></tr>)}</tbody>
                    </table>
                )}
            </Panel>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('What tickets are about', 'عمّ تدور التذاكر')}><Bars rows={data.tags.map((t: Row) => ({ ...t, text: num(t.value) }))} empty={tr('Tag tickets to see what repeats.', 'ضع وسومًا على التذاكر لترى ما يتكرر.')} /></Panel>
                <Panel title={tr('First answer within (hours)', 'أول رد خلال (ساعات)')} sub={tr('For new tickets.', 'للتذاكر الجديدة.')}>
                    <Form
                        submit={tr('Save', 'حفظ')} initial={{ ...HOURS, ...settings.sla_hours }} save={(body) => axios.put('/api/business-settings', { sla_hours: body })} onDone={() => { refresh(); notice(tr('Saved.', 'تم الحفظ.')); }}
                        fields={[{ name: 'urgent', label: ['Urgent', 'عاجلة'], type: 'number', step: '1', half: true, required: true }, { name: 'high', label: ['High', 'مرتفعة'], type: 'number', step: '1', half: true, required: true }, { name: 'normal', label: ['Normal', 'عادية'], type: 'number', step: '1', half: true, required: true }, { name: 'low', label: ['Low', 'منخفضة'], type: 'number', step: '1', half: true, required: true }]}
                    />
                </Panel>
            </div>
            {data.comments.length > 0 && <Panel title={tr('What customers said', 'ما قاله العملاء')}><ul className="divide-y divide-carbon-100 text-body-sm">{data.comments.map((c: Row) => <li key={c.id} className="py-2.5"><b className="tabular-nums">{c.rating}/5</b> · #{c.number}<p dir="auto" className="text-carbon-700 [overflow-wrap:anywhere]">{c.note}</p></li>)}</ul></Panel>}
        </div>
    );
}
