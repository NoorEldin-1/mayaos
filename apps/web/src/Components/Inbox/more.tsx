'use client';

/** What the inbox does beyond answering: new messages, who the customer is, who takes care of them, and cleaning up. */
import { Select } from '@components/Controls';
import axios from 'axios';
import { AlertTriangle, ChevronRight, ImageOff, Mail, MessageCircle, Send, UserRound, UsersRound } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Button from '@components/UI/Button';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Badge, Empty, Field, Form, inputClass, Loading, Option, post, Row, useApi, useDialogs, useRun, useWords, Words } from '@/modules/kit';
import { localize, messageOf } from '@/modules/messages';
import { STATUS as ORDER } from '@/modules/products/orders/words';
import { TICKET_STATUS as TICKET } from '@/modules/shared';
import type { Conversation } from './parts';

/** The work of the inbox by the names the agent and the automations use too. */
export const omni = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/operations-hub/run', { action, input });

function useOmni(action: string) {
    const { lang } = useWords();
    const [state, setState] = useState<{ data: Row | null; error: string | null }>({ data: null, error: null });
    const [turn, setTurn] = useState(0);
    useEffect(() => {
        let live = true;
        omni(action).then((data) => live && setState({ data, error: null }), (e: unknown) => live && setState((s) => ({ ...s, error: messageOf(e, lang) })));
        return () => { live = false; };
    }, [action, turn]); // eslint-disable-line react-hooks/exhaustive-deps
    return { ...state, reload: () => setTurn((n) => n + 1) };
}

/* ── Accounts that look connected but may not deliver ─────────────────── */

const WARNINGS: Record<string, Words> = {
    token_invalid: ['has lost its permission, so messages may not go out. Reconnect it.', 'فقد صلاحيته، وقد لا تصل الرسائل. أعد ربطه.'],
    token_expired: ['has expired, so its mail is not read. Reconnect it.', 'انتهت صلاحيته، فلا يُقرأ بريده. أعد ربطه.'],
    webhook_missing: ['does not send us its messages. Reconnect it to receive them.', 'لا يرسل إلينا رسائله. أعد ربطه لاستقبالها.'],
    test_number: ['is a test number of Meta: it reaches only the numbers you registered there.', 'رقم تجريبي من Meta، ولا يصل إلا إلى الأرقام المسجلة هناك.'],
};

export function ReadinessBanner() {
    const { tr, say } = useWords();
    const { data } = useOmni('channel_readiness');
    const wrong = ((data?.channels ?? []) as Row[]).filter((c) => WARNINGS[c.warning]);
    if (!wrong.length) return null;
    return (
        <div role="note" className="flex shrink-0 items-start gap-2 border-b border-border bg-warning-bg px-4 py-2 text-xs">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <ul className="min-w-0 flex-1 space-y-0.5">{wrong.map((c) => <li key={c.account_id}><bdi className="font-semibold">{c.name}</bdi> {say(WARNINGS[c.warning])}</li>)}</ul>
            <Link href="/integrations" className="shrink-0 font-medium underline underline-offset-2">{tr('Integrations', 'التكاملات')}</Link>
        </div>
    );
}

/* ── Emails ───────────────────────────────────────────────────────────── */

export interface EmailPart { id: string; subject?: string | null; has_html?: boolean; from?: string | null; to?: string | null }

export function EmailHead({ m }: { m: EmailPart }) {
    const { tr } = useWords();
    if (!m.subject && !m.to) return null;
    return (
        <div className="mb-2 border-b border-border/40 pb-2">
            {m.subject && <p dir="auto" className="break-words font-semibold">{m.subject}</p>}
            {m.to && <p className="mt-0.5 break-all text-xs opacity-70">{tr('To', 'إلى')} <bdi>{m.to}</bdi></p>}
        </div>
    );
}

