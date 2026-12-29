'use client';

import { AlertTriangle, Clock, LifeBuoy, MailWarning, Sparkles, UserX } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Back, Badge, Empty, inputClass, Loading, Option, patch, Picker, post, Records, Row, Section, ShareLink, Tone, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';
import { PRIORITY, SOURCES, useSettings } from './shared';
import { Gaps, Macros, ReadyReplies, Tags, Team, TicketTools } from './care';
import axios from 'axios';

const STATUS: readonly Option[] = [['open', ['Open', 'مفتوحة']], ['pending', ['Waiting for customer', 'بانتظار العميل']], ['solved', ['Solved', 'محلولة']], ['closed', ['Closed', 'مغلقة']]];
const TONE: Record<string, Tone> = { open: 'warn', pending: 'info', solved: 'good', closed: 'neutral' };
const CHANNELS: readonly Option[] = [['help', ['Help page', 'صفحة المساعدة']], ['manual', ['Opened by the team', 'فتحها الفريق']], ...SOURCES.filter(([v]) => v !== 'manual')];
const late = (t: Row) => ['open', 'pending'].includes(t.status) && !t.first_reply_at && new Date(t.due_at) < new Date();

function Ticket({ id, onBack }: { id: string; onBack: () => void }) {
    const { tr, say, label, moment, lang } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/support/tickets/${id}`);
    const { busy, run, notice } = useRun();
    const [body, setBody] = useState('');
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const { ticket, messages, conversation, email_ready } = data;
    const change = (part: Row) => void run('change', () => patch(`/api/records/tickets/${id}`, part)).then(reload);
    const send = (note: boolean) =>
        void run(note ? 'note' : 'send', () => post(`/api/support/tickets/${id}/reply`, { body, note })).then((r) => {
            if (!r) return;
            setBody('');
            reload();
            if (!note) notice(r.delivered === 'inbox' ? tr('Sent in the conversation.', 'أُرسل في المحادثة.') : r.delivered === 'email' ? tr('Sent by email.', 'أُرسل بالبريد.') : tr('Saved here only. Nothing was sent to the customer.', 'حُفظ هنا فقط، ولم يُرسل شيء إلى العميل.'));
        });
    const reach = ticket.conversation_id ? tr('Your reply goes to the customer in the same conversation.', 'يصل ردك إلى العميل في المحادثة نفسها.') : ticket.contact_email && email_ready ? tr('Your reply goes by email.', 'يصل ردك بالبريد الإلكتروني.') : null;
    const WHO: Record<string, string> = { customer: ticket.contact_name || tr('Customer', 'العميل'), team: tr('Team', 'الفريق'), note: tr('Internal note', 'ملاحظة داخلية') };
    return (
        <>
            <Back onClick={onBack} />
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                <Panel className="lg:col-span-2" title={<span dir="auto">#{ticket.number} {ticket.subject}</span>}>
                    {conversation.length > 0 && (
                        <details open className="mb-5 rounded-xl bg-carbon-50 p-4 text-body-sm">
                            <summary className="cursor-pointer font-medium">{tr('Conversation in the inbox', 'المحادثة في صندوق الوارد')}</summary>
                            <ol className="mt-3 space-y-2">{conversation.map((m: Row) => <li key={m.id}><b className="text-xs text-carbon-500">{m.direction === 'in' ? WHO.customer : WHO.team}</b><p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body ?? `[${m.type}]`}</p></li>)}</ol>
                        </details>
                    )}
                    <ol className="space-y-3">
                        {messages.map((m: Row) => (
                            <li key={m.id} className={cn('rounded-xl border border-carbon-200 p-4 text-body-sm', m.author === 'team' && 'bg-carbon-50', m.author === 'note' && 'border-warning-border bg-warning-bg')}>
                                <div className="mb-1 flex justify-between gap-2 text-xs text-carbon-500"><b dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{WHO[m.author]}</b><time className="shrink-0">{moment(m.created_at)}</time></div>
                                <p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</p>
                            </li>
                        ))}
                    </ol>
                    <div className="mt-5 space-y-2">
                        <ReadyReplies ticket={ticket} onPick={(text) => setBody((b) => (b.trim() ? `${b.trim()}\n${text}` : text))} />
                        <textarea dir="auto" rows={5} value={body} onChange={(e) => setBody(e.target.value)} aria-label={tr('Write a reply', 'اكتب ردًا')} placeholder={tr('Write a reply', 'اكتب ردًا')} className={cn(inputClass, 'py-2 leading-relaxed')} />
                        {reach ? <p className="text-xs text-carbon-500">{reach}</p> : <p className="flex items-start gap-1.5 text-xs text-carbon-600"><MailWarning size={14} className="mt-0.5 shrink-0 text-warning" />{tr('There is no way to reach this customer from here, so the reply is only kept in the ticket.', 'لا توجد وسيلة للوصول إلى هذا العميل من هنا، لذلك يُحفظ الرد داخل التذكرة فقط.')}</p>}
                        <div className="flex flex-wrap justify-end gap-2">
                            <Button variant="ghost" loading={busy === 'suggest'} onClick={() => void run('suggest', () => post(`/api/support/tickets/${id}/suggest`, { language: lang })).then((r) => r && setBody(r.reply))}><Sparkles size={16} />{tr('Suggest a reply', 'اقترح ردًا')}</Button>
                            <Button variant="secondary" disabled={!body.trim()} loading={busy === 'note'} onClick={() => send(true)}>{tr('Save as note', 'حفظ كملاحظة')}</Button>
                            <Button disabled={!body.trim()} loading={busy === 'send'} onClick={() => send(false)}>{reach ? tr('Send', 'إرسال') : tr('Keep reply', 'حفظ الرد')}</Button>
                        </div>
                    </div>
                </Panel>
                <Panel title={tr('Details', 'التفاصيل')} bodyClassName="space-y-4 p-5 text-body-sm">
                    <label className="block space-y-1"><span className="text-carbon-500">{tr('Status', 'الحالة')}</span><select value={ticket.status} onChange={(e) => change({ status: e.target.value })} className={cn(inputClass, 'h-10')}>{STATUS.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</select></label>
                    <label className="block space-y-1"><span className="text-carbon-500">{tr('Priority', 'الأولوية')}</span><select value={ticket.priority} onChange={(e) => change({ priority: e.target.value })} className={cn(inputClass, 'h-10')}>{PRIORITY.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</select></label>
                    <label htmlFor="ticket-owner" className="block space-y-1"><span className="text-carbon-500">{tr('Assigned to', 'مسندة إلى')}</span><Picker id="ticket-owner" from="member" value={ticket.assignee_id ?? ''} onChange={(v) => change({ assignee_id: v || null })} /></label>
                    <dl className="space-y-2 border-t border-carbon-100 pt-4">
                        <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Customer', 'العميل')}</dt><dd dir="auto" className="min-w-0 truncate">{ticket.contact_name ?? '—'}</dd></div>
                        <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Email', 'البريد')}</dt><dd dir="ltr" className="min-w-0 truncate">{ticket.contact_email ?? '—'}</dd></div>
                        <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Came from', 'وردت من')}</dt><dd>{label(CHANNELS, ticket.channel)}</dd></div>
                        <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('First reply due', 'موعد أول رد')}</dt><dd>{ticket.first_reply_at ? tr('Answered', 'تم الرد') : moment(ticket.due_at)}</dd></div>
                    </dl>
                    <Tags ticket={ticket} onChange={reload} />
                    <TicketTools ticket={ticket} onChange={reload} />
                </Panel>
            </div>
        </>
    );
}

function Tickets({ onOpen }: { onOpen: (id: string) => void }) {
    const { tr, label, moment } = useWords();
    const dialogs = useDialogs();
    const { data } = useApi<Row>('/api/support/summary');
    const add = () =>
        dialogs.form(tr('Open a ticket', 'فتح تذكرة'), {
            fields: [
                { name: 'subject', label: ['Subject', 'الموضوع'], required: true }, { name: 'body', label: ['What does the customer say?', 'ماذا يقول العميل؟'], type: 'textarea' },
                { name: 'contact_id', label: ['Contact', 'العميل'], type: 'ref', from: 'contacts', half: true }, { name: 'priority', label: ['Priority', 'الأولوية'], type: 'select', options: PRIORITY, half: true },
                { name: 'contact_name', label: ['Or their name', 'أو اسمه'], half: true }, { name: 'contact_email', label: ['And email', 'وبريده'], type: 'email', half: true },
            ],
            save: (body) => post('/api/support/tickets', body), onDone: (r: Row) => onOpen(r.id),
        });
    const wait = data?.first_reply_minutes;
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <KpiCard accent="neutral" icon={LifeBuoy} label={tr('Open', 'مفتوحة')} value={data?.open} />
                <KpiCard accent={data?.late ? 'error' : 'neutral'} icon={AlertTriangle} label={tr('Late first reply', 'تأخر أول رد')} value={data?.late} />
                <KpiCard accent="neutral" icon={UserX} label={tr('No owner', 'بلا مسؤول')} value={data?.unassigned} />
                <KpiCard accent="neutral" icon={Clock} label={tr('Average first reply', 'متوسط أول رد')} value={!data ? undefined : wait === null ? '—' : wait < 60 ? tr(`${wait} min`, `${wait} د`) : tr(`${Math.round(wait / 60)} h`, `${Math.round(wait / 60)} س`)} hint={tr('Last 30 days', 'آخر 30 يومًا')} />
            </div>
            <Records
                resource="tickets" fields={[]} onOpen={(r) => onOpen(r.id)}
                empty={['No tickets yet. Customers open them from your help page, and calls and automations open them too.', 'لا توجد تذاكر بعد. يفتحها العملاء من صفحة المساعدة، وكذلك المكالمات والأتمتة.']}
                toolbar={() => <Button onClick={add}>{tr('Open a ticket', 'فتح تذكرة')}</Button>}
                filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATUS }, { name: 'priority', label: ['Priority', 'الأولوية'], options: PRIORITY }, ...(data?.tags.length ? [{ name: 'tag', label: ['Tag', 'الوسم'] as const, options: data.tags.map((t: string) => [t, [t, t]] as const) }] : [])]}
                columns={[
                    { key: 'subject', label: ['Ticket', 'التذكرة'], render: (r) => `#${r.number} ${r.subject}` },
                    { key: 'contact_name', label: ['Customer', 'العميل'], render: (r) => <span dir="auto">{r.contact_name ?? '—'}</span> },
                    { key: 'status', label: ['Status', 'الحالة'], render: (r) => <span className="inline-flex flex-wrap gap-1"><Badge tone={TONE[r.status]}>{label(STATUS, r.status)}</Badge>{late(r) && <Badge tone="bad">{tr('Late', 'متأخرة')}</Badge>}</span> },
                    { key: 'priority', label: ['Priority', 'الأولوية'], render: (r) => label(PRIORITY, r.priority) },
                    { key: 'created_at', label: ['Opened', 'فُتحت'], render: (r) => moment(r.created_at) },
                ]}
            />
        </div>
    );
}

