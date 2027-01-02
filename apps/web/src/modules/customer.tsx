'use client';

/** One customer in every section, and the lists that say who to talk to next. */
import { askFirst } from '@components/UI/Ask';
import { CalendarClock, GitMerge, Upload } from 'lucide-react';
import { ChangeEvent, FormEvent, ReactNode, useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import { useOnScreen } from '@stores/useOnScreen';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { readCsv } from './csv';
import { Back, Badge, Bars, Empty, inputClass, Loading, Option, patch, post, Row, useApi, useDialogs, useIsAdmin, useRun, useWords, Words } from './kit';
import { QuoteBadge } from './quotes';
import { CHANNELS, CONTACT_FIELDS, CONTACT_STATUS, SOURCES } from './shared';

/** Runs one of the named actions of the sales section. */
export const sales = (action: string, input: object = {}) => post<Row>('/api/app/sales/run', { action, input });

export const LOST: readonly Option[] = [
    ['', ['Not said', 'غير محدد']], ['price', ['Price', 'السعر']], ['competitor', ['Went to a competitor', 'اختار منافسًا']], ['timing', ['Not the right time', 'الوقت غير مناسب']],
    ['no_answer', ['Stopped answering', 'توقف عن الرد']], ['no_need', ['No longer needs it', 'لم يعد يحتاجه']], ['other', ['Other', 'أخرى']],
];
const REASONS: Record<string, Words> = {
    reachable: ['Has a phone or an email', 'له هاتف أو بريد'], company: ['Belongs to a company', 'تابع لشركة'], wrote_first: ['Came to you first', 'هو من تواصل أولًا'], open_deal: ['Has an open deal', 'له صفقة مفتوحة'],
    bought: ['Bought before', 'اشترى من قبل'], quote_waiting: ['Has a quote to answer', 'لديه عرض ينتظر رده'], active: ['Active in the last two weeks', 'نشط في آخر أسبوعين'],
};

/** A short list of rows from another section. */
function Linked({ title, rows, href, children }: { title: string; rows: Row[]; href?: string; children: (row: Row) => ReactNode }) {
    const { tr } = useWords();
    if (!rows.length) return null;
    return (
        <section>
            <h3 className="mb-1.5 flex items-baseline justify-between gap-2 text-xs font-semibold text-carbon-500"><span>{title} · {rows.length}</span>{href && <Link href={href} className="font-medium underline underline-offset-2">{tr('Open', 'فتح')}</Link>}</h3>
            <ul className="divide-y divide-carbon-100 text-body-sm">{rows.slice(0, 8).map((r) => <li key={r.id} className="flex items-center justify-between gap-3 py-2">{children(r)}</li>)}</ul>
        </section>
    );
}
const Name = ({ children }: { children: ReactNode }) => <span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{children}</span>;

export function Customer({ id, onBack, timeline }: { id: string; onBack: () => void; timeline: ReactNode }) {
    const { tr, say, label, money, day, moment, num } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/sales/contacts/${id}`);
    useOnScreen('customer', id, data?.contact?.name);
    const dialogs = useDialogs();
    const admin = useIsAdmin();
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const { contact, score } = data;
    const line = 'flex justify-between gap-4';
    const none = !data.deals.length && !data.quotes.length && !data.orders.length && !data.tickets.length && !data.calls.length && !data.conversations.length && !data.money?.invoices.length;
    const paying = contact.lifecycle === 'customer';
    const turn = () => dialogs.confirm(
        paying ? tr('Back to prospect', 'إرجاع إلى عميل محتمل') : tr('Mark as a customer', 'تعيين كعميل'),
        paying ? tr('Their records stay, and so does the date they first became a customer.', 'تبقى سجلاته وتاريخ تحوله الأول إلى عميل كما هي.') : tr('This happens by itself with the first full payment. Do it by hand when the payment is not recorded here.', 'يحدث هذا تلقائيًا مع أول دفعة كاملة. افعله يدويًا إذا كانت الدفعة غير مسجلة هنا.'),
        tr('Confirm', 'تأكيد'), () => sales('set_customer_lifecycle', { customer_id: id, lifecycle: paying ? 'prospect' : 'customer' }), reload,
    );
    return (
        <>
            <Back onClick={onBack} />
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <div className="min-w-0 space-y-5">
                    <Panel title={<span dir="auto">{contact.name}</span>} sub={contact.company} action={<Button size="sm" variant="secondary" onClick={() => dialogs.form(tr('Edit', 'تعديل'), { fields: CONTACT_FIELDS, initial: contact, keepEmpty: true, save: (body) => patch(`/api/records/contacts/${id}`, body), onDone: reload })}>{tr('Edit', 'تعديل')}</Button>}>
                        <dl className="space-y-3 text-body-sm">
                            <div className={line}><dt className="text-carbon-500">{tr('Email', 'البريد')}</dt><dd className="min-w-0 text-end [overflow-wrap:anywhere]">{contact.email ? <a dir="ltr" className="underline underline-offset-2" href={`mailto:${contact.email}`}>{contact.email}</a> : '—'}</dd></div>
                            <div className={line}><dt className="text-carbon-500">{tr('Phone', 'الهاتف')}</dt><dd className="min-w-0 text-end [overflow-wrap:anywhere]">{contact.phone ? <a dir="ltr" className="underline underline-offset-2" href={`tel:${contact.phone}`}>{contact.phone}</a> : '—'}</dd></div>
                            <div className={line}><dt className="text-carbon-500">{tr('Source', 'المصدر')}</dt><dd>{label(SOURCES, contact.source)}</dd></div>
                            <div className={line}><dt className="text-carbon-500">{tr('Customer or lead', 'النوع')}</dt><dd>{label(CONTACT_STATUS, contact.status)}</dd></div>
                            {contact.became_customer_at && <div className={line}><dt className="text-carbon-500">{tr('Customer since', 'عميل منذ')}</dt><dd>{day(contact.became_customer_at)}</dd></div>}
                            {contact.lead_code && <div className={line}><dt className="text-carbon-500">{tr('Lead number', 'رقم العميل المحتمل')}</dt><dd dir="ltr" className="tabular-nums">{contact.lead_code}</dd></div>}
                            {contact.preferred_channel && <div className={line}><dt className="text-carbon-500">{tr('Prefers', 'يفضل التواصل عبر')}</dt><dd>{label(CHANNELS, contact.preferred_channel)}</dd></div>}
                            <div className={line}><dt className="text-carbon-500">{tr('Next follow-up', 'المتابعة القادمة')}</dt><dd>{day(contact.follow_up_on)}</dd></div>
                        </dl>
                        {contact.notes && <p dir="auto" className="mt-4 whitespace-pre-wrap border-t border-carbon-100 pt-4 text-body-sm text-carbon-700">{contact.notes}</p>}
                        {admin && (
                            <div className="mt-4 flex flex-wrap gap-2 border-t border-carbon-100 pt-4">
                                <Button size="sm" variant="secondary" onClick={turn}>{paying ? tr('Back to prospect', 'إرجاع إلى عميل محتمل') : tr('Mark as a customer', 'تعيين كعميل')}</Button>
                                <Button size="sm" variant="secondary" onClick={() => dialogs.open(tr('Merge another record into this one', 'دمج سجل آخر في هذا السجل'), <Merge keep={contact} onDone={() => { dialogs.close(); reload(); }} />)}><GitMerge size={14} />{tr('Merge', 'دمج')}</Button>
                            </div>
                        )}
                    </Panel>
                    {data.money && (data.money.paid > 0 || data.money.left > 0) && (
                        <div className="grid grid-cols-2 gap-4">
                            <KpiCard accent="neutral" label={tr('Paid so far', 'دفع حتى الآن')} value={<span className="text-2xl [overflow-wrap:anywhere]">{money(data.money.paid, data.currency)}</span>} />
                            <KpiCard accent="neutral" label={tr('Still owes', 'المستحق عليه')} value={<span className="text-2xl [overflow-wrap:anywhere]">{money(data.money.left, data.currency)}</span>} />
                        </div>
                    )}
                    <Panel title={tr('Interest', 'درجة الاهتمام')} action={<span className="text-body font-bold tabular-nums">{num(score.value)}<span className="font-normal text-carbon-500"> / 100</span></span>}>
                        <div className="h-2 rounded-full bg-carbon-100"><div className="h-2 rounded-full bg-blaze-500" style={{ width: `${score.value}%` }} /></div>
                        {score.reasons.length > 0
                            ? <ul className="mt-4 space-y-1.5 text-body-sm text-carbon-700">{score.reasons.map((r: Row) => <li key={r.key} className="flex justify-between gap-3"><span>{say(REASONS[r.key])}</span><span dir="ltr" className="tabular-nums text-carbon-500">+{r.points}</span></li>)}</ul>
                            : <p className="mt-4 text-body-sm text-carbon-500">{tr('Nothing is known about them yet.', 'لا نعرف عنه شيئًا بعد.')}</p>}
                    </Panel>
                    <Panel title={tr('In every section', 'في كل الأقسام')}>
                        {none ? <p className="text-body-sm text-carbon-500">{tr('Deals, quotes, orders, tickets, conversations, calls and invoices of this person appear here.', 'تظهر هنا صفقات هذا الشخص وعروضه وطلباته وتذاكره ومحادثاته ومكالماته وفواتيره.')}</p> : (
                            <div className="space-y-5">
                                <Linked title={tr('Deals', 'الصفقات')} rows={data.deals}>{(r) => <><Name>{r.title}</Name><span className="shrink-0 tabular-nums">{money(r.value, data.currency)}</span></>}</Linked>
                                <Linked title={tr('Quotes', 'عروض الأسعار')} rows={data.quotes}>{(r) => <><Name>#{r.number} {r.title}</Name><QuoteBadge row={r} /></>}</Linked>
                                <Linked title={tr('Invoices', 'الفواتير')} href="/finance#invoices" rows={data.money?.invoices ?? []}>{(r) => <><Name>#{r.number}</Name><span className="shrink-0 tabular-nums">{money(r.total, r.currency)} · {r.status === 'paid' ? tr('Paid', 'مدفوعة') : tr(`due ${day(r.due_on)}`, `تستحق ${day(r.due_on)}`)}</span></>}</Linked>
                                <Linked title={tr('Orders', 'الطلبات')} href="/products#orders" rows={data.orders}>{(r) => <><Link dir="ltr" href={`/products?order=${r.id}`} className="min-w-0 underline underline-offset-2">{r.order_number}</Link><span className="shrink-0 tabular-nums">{money(r.total, r.currency ?? data.currency)}</span></>}</Linked>
                                <Linked title={tr('Tickets', 'التذاكر')} href="/support" rows={data.tickets}>{(r) => <><Name>#{r.number} {r.subject}</Name><span className="shrink-0 text-xs text-carbon-500">{moment(r.created_at)}</span></>}</Linked>
                                <Linked title={tr('Conversations', 'المحادثات')} href="/inbox" rows={data.conversations}>{(r) => <><Name>{label(SOURCES, r.channel)}{r.last_message_preview ? ` · ${r.last_message_preview}` : ''}</Name><span className="shrink-0 text-xs text-carbon-500">{moment(r.last_message_at)}</span></>}</Linked>
                                <Linked title={tr('Calls', 'المكالمات')} href="/call-center" rows={data.calls}>{(r) => <><Name>{r.summary ?? '—'}</Name><span className="shrink-0 text-xs text-carbon-500">{moment(r.created_at)}</span></>}</Linked>
                            </div>
                        )}
                    </Panel>
                </div>
                {timeline}
            </div>
        </>
    );
}

/** Finds the other record of the same person, says what will happen, and only then does it. */
function Merge({ keep, onDone }: { keep: Row; onDone: () => void }) {
    const { tr, label } = useWords();
    const { busy, run } = useRun();
    const [words, setWords] = useState('');
    const [rows, setRows] = useState<Row[] | null>(null);
    const [picked, setPicked] = useState<Row | null>(null);
    const search = (q: string) => run('search', () => sales('list_customers', { q, per_page: 20 })).then((r) => { if (!r) return;
        const found: Row[] = r.items.filter((c: Row) => c.id !== keep.id);
        setRows(found);
        // An answer that arrives late does not undo a choice that is still in the list.
        setPicked((p) => found.find((c) => c.id === p?.id) ?? null);
    });
    // The first page is often enough: two names that are almost the same stand beside each other.
    useEffect(() => { void search(''); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const find = (e: FormEvent) => { e.preventDefault(); void search(words.trim()); };
    return (
        <div className="space-y-4">
            <p className="text-body-sm text-carbon-600">{tr(`Everything of the record you choose moves to “${keep.name}”, and the record you chose is removed.`, `ينتقل كل ما يخص السجل الذي تختاره إلى «${keep.name}»، ثم يُحذف السجل المختار.`)}</p>
            <form onSubmit={find} className="flex gap-2">
                <input type="search" value={words} onChange={(e) => setWords(e.target.value)} aria-label={tr('Find the other record', 'ابحث عن السجل الآخر')} placeholder={tr('Name, email or phone', 'الاسم أو البريد أو الهاتف')} dir="auto" className={cn(inputClass, 'h-10')} />
                <Button type="submit" variant="secondary" loading={busy === 'search'}>{tr('Search', 'بحث')}</Button>
            </form>
            {!rows ? <Loading /> : !rows.length ? <p className="py-4 text-center text-body-sm text-carbon-500">{tr('Nobody else to merge.', 'لا يوجد سجل آخر للدمج.')}</p> : (
                <ul className="max-h-64 divide-y divide-carbon-100 overflow-y-auto rounded-xl border border-carbon-200">
                    {rows.map((c) => (
                        <li key={c.id}>
                            <button type="button" aria-pressed={picked?.id === c.id} onClick={() => setPicked(c)} className={cn('flex w-full items-center justify-between gap-3 px-3 py-2.5 text-start text-body-sm', picked?.id === c.id ? 'bg-carbon-100' : 'hover:bg-carbon-50')}>
                                <span className="min-w-0"><Name><b>{c.name}</b></Name><span className="block text-xs text-carbon-500 [overflow-wrap:anywhere]">{c.email ?? c.phone ?? '—'}</span></span>
                                <Badge tone={c.lifecycle === 'customer' ? 'good' : 'neutral'}>{label(CONTACT_STATUS, c.lifecycle === 'customer' ? 'customer' : 'lead')}</Badge>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {picked && <p role="status" className="rounded-lg bg-carbon-100 px-3 py-2 text-body-sm text-carbon-800">{tr(`“${picked.name}” will be removed and its records move to “${keep.name}”. This cannot be undone.`, `سيُحذف «${picked.name}» وتنتقل سجلاته إلى «${keep.name}». لا يمكن التراجع عن ذلك.`)}</p>}
            <div className="flex justify-end"><Button disabled={!picked} loading={busy === 'merge'} onClick={() => void run('merge', () => sales('merge_customers', { customer_id: keep.id, merge_id: picked!.id }), tr('Merged. Everything they had is kept.', 'تم الدمج، وكل ما يخصهم محفوظ.')).then((r) => r && onDone())}>{tr('Merge records', 'دمج السجلين')}</Button></div>
        </div>
    );
}

export function FollowUps({ currency, openContact, openDeal }: { currency: string; openContact: (id: string) => void; openDeal: (id: string) => void }) {
    const { tr, day, money, moment } = useWords();
    const { data, error, reload } = useApi<Row>('/api/sales/follow-ups');
    const { busy, run } = useRun();
    if (!data) return <Loading error={error} reload={reload} />;
    if (![data.contacts, data.late, data.quiet, data.quotes].some((x) => x.length)) return <Empty icon={<CalendarClock size={20} />} text={tr('Nobody is waiting. Give a contact a follow-up date, and they appear here on that day, with deals that went quiet.', 'لا أحد ينتظر. حدد لعميل موعد متابعة ليظهر هنا في يومه، مع الصفقات التي توقفت حركتها.')} />;
    const link = 'min-w-0 rounded text-start font-medium underline-offset-4 [overflow-wrap:anywhere] hover:underline';
    const deals = (rows: Row[], note: (d: Row) => string) => (
        <ul className="divide-y divide-carbon-100 text-body-sm">{rows.map((d) => <li key={d.id} className="flex items-start justify-between gap-3 py-2.5"><div className="min-w-0"><button type="button" dir="auto" className={link} onClick={() => openDeal(d.id)}>{d.title}</button><p className="text-xs text-carbon-500">{note(d)}</p></div><span className="shrink-0 font-medium tabular-nums">{money(d.value, currency)}</span></li>)}</ul>
    );
    const later = (id: string, days: number) => void run(id + days, () => patch(`/api/records/contacts/${id}`, { follow_up_on: days ? new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10) : null })).then(reload);
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            {data.contacts.length > 0 && (
                <Panel title={tr('Contact today', 'تواصل معهم اليوم')}>
                    <ul className="divide-y divide-carbon-100 text-body-sm">
                        {data.contacts.map((c: Row) => (
                            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                                <div className="min-w-0"><button type="button" dir="auto" className={link} onClick={() => openContact(c.id)}>{c.name}</button><p className="text-xs text-carbon-500">{day(c.follow_up_on)}{c.phone && <> · <a dir="ltr" className="underline" href={`tel:${c.phone}`}>{c.phone}</a></>}</p></div>
                                <span className="flex gap-1"><Button size="sm" variant="secondary" loading={busy === `${c.id}7`} onClick={() => later(c.id, 7)}>{tr('In a week', 'بعد أسبوع')}</Button><Button size="sm" loading={busy === `${c.id}0`} onClick={() => later(c.id, 0)}>{tr('Done', 'تم')}</Button></span>
                            </li>
                        ))}
                    </ul>
                </Panel>
            )}
            {data.quotes.length > 0 && (
                <Panel title={tr('Quotes without an answer', 'عروض لم يُرد عليها')}>
                    <ul className="divide-y divide-carbon-100 text-body-sm">{data.quotes.map((q: Row) => <li key={q.id} className="flex items-start justify-between gap-3 py-2.5"><div className="min-w-0"><Name>#{q.number} {q.customer_name}</Name><p className="text-xs text-carbon-500">{tr('Valid until', 'صالح حتى')} {day(q.valid_until)} · {q.viewed_at ? tr('opened', 'فُتح') : tr('not opened', 'لم يُفتح')}</p></div><span className="shrink-0 font-medium tabular-nums">{money(q.total, q.currency)}</span></li>)}</ul>
                </Panel>
            )}
            {data.late.length > 0 && <Panel title={tr('Past their closing date', 'تجاوزت موعد الإغلاق')}>{deals(data.late, (d) => tr(`Expected ${day(d.expected_close)}`, `كان متوقعًا ${day(d.expected_close)}`))}</Panel>}
            {data.quiet.length > 0 && <Panel title={tr('Quiet for two weeks', 'بلا حركة منذ أسبوعين')}>{deals(data.quiet, (d) => tr(`Last touched ${moment(d.last)}`, `آخر حركة ${moment(d.last)}`))}</Panel>}
        </div>
    );
}

export function Performance({ currency }: { currency: string }) {
    const { tr, label, money, num } = useWords();
    const { data, error, reload } = useApi<Row>('/api/sales/performance');
    if (!data) return <Loading error={error} reload={reload} />;
    const rate = (r: Row) => (r.won + r.lost ? `${Math.round((r.won / (r.won + r.lost)) * 100)}%` : '—');
    const table = (rows: Row[], first: string, name: (r: Row) => string, people?: boolean) => (
        <table className="w-full text-body-sm tabular-nums">
            <thead><tr className="text-xs text-carbon-500"><th scope="col" className="pb-2 text-start font-medium">{first}</th>{people && <th scope="col" className="px-2 pb-2 text-end font-medium">{tr('Contacts', 'العملاء')}</th>}<th scope="col" className="px-2 pb-2 text-end font-medium">{tr('Open', 'مفتوحة')}</th><th scope="col" className="px-2 pb-2 text-end font-medium">{tr('Win rate', 'نسبة الفوز')}</th><th scope="col" className="pb-2 text-end font-medium">{tr('Won', 'المكسوب')}</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.name} className="border-t border-carbon-100"><th scope="row" className="max-w-40 py-2 text-start font-normal"><Name>{name(r)}</Name></th>{people && <td className="px-2 py-2 text-end">{num(r.contacts)}</td>}<td className="px-2 py-2 text-end">{num(r.open)}</td><td className="px-2 py-2 text-end">{rate(r)}</td><td className="py-2 text-end font-medium">{money(r.value, currency)}</td></tr>)}</tbody>
        </table>
    );
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <Panel title={tr('Where customers come from', 'من أين يأتي العملاء')} bodyClassName="relative overflow-x-auto p-5">{data.sources.length ? table(data.sources, tr('Channel', 'القناة'), (r) => label(SOURCES, r.name), true) : <p className="text-body-sm text-carbon-500">{tr('No contacts yet.', 'لا يوجد عملاء بعد.')}</p>}</Panel>
            <Panel title={tr('Who sells', 'أداء المسؤولين')} sub={data.days_to_win === null ? undefined : tr(`A deal takes ${data.days_to_win} days to win on average.`, `متوسط كسب الصفقة ${data.days_to_win} يومًا.`)} bodyClassName="relative overflow-x-auto p-5">{data.owners.length ? table(data.owners, tr('Person', 'الشخص'), (r) => r.name) : <p className="text-body-sm text-carbon-500">{tr('Give deals an owner to compare people here.', 'حدد مسؤولًا لكل صفقة لتقارن الأداء هنا.')}</p>}</Panel>
            <Panel title={tr('Why deals are lost', 'لماذا تُخسر الصفقات')} className="lg:col-span-2"><Bars rows={data.lost.map((l: Row) => ({ name: label(LOST, l.name === 'unsaid' ? '' : l.name), value: l.count, text: num(l.count) }))} empty={tr('No lost deals. Write the reason on a lost deal and it is counted here.', 'لا توجد صفقات خاسرة. اكتب السبب في الصفقة الخاسرة ليُحسب هنا.')} /></Panel>
        </div>
    );
}

export function ImportContacts({ onDone }: { onDone: () => void }) {
    const { tr } = useWords();
    const { busy, run, notice } = useRun();
    const load = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const r = await run('csv', async () => post<Row>('/api/sales/import', { csv: await readCsv(file) }));
        if (r) notice(tr(`${r.imported} contacts added, ${r.repeated} already here, ${r.skipped} skipped.`, `أُضيف ${r.imported} عميل، و${r.repeated} موجود من قبل، وتم تخطي ${r.skipped}.`));
        onDone();
    };
    return (
        <label title={tr('Columns: name, company, email, phone, notes', 'الأعمدة: الاسم، الشركة، البريد، الهاتف، ملاحظات')} className={cn('inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-carbon-200 bg-card px-4 text-sm font-semibold hover:bg-carbon-50 focus-within:ring-2 focus-within:ring-ring/30', busy && 'pointer-events-none opacity-50')}>
            <Upload size={16} />{tr('Import CSV', 'استيراد CSV')}
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void load(e)} />
        </label>
    );
}

export function DuplicatesButton({ onDone }: { onDone: () => void }) {
    const { tr } = useWords();
    const dialogs = useDialogs();
    if (!useIsAdmin()) return null;
    return <Button variant="secondary" onClick={() => dialogs.open(tr('People who are here twice', 'عملاء مكررون'), <Duplicates onDone={onDone} />)}><GitMerge size={16} />{tr('Duplicates', 'المكررون')}</Button>;
}

function Duplicates({ onDone }: { onDone: () => void }) {
    const { tr, label, day } = useWords();
    const { data, error, reload } = useApi<Row>('/api/sales/duplicates');
    const { busy, run } = useRun();
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.groups.length) return <p className="text-body-sm text-carbon-600">{tr('Nobody shares an email or a phone number.', 'لا يوجد عملاء لهم نفس البريد أو الهاتف.')}</p>;
    const merge = (group: Row[], keep: Row) =>
        void run(keep.id, async () => {
            for (const r of group) if (r.id !== keep.id) await post(`/api/sales/contacts/${keep.id}/merge`, { from: r.id });
        }, tr('Merged. Everything they had is kept.', 'تم الدمج، وكل ما يخصهم محفوظ.')).then(() => { reload(); onDone(); });
    return (
        <div className="space-y-4">
            <p className="text-body-sm text-carbon-600">{tr('Choose the one to keep. Deals, orders, invoices and notes of the others move to it.', 'اختر من تبقيه. تنتقل إليه صفقات الآخرين وطلباتهم وفواتيرهم وملاحظاتهم.')}</p>
            {data.groups.map((g: Row[]) => (
                <ul key={g[0].id} className="divide-y divide-carbon-100 rounded-xl border border-carbon-200 px-3">
                    {g.map((r) => <li key={r.id} className="flex items-center justify-between gap-3 py-2.5 text-body-sm"><div className="min-w-0"><Name><b>{r.name}</b></Name><p className="text-xs text-carbon-500 [overflow-wrap:anywhere]">{[r.phone, r.email, label(SOURCES, r.source), day(r.created_at)].filter(Boolean).join(' · ')}</p></div><Button size="sm" variant="secondary" loading={busy === r.id} disabled={Boolean(busy)} aria-label={`${tr('Keep', 'إبقاء')} ${r.name}`} onClick={() => void askFirst({ title: tr(`Keep ${r.name}?`, `إبقاء ${r.name}؟`), text: tr(`${g.length - 1} other records are joined into this one. They cannot be taken apart again.`, `تُضم السجلات الأخرى (${g.length - 1}) إلى هذا السجل، ولا يمكن فصلها بعد ذلك.`), action: tr('Merge them', 'دمجها') }).then((yes) => (yes ? merge(g, r) : undefined))}>{tr('Keep', 'إبقاء')}</Button></li>)}
                </ul>
            ))}
            {data.groups.length >= 50 && <Badge>{tr('The first 50', 'أول 50')}</Badge>}
        </div>
    );
}