/** The email as it was designed. It runs no scripts, and pictures from outside tell the sender that it was read, so they wait to be asked for. */
export function Designed({ m }: { m: EmailPart }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const [html, setHtml] = useState<string | null>(null);
    const [pictures, setPictures] = useState(false);
    if (!m.has_html) return null;
    if (html === null) {
        return <Button size="sm" variant="ghost" className="mt-1 -ms-2" loading={busy === 'html'} onClick={() => void run('html', () => axios.get(`/api/inbox/messages/${m.id}/html`)).then((r) => r && setHtml(String(r.data.html)))}>{tr('Show the original email', 'عرض البريد بشكله الأصلي')}</Button>;
    }
    const rules = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:${pictures ? ' https:' : ''}`;
    return (
        <div className="mt-2 w-[min(560px,70vw)] max-w-full space-y-1">
            <iframe title={m.subject ?? tr('Email', 'بريد إلكتروني')} sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={`<meta http-equiv="Content-Security-Policy" content="${rules}"><base target="_blank">${html}`} className="h-96 w-full rounded-lg border border-border bg-white" />
            <div className="flex flex-wrap gap-1">
                {!pictures && <Button size="sm" variant="ghost" onClick={() => setPictures(true)}><ImageOff size={13} />{tr('Show pictures', 'إظهار الصور')}</Button>}
                <Button size="sm" variant="ghost" onClick={() => setHtml(null)}>{tr('Show the text only', 'عرض النص فقط')}</Button>
            </div>
        </div>
    );
}

/* ── Who takes care of it, and who they are ───────────────────────────── */

export function AssignSelect({ c, onChange }: { c: Conversation; onChange: (c: Conversation) => void }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const { data } = useApi<Row>('/api/team');
    const people = ((data?.members ?? []) as Row[]).filter((m) => !m.disabled).map((m) => m.user as Row);
    return (
        <Select
            aria-label={tr('Taken care of by', 'يتابعها')} value={c.assigned_to ?? ''} disabled={busy !== null}
            onChange={(e) => void run('assign', () => axios.patch(`/api/inbox/conversations/${c.id}/assign`, { user_id: e.target.value || null })).then((r) => r && onChange(r.data.conversation))}
            className="h-8 min-w-0 max-w-[60%] truncate rounded-lg border border-border bg-card px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
        >
            <option value="">{tr('Nobody yet', 'لا أحد بعد')}</option>
            {c.assigned_to && !people.some((p) => p.id === c.assigned_to) && <option value={c.assigned_to}>…</option>}
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
    );
}

function Lines({ title, rows, all, href }: { title: string; rows: ReactNode[]; all: number; href: string }) {
    const { num } = useWords();
    if (!all) return null;
    return (
        <div>
            <Link href={href} className="mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground hover:text-foreground">{title} ({num(all)})<ChevronRight className="size-3.5 rtl:-scale-x-100" /></Link>
            <ul className="space-y-1">{rows}</ul>
        </div>
    );
}

/** The customer in the other sections: what they bought, and what they are waiting for. */
export function PersonCard({ c }: { c: Conversation }) {
    const { tr, label, money, day } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/inbox/conversations/${c.id}/person`);
    if (!data) return <div className="p-5"><Loading error={error} reload={reload} /></div>;
    const { customer } = data;
    const [orders, tickets, deals] = [data.orders as Row[], data.tickets as Row[], data.deals as Row[]];
    return (
        <section className="space-y-4 p-5 text-sm">
            <h3 className="flex items-center gap-2 text-sm"><UserRound className="size-4 text-primary" />{tr('Customer', 'العميل')}</h3>
            {customer ? (
                <div className="space-y-1">
                    <p className="flex flex-wrap items-center gap-2"><span dir="auto" className="min-w-0 break-words font-medium">{customer.name}</span><Badge tone={customer.lifecycle === 'customer' ? 'good' : 'neutral'}>{customer.lifecycle === 'customer' ? tr('Customer', 'عميل') : tr('Not a customer yet', 'ليس عميلًا بعد')}</Badge></p>
                    {[customer.company, customer.email, customer.phone].filter(Boolean).map((x) => <p key={x} className="break-all text-xs text-muted-foreground"><bdi>{x}</bdi></p>)}
                    {customer.total_spend !== null && customer.total_spend > 0 && <p className="text-xs text-muted-foreground">{tr('Paid so far', 'إجمالي ما دفعه')}: <b className="tabular-nums text-foreground">{money(customer.total_spend, data.orders[0]?.currency ?? data.invoices?.[0]?.currency ?? 'USD')}</b></p>}
                </div>
            ) : <p className="text-pretty text-muted-foreground">{tr('Not in your customers yet.', 'غير موجود في عملائك بعد.')}</p>}
            <Lines title={tr('Orders', 'الطلبات')} href="/products#orders" all={orders.length} rows={orders.slice(0, 3).map((o) => <li key={o.id} className="flex justify-between gap-2"><Link dir="ltr" href={`/products?order=${o.id}`} className="underline underline-offset-2">{o.order_number}</Link><span className="text-muted-foreground">{label(ORDER, o.status)} · {day(o.created_at)}</span></li>)} />
            <Lines title={tr('Tickets', 'التذاكر')} href="/support" all={tickets.length} rows={tickets.slice(0, 3).map((x) => <li key={x.id} className="flex justify-between gap-2"><span dir="auto" className="min-w-0 truncate">{x.subject}</span><span className="shrink-0 text-muted-foreground">{label(TICKET, x.status)}</span></li>)} />
            <Lines title={tr('Deals', 'الصفقات')} href="/sales" all={deals.length} rows={deals.slice(0, 3).map((x) => <li key={x.id} dir="auto" className="truncate">{x.title}</li>)} />
        </section>
    );
}