function Help() {
    const { tr } = useWords();
    const admin = useIsAdmin();
    const { settings, reload } = useSettings();
    const { busy, run, notice } = useRun();
    if (!settings) return <Loading />;
    const set = (help_enabled: boolean) => void run('set', () => axios.put('/api/business-settings', { help_enabled })).then(reload);
    return (
        <Panel title={tr('Public help page', 'صفحة المساعدة العامة')} sub={tr('Customers search your published articles, and open a ticket when they find no answer.', 'يبحث العملاء في مقالاتك المنشورة، ويفتحون تذكرة إذا لم يجدوا إجابة.')}>
            {settings.help_enabled ? (
                <div className="max-w-xl space-y-4"><ShareLink path={`/help/${settings.slug}`} />{admin && <Button variant="secondary" loading={busy === 'set'} onClick={() => set(false)}>{tr('Close the page', 'إغلاق الصفحة')}</Button>}</div>
            ) : admin ? <Button loading={busy === 'set'} onClick={() => set(true)}>{tr('Open the page', 'فتح الصفحة')}</Button> : <Empty text={tr('An admin can open this page.', 'يمكن للمدير فتح هذه الصفحة.')} />}
        </Panel>
    );
}

export default function Support() {
    const { tr, num } = useWords();
    const [open, setOpen] = useState<string | null>(null);
    return (
        <Section module="support" tabs={[{ key: 'tickets', label: ['Tickets', 'التذاكر'] }, { key: 'articles', label: ['Articles', 'المقالات'] }, { key: 'help', label: ['Help page', 'صفحة المساعدة'] }, { key: 'macros', label: ['Ready replies', 'ردود جاهزة'] }, { key: 'team', label: ['Performance', 'الأداء'], admin: true }]}>
            {(tab) => (
                <>
                    {tab === 'tickets' && (open ? <Ticket id={open} onBack={() => setOpen(null)} /> : <Tickets onOpen={setOpen} />)}
                    {tab === 'help' && <Help />}
                    {tab === 'macros' && <Macros />}
                    {tab === 'team' && <Team />}
                    {tab === 'articles' && (
                        <>
                        <Records
                            resource="articles" defaults={{ published: true }} add={['Write an article', 'كتابة مقال']}
                            fields={[{ name: 'title', label: ['Question or title', 'السؤال أو العنوان'], required: true }, { name: 'body', label: ['Answer', 'الإجابة'], type: 'textarea', rows: 10, required: true }, { name: 'published', label: ['Published', 'منشور'], type: 'switch', hint: ['Shown on the help page and used by AI replies and calls.', 'يظهر في صفحة المساعدة وتستخدمه الردود المقترحة والمكالمات.'] }]}
                            empty={['No articles yet. Answer the questions customers repeat; suggested replies and calls read them too.', 'لا توجد مقالات بعد. أجب عن الأسئلة المتكررة، فالردود المقترحة والمكالمات تعتمد عليها.']}
                            columns={[
                                { key: 'title', label: ['Title', 'العنوان'] },
                                { key: 'published', label: ['Status', 'الحالة'], render: (r) => <Badge tone={r.published ? 'good' : 'neutral'}>{r.published ? tr('Published', 'منشور') : tr('Draft', 'مسودة')}</Badge> },
                                { key: 'views', label: ['Views', 'المشاهدات'], end: true, render: (r) => num(r.views) },
                            ]}
                        />
                        <Gaps />
                        </>
                    )}
                </>
            )}
        </Section>
    );
}
