'use client';

import { askFirst } from '@components/UI/Ask';
import { Select } from '@components/Controls';
import { AlertTriangle, Clock, LifeBuoy, Sparkles, UserX } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { useItems } from '@/scenes/rows';
import { TicketRibbon } from '@/scenes/support';
import { cn } from '@/lib/utils';
import { Badge, Empty, Field, inputClass, Loading, Option, patch, post, Records, Row, Section, ShareLink, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';
import { PRIORITY, useSettings, TICKET_STATUS } from './shared';
import { Gaps, Macros, Team } from './care';
import { BAND, BAND_TONE, DESK_CHANNELS, DeskSettings, IntelligenceButton, Overview, SlaChip, STATUS_TONE, TICKET_CHANNELS } from './desk';
import { Ticket, useIntake } from './ticket';
import axios from 'axios';

/** States as people look for them. */
const STATES: readonly Option[] = [['open,in_progress', ['Open', 'مفتوحة']], ...TICKET_STATUS.filter(([v]) => ['pending', 'escalated', 'ai_solved'].includes(v)), ['solved,closed', ['Solved', 'محلولة']]];

/** Ordinary channels, and the one the ticket has now when it is another. */
function Channel({ value, onChange }: { value: string; onChange: (value: unknown) => void }) {
    const { tr, say, label } = useWords();
    const known = DESK_CHANNELS.some(([v]) => v === value);
    return (
        <Select aria-label={tr('Channel', 'القناة')} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-10')}>
            {!known && <option value={value ?? ''}>{value ? label(TICKET_CHANNELS, value) : tr('Opened by the team', 'فتحها الفريق')}</option>}
            {DESK_CHANNELS.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}
        </Select>
    );
}
const CHANNEL: Field = { name: 'channel', label: ['Channel', 'القناة'], type: 'custom', half: true, render: (value, onChange) => <Channel value={value} onChange={onChange} /> };
const EDIT: Field[] = [
    { name: 'subject', label: ['Subject', 'الموضوع'], required: true }, { name: 'category', label: ['Category', 'التصنيف'], half: true }, CHANNEL,
    { name: 'priority', label: ['Priority', 'الأولوية'], type: 'select', options: PRIORITY, half: true }, { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: TICKET_STATUS, half: true },
    { name: 'assignee_id', label: ['Assigned to', 'مسندة إلى'], type: 'member' },
];

function Tickets({ onOpen }: { onOpen: (id: string) => void }) {
    const { tr, label, moment } = useWords();
    const dialogs = useDialogs();
    const intake = useIntake(onOpen);
    const of = useItems();
    const { data } = useApi<Row>('/api/support/summary');
    const add = () =>
        dialogs.form(tr('Open a ticket', 'فتح تذكرة'), {
            fields: [
                { name: 'subject', label: ['Subject', 'الموضوع'], required: true }, { name: 'body', label: ['What does the customer say?', 'ماذا يقول العميل؟'], type: 'textarea' },
                { name: 'contact_id', label: ['Contact', 'العميل'], type: 'ref', from: 'contacts', half: true }, { name: 'priority', label: ['Priority', 'الأولوية'], type: 'select', options: PRIORITY, half: true },
                { name: 'contact_name', label: ['Or their name', 'أو اسمه'], half: true }, { name: 'contact_email', label: ['And email', 'وبريده'], type: 'email', half: true },
                { name: 'contact_phone', label: ['And phone', 'وهاتفه'], type: 'tel', half: true }, { name: 'category', label: ['Category', 'التصنيف'], half: true },
                CHANNEL, { name: 'assignee_id', label: ['Assigned to', 'مسندة إلى'], type: 'member', half: true, hint: ['Empty: whoever in support has the least to do.', 'اتركه فارغًا: يُسند إلى الأقل انشغالًا في فريق الدعم.'] },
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
                resource="tickets" fields={EDIT} onOpen={(r) => onOpen(r.id)}
                // Only what was changed: a ticket from the help page keeps its channel.
                save={(body, row) => patch(`/api/records/tickets/${row!.id}`, Object.fromEntries(Object.entries(body).filter(([k, v]) => v !== (row![k] ?? null))))}
                empty={['No tickets yet. Customers open them from your help page, and calls and automations open them too.', 'لا توجد تذاكر بعد. يفتحها العملاء من صفحة المساعدة، وكذلك المكالمات والأتمتة.']}
                toolbar={() => <><IntelligenceButton /><Button variant="secondary" onClick={intake}><Sparkles size={16} />{tr('Read a message', 'قراءة رسالة')}</Button><Button onClick={add}>{tr('Open a ticket', 'فتح تذكرة')}</Button></>}
                filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATES }, { name: 'priority', label: ['Priority', 'الأولوية'], options: PRIORITY }, ...(data?.tags.length ? [{ name: 'tag', label: ['Tag', 'الوسم'] as const, options: data.tags.map((t: string) => [t, [t, t]] as const) }] : [])]}
                scene={{
                    id: 'support', label: ['tickets by the time that is left', 'التذاكر حسب الوقت المتبقي'], eyebrow: ['Ticket', 'التذكرة'],
                    item: (r) => ({ ...of.tickets(r), open: tr('Open and reply', 'فتح والرد') }), draw: (all) => <TicketRibbon {...all} />,
                }}
                columns={[
                    { key: 'subject', label: ['Ticket', 'التذكرة'], render: (r) => `#${r.number} ${r.subject}` },
                    { key: 'contact_name', label: ['Customer', 'العميل'], render: (r) => <span dir="auto">{r.contact_name ?? '—'}</span> },
                    { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={STATUS_TONE[r.status]}>{label(TICKET_STATUS, r.status)}</Badge> },
                    { key: 'priority', label: ['Priority', 'الأولوية'], render: (r) => label(PRIORITY, r.priority) },
                    { key: 'triage_band', label: ['How soon', 'الاستعجال'], render: (r) => (r.triage_band ? <Badge tone={BAND_TONE[r.triage_band]}>{label(BAND, r.triage_band)}</Badge> : '—') },
                    { key: 'channel', label: ['From', 'من'], render: (r) => label(TICKET_CHANNELS, r.channel) },
                    { key: 'due_at', label: ['Deadline', 'الموعد'], render: (r) => <SlaChip ticket={r} /> },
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
        <Panel split title={tr('Public help page', 'صفحة المساعدة العامة')} sub={tr('Customers search your published articles, and open a ticket when they find no answer.', 'يبحث العملاء في مقالاتك المنشورة، ويفتحون تذكرة إذا لم يجدوا إجابة.')}>
            {settings.help_enabled ? (
                <div className="space-y-4"><ShareLink path={`/help/${settings.slug}`} />{admin && <Button variant="secondary" loading={busy === 'set'} onClick={() => void askFirst({ title: tr('Close the help page?', 'إغلاق صفحة المساعدة؟'), text: tr('Customers who open the link find it closed until you open it again. Your articles stay.', 'العملاء الذين يفتحون الرابط سيجدونها مغلقة حتى تفتحها من جديد، وتبقى مقالاتك.'), action: tr('Close the page', 'إغلاق الصفحة') }).then((yes) => (yes ? set(false) : undefined))}>{tr('Close the page', 'إغلاق الصفحة')}</Button>}</div>
            ) : admin ? <Button loading={busy === 'set'} onClick={() => set(true)}>{tr('Open the page', 'فتح الصفحة')}</Button> : <Empty text={tr('An admin can open this page.', 'يمكن للمدير فتح هذه الصفحة.')} />}
        </Panel>
    );
}

export default function Support() {
    const { tr, num } = useWords();
    const [open, setOpen] = useState<string | null>(null);
    // A bell points at its ticket with ?ticket=…
    useEffect(() => {
        const wanted = new URLSearchParams(window.location.search).get('ticket');
        if (!wanted) return;
        history.replaceState(null, '', `${window.location.pathname}#tickets`);
        setOpen(wanted);
    }, []);
    return (
        <Section module="support" tabs={[{ key: 'tickets', label: ['Tickets', 'التذاكر'] }, { key: 'overview', label: ['Overview', 'نظرة عامة'] }, { key: 'articles', label: ['Articles', 'المقالات'] }, { key: 'help', label: ['Help page', 'صفحة المساعدة'] }, { key: 'macros', label: ['Ready replies', 'ردود جاهزة'] }, { key: 'team', label: ['Performance', 'الأداء'], admin: true }, { key: 'settings', label: ['Settings', 'الإعدادات'] }]}>
            {(tab, go) => (
                <>
                    {tab === 'tickets' && (open ? <Ticket id={open} onBack={() => setOpen(null)} /> : <Tickets onOpen={setOpen} />)}
                    {tab === 'overview' && <Overview onOpen={(id) => { setOpen(id); go('tickets'); }} />}
                    {tab === 'settings' && <DeskSettings />}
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