/* ── A new message ────────────────────────────────────────────────────── */

type Kind = 'people' | 'email' | 'whatsapp' | 'direct' | 'hand';
const DIRECT: readonly Option[] = [['sms', ['SMS', 'رسالة SMS']], ['telegram', ['Telegram', 'Telegram']], ['messenger', ['Messenger', 'Messenger']], ['instagram', ['Instagram', 'Instagram']]];
const HAND: readonly Option[] = [['web', ['Website or in person', 'الموقع أو شخصيًا']], ['whatsapp', ['WhatsApp', 'WhatsApp']], ['email', ['Email', 'بريد إلكتروني']], ['instagram', ['Instagram', 'Instagram']], ['sms', ['SMS', 'رسالة SMS']]];
const EMAIL: Field[] = [
    { name: 'to', label: ['To', 'إلى'], type: 'email', required: true }, { name: 'subject', label: ['Subject', 'الموضوع'] }, { name: 'body', label: ['Message', 'الرسالة'], type: 'textarea', rows: 7, required: true },
];
const STRAIGHT: Field[] = [
    { name: 'channel', label: ['Channel', 'القناة'], type: 'select', options: DIRECT },
    { name: 'to', label: ['Phone number or account id', 'رقم الهاتف أو معرّف الحساب'], required: true, hint: ['Telegram, Messenger and Instagram reach only people who wrote to you before.', 'لا يصل Telegram وMessenger وInstagram إلا إلى من راسلك من قبل.'] },
    { name: 'body', label: ['Message', 'الرسالة'], type: 'textarea', rows: 5, required: true },
];
const BY_HAND: Field[] = [
    { name: 'contact_name', label: ['Name', 'الاسم'], required: true }, { name: 'channel', label: ['How they reached you', 'كيف تواصل معك'], type: 'select', options: HAND },
    { name: 'content', label: ['What they said', 'ماذا قال'], type: 'textarea', rows: 4, hint: ['Nothing is sent to anybody.', 'لن يُرسل شيء لأحد.'] },
];

/** `onDone` gets the conversation the message is in. */
export function NewMessage({ onPeople, onDone }: { onPeople: () => void; onDone: (conversationId: string) => void }) {
    const { tr, lang } = useWords();
    const { notice } = useRun();
    const [kind, setKind] = useState<Kind | null>(null);
    const finish = (r: Row) => {
        if (r.delivery && r.delivery !== 'sent') notice(`${tr('Not delivered', 'لم تُسلَّم')}: ${localize(r.reason ?? '', lang)}`, false);
        else notice(r.delivery ? tr('Sent', 'أُرسلت') : tr('Added to the inbox', 'أُضيفت إلى الصندوق'));
        onDone(r.conversation_id);
    };
    if (!kind) {
        const choices: [Kind, typeof Mail, string, string][] = [
            ['email', Mail, tr('Email', 'بريد إلكتروني'), tr('A new email to any address', 'رسالة بريد جديدة إلى أي عنوان')],
            ['whatsapp', MessageCircle, 'WhatsApp', tr('An approved template to any number', 'قالب معتمد إلى أي رقم')],
            ['direct', Send, tr('SMS and other channels', 'SMS وقنوات أخرى'), tr('A text to a number or an account', 'نص إلى رقم أو حساب')],
            ['people', UsersRound, tr('People in the inbox', 'أشخاص من الصندوق'), tr('One message to several customers', 'رسالة واحدة إلى عدة عملاء')],
            ['hand', UserRound, tr('Add by hand', 'إضافة يدوية'), tr('Somebody who called or came by', 'شخص اتصل أو زارك')],
        ];
        return (
            <ul className="space-y-2">{choices.map(([key, Icon, name, text]) => (
                <li key={key}><button type="button" onClick={() => (key === 'people' ? onPeople() : setKind(key))} className="flex w-full items-center gap-3 rounded-xl border border-border p-3 text-start transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted"><Icon className="size-4" /></span><span className="min-w-0"><span className="block text-sm font-medium">{name}</span><span className="block text-xs text-muted-foreground">{text}</span></span>
                </button></li>
            ))}</ul>
        );
    }
    const back = () => setKind(null);
    if (kind === 'whatsapp') return <NewWhatsApp onBack={back} onDone={finish} />;
    const [fields, action, submit] = kind === 'email' ? [EMAIL, 'send_email', tr('Send', 'إرسال')] as const : kind === 'direct' ? [STRAIGHT, 'send_channel', tr('Send', 'إرسال')] as const : [BY_HAND, 'create_conversation', tr('Add', 'إضافة')] as const;
    return <Form key={kind} fields={fields} submit={submit} save={(body) => omni(action, body)} onDone={finish} onCancel={back} />;
}

/** WhatsApp lets a business write first with an approved template only, so the real ones are offered. */
function NewWhatsApp({ onBack, onDone }: { onBack: () => void; onDone: (r: Row) => void }) {
    const { tr, num } = useWords();
    const { data, error, reload } = useOmni('list_whatsapp_templates');
    const [picked, setPicked] = useState(0);
    const [values, setValues] = useState<string[]>([]);
    const usable = useMemo(() => ((data?.templates ?? []) as Row[]).filter((x) => x.sendable), [data]);
    if (!data) return <Loading error={error} reload={reload} />;
    if (data.reason === 'not_connected') return <Empty text={tr('WhatsApp is not connected yet. Connect it from Integrations.', 'واتساب غير مربوط بعد. اربطه من صفحة التكاملات.')} />;
    const who: Field[] = [{ name: 'to', label: ['Phone number with the country code', 'رقم الهاتف مع كود الدولة'], type: 'tel', required: true }, { name: 'contact_name', label: ['Name', 'الاسم'] }];
    const chosen = usable[picked];
    // A template whose list could not be read can still be sent by its name.
    const manual: Field[] = [{ name: 'template', label: ['Name of the template', 'اسم القالب'], required: true }, { name: 'language', label: ['Language code', 'رمز اللغة'], half: true, hint: ['For example ar or en_US', 'مثل ar أو en_US'] }, { name: 'body', label: ['Text of its blank', 'نص الفراغ'], half: true }];
    const text = chosen && String(chosen.body).replace(/\{\{\s*(\d+)\s*\}\}/g, (all, n: string) => values[Number(n) - 1]?.trim() || all);
    return (
        <div className="space-y-4">
            {!usable.length && <p role="note" className="rounded-lg bg-warning-bg px-3 py-2 text-body-sm">{tr('No approved template was found on this number. If you know the name of one, write it here.', 'لا يوجد قالب معتمد على هذا الرقم. إذا كنت تعرف اسم قالب فاكتبه هنا.')}</p>}
            {chosen && (
                <div className="space-y-3">
                    <label className="block space-y-1.5 text-sm font-medium">{tr('Template', 'القالب')}
                        <Select value={picked} onChange={(e) => { setPicked(Number(e.target.value)); setValues([]); }} className={cn(inputClass, 'h-10 font-normal')}>{usable.map((x, i) => <option key={`${x.name}-${x.language}`} value={i}>{x.name} · {x.language}</option>)}</Select>
                    </label>
                    {Array.from({ length: chosen.body_variables }, (_, i) => <label key={`${picked}-${i}`} className="block space-y-1.5 text-sm font-medium">{tr(`Blank ${num(i + 1)}`, `الفراغ ${num(i + 1)}`)}<input dir="auto" maxLength={500} value={values[i] ?? ''} onChange={(e) => setValues((s) => { const next = [...s]; next[i] = e.target.value; return next; })} className={cn(inputClass, 'h-10 font-normal')} /></label>)}
                    <p dir="auto" className="max-h-48 overflow-y-auto whitespace-pre-line rounded-xl bg-carbon-50 p-3 text-sm">{text}</p>
                </div>
            )}
            <Form
                fields={chosen ? who : [...who, ...manual]} submit={tr('Send', 'إرسال')} onDone={onDone} onCancel={onBack}
                save={(body) => omni('send_whatsapp', chosen ? { ...body, template: chosen.name, language: chosen.language, values: Array.from({ length: chosen.body_variables }, (_, i) => values[i]?.trim() ?? '') } : body)}
            />
        </div>
    );
}

/* ── For admins: starting over, and repairing ─────────────────────────── */

const Count = ({ rows }: { rows: [string, number][] }) => {
    const { num } = useWords();
    return <dl className="grid grid-cols-3 gap-2 text-center">{rows.map(([name, n]) => <div key={name} className="flex flex-col-reverse rounded-xl bg-carbon-50 px-2 py-3"><dt className="text-xs text-carbon-500">{name}</dt><dd className="text-lg font-semibold tabular-nums">{num(n)}</dd></div>)}</dl>;
};

/** First how much would go, then the button. The key it got works once and for five minutes. */
export function ResetInbox({ onDone }: { onDone: () => void }) {
    const { tr, num } = useWords();
    const { busy, run } = useRun();
    const { data, error, reload } = useOmni('reset_omni_conversations');
    if (!data) return <Loading error={error} reload={reload} />;
    const { scope } = data;
    const clear = () => run('reset', () => omni('reset_omni_conversations', { confirm: true, confirmation_token: data.confirmation_token }), tr('The inbox is empty now.', 'الصندوق فارغ الآن.'));
    return (
        <div className="space-y-4">
            <Count rows={[[tr('Conversations', 'محادثات'), scope.conversations], [tr('Messages', 'رسائل'), scope.messages], [tr('Analyses', 'تحليلات'), scope.intake]]} />
            <p className="text-pretty text-body-sm text-carbon-600">{tr('Every conversation of this workspace disappears now, on all channels. They are deleted for good after 30 days. Customers, orders and tickets stay.', 'ستختفي كل محادثات مساحة العمل الآن على كل القنوات، وتُحذف نهائيًا بعد 30 يومًا. ويبقى العملاء والطلبات والتذاكر.')}</p>
            <div className="flex justify-end"><Button variant="danger" disabled={!scope.conversations} loading={busy === 'reset'} onClick={() => void clear().then((r) => (r ? onDone() : reload()))}>{tr(`Clear ${num(scope.conversations)} conversations`, `إخلاء ${num(scope.conversations)} محادثة`)}</Button></div>
        </div>
    );
}

export function RepairInbox({ onDone }: { onDone: () => void }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const [found, setFound] = useState<Row | null>(null);
    const ask = (dry_run: boolean) => run('repair', () => post('/api/inbox/repair', { dry_run }), dry_run ? undefined : tr('Done', 'تم'));
    const work = found && found.resolved + found.merged + found.usernames + found.stamped;
    return (
        <div className="space-y-4">
            <p className="text-pretty text-body-sm text-carbon-600">{tr('Looks up customers of Messenger and Instagram who have no name, and puts the comments and the messages of one person together.', 'يبحث عن أسماء عملاء Messenger وInstagram الناقصة، ويجمع تعليقات الشخص الواحد ورسائله في محادثة واحدة.')}</p>
            {found && <Count rows={[[tr('Names found', 'أسماء وُجدت'), found.resolved], [tr('Put together', 'محادثات تُجمع'), found.merged], [tr('Left as they are', 'تبقى كما هي'), found.unresolved + found.skipped]]} />}
            {found && !work && <p role="status" className="text-body-sm">{tr('There is nothing to repair.', 'لا يوجد ما يحتاج إلى إصلاح.')}</p>}
            <div className="flex justify-end">{found && work ? <Button loading={busy === 'repair'} onClick={() => void ask(false).then((r) => r && onDone())}>{tr('Repair', 'إصلاح')}</Button> : <Button variant="secondary" loading={busy === 'repair'} onClick={() => void ask(true).then((r) => r && setFound(r))}>{tr('Look', 'فحص')}</Button>}</div>
        </div>
    );
}

export const useInboxTools = (reload: () => void) => {
    const { tr } = useWords();
    const dialogs = useDialogs();
    const done = () => { dialogs.close(); reload(); };
    return [
        { label: tr('Repair names and duplicates', 'إصلاح الأسماء والتكرار'), run: () => dialogs.open(tr('Repair names and duplicates', 'إصلاح الأسماء والتكرار'), <RepairInbox onDone={done} />) },
        { label: tr('Clear the inbox', 'إخلاء الصندوق'), run: () => dialogs.open(tr('Clear the inbox', 'إخلاء الصندوق'), <ResetInbox onDone={done} />) },
    ];
};
