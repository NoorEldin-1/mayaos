'use client';

import { CalendarClock, Handshake, Inbox, Lightbulb, Percent, Plus, Trophy, UserCheck, Users, Wallet } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Back, Badge, Bars, Empty, Field, Form, inputClass, Loading, Option, isoToday, patch, post, Records, Row, Section, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';
import { Customer, DuplicatesButton, FollowUps, ImportContacts, LOST, Performance, sales } from './customer';
import { QUOTE_FIELDS, QuoteBadge, Quotes } from './quotes';
import { CONTACT_FIELDS, CONTACT_STATUS, SOURCES, useSettings } from './shared';

const STAGES: readonly Option[] = [
    ['new', ['New', 'جديدة']], ['qualified', ['Qualified', 'مؤهلة']], ['proposal', ['Proposal', 'عرض سعر']], ['negotiation', ['Negotiation', 'تفاوض']], ['won', ['Won', 'مكسوبة']], ['lost', ['Lost', 'خاسرة']],
];
const KINDS: readonly Option[] = [['note', ['Note', 'ملاحظة']], ['call', ['Call', 'مكالمة']], ['meeting', ['Meeting', 'اجتماع']], ['email', ['Email', 'بريد']]];
const SYSTEM: readonly Option[] = [['converted', ['Became a customer', 'أصبح عميلًا']]];
const DEAL: Field[] = [
    { name: 'title', label: ['Deal', 'الصفقة'], required: true },
    { name: 'contact_id', label: ['Contact', 'العميل'], type: 'ref', from: 'contacts', half: true },
    { name: 'owner_id', label: ['Owner', 'المسؤول'], type: 'member', half: true },
    { name: 'value', label: ['Value', 'القيمة'], type: 'number', half: true },
    { name: 'expected_close', label: ['Expected close', 'الإغلاق المتوقع'], type: 'date', half: true },
    { name: 'stage', label: ['Stage', 'المرحلة'], type: 'select', options: STAGES, half: true },
    { name: 'lost_reason', label: ['If lost, why?', 'إن خسرتها، لماذا؟'], type: 'select', options: LOST, half: true, when: (v) => v.stage === 'lost' },
    { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea' },
];

/** Lines the system writes by itself. */
const said = (text: string, ar: boolean): string => {
    const quote = /^Accepted quote #(\d+)$/.exec(text);
    if (!ar) return text;
    return quote ? `قبِل عرض السعر #${quote[1]}` : text === 'Became a customer on first settled payment' ? 'أصبح عميلًا مع أول دفعة كاملة' : text;
};

/** What was said and done with a contact or in a deal. */
function Timeline({ by, id }: { by: 'contact_id' | 'deal_id'; id: string }) {
    const { tr, label, moment, lang } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/records/activities?all=1&${by}=${id}`);
    const [turn, setTurn] = useState(0);
    return (
        <Panel title={tr('Activity', 'المتابعات')}>
            <Form
                key={turn}
                fields={[{ name: 'kind', label: ['Type', 'النوع'], type: 'select', options: KINDS }, { name: 'content', label: ['What happened?', 'ماذا حدث؟'], type: 'textarea', rows: 2, required: true }]}
                submit={tr('Add', 'إضافة')}
                save={(body) => post('/api/records/activities', { ...body, [by]: id })}
                onDone={() => { setTurn(turn + 1); reload(); }}
            />
            <div className="mt-6">
                {!data ? <Loading error={error} reload={reload} /> : !data.data.length ? <p className="text-body-sm text-carbon-500">{tr('Nothing written yet.', 'لا توجد متابعات بعد.')}</p> : (
                    <ol className="space-y-4">
                        {data.data.map((a: Row) => (
                            <li key={a.id} className="border-s-2 border-carbon-200 ps-3">
                                <div className="text-xs text-carbon-500">{label([...KINDS, ...SYSTEM], a.kind)} · {moment(a.created_at)}</div>
                                <p dir="auto" className="mt-0.5 whitespace-pre-wrap text-body-sm text-carbon-800 [overflow-wrap:anywhere]">{a.kind === 'converted' ? said(a.content, lang === 'ar') : a.content}</p>
                            </li>
                        ))}
                    </ol>
                )}
            </div>
        </Panel>
    );
}

/** Offers sent for a deal. Accepting one wins it. */
function DealQuotes({ deal }: { deal: Row }) {
    const { tr, money } = useWords();
    const dialogs = useDialogs();
    const { settings } = useSettings();
    const { notice } = useRun();
    const { data, reload } = useApi<Row>(`/api/records/quotes?all=1&deal_id=${deal.id}`);
    const add = () =>
        dialogs.form(tr('New quote', 'عرض سعر جديد'), {
            fields: QUOTE_FIELDS.filter((f) => f.name !== 'deal_id'),
            initial: { title: deal.title, contact_id: deal.contact_id, items: [{ description: deal.title, quantity: 1, unit_price: deal.value }], tax_rate: settings?.tax_rate, valid_until: isoToday(14) },
            save: (body) => post('/api/records/quotes', { ...body, deal_id: deal.id }),
            onDone: () => { reload(); notice(tr('Saved as a draft. Send it from the Quotes tab.', 'حُفظ كمسودة. أرسله من تبويب عروض الأسعار.')); },
        });
    return (
        <Panel title={tr('Quotes', 'عروض الأسعار')} action={<Button size="sm" variant="secondary" onClick={add}>{tr('New quote', 'عرض سعر جديد')}</Button>}>
            {!data?.data.length ? <p className="text-body-sm text-carbon-500">{tr('No quotes for this deal yet.', 'لا توجد عروض لهذه الصفقة بعد.')}</p> : (
                <ul className="divide-y divide-carbon-100 text-body-sm">{data.data.map((q: Row) => <li key={q.id} className="flex items-center justify-between gap-3 py-2"><span className="tabular-nums">#{q.number} · {money(q.total, q.currency)}</span><QuoteBadge row={q} /></li>)}</ul>
            )}
        </Panel>
    );
}

function Deal({ id, contacts, currency, onBack, onChanged }: { id: string; contacts: Row[]; currency: string; onBack: () => void; onChanged: () => void }) {
    const { tr, money, day, label, lang } = useWords();
    const { data: deal, error, reload } = useApi<Row>(`/api/records/deals/${id}`);
    const { busy, run, notice } = useRun();
    const dialogs = useDialogs();
    const [advice, setAdvice] = useState<Row | null>(null);
    if (!deal) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const contact = contacts.find((c) => c.id === deal.contact_id);
    const changed = () => { reload(); onChanged(); };
    return (
        <>
            <Back onClick={onBack} />
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <div className="space-y-5">
                    <Panel title={<span dir="auto">{deal.title}</span>} action={<Button size="sm" variant="secondary" onClick={() => dialogs.form(tr('Edit deal', 'تعديل الصفقة'), { fields: DEAL, initial: deal, keepEmpty: true, save: (body) => patch(`/api/records/deals/${id}`, body), onDone: changed })}>{tr('Edit', 'تعديل')}</Button>}>
                        <dl className="grid grid-cols-2 gap-4 text-body-sm">
                            <div><dt className="text-carbon-500">{tr('Value', 'القيمة')}</dt><dd className="mt-0.5 font-semibold tabular-nums">{money(deal.value, currency)}</dd></div>
                            <div><dt className="text-carbon-500">{tr('Stage', 'المرحلة')}</dt><dd className="mt-0.5"><Badge tone={deal.stage === 'won' ? 'good' : deal.stage === 'lost' ? 'bad' : 'neutral'}>{label(STAGES, deal.stage)}</Badge></dd></div>
                            <div><dt className="text-carbon-500">{tr('Contact', 'العميل')}</dt><dd dir="auto" className="mt-0.5">{contact?.name ?? '—'}</dd></div>
                            <div><dt className="text-carbon-500">{tr('Expected close', 'الإغلاق المتوقع')}</dt><dd className="mt-0.5">{day(deal.expected_close)}</dd></div>
                            {deal.stage === 'lost' && <div><dt className="text-carbon-500">{tr('Why it was lost', 'سبب الخسارة')}</dt><dd className="mt-0.5">{label(LOST, deal.lost_reason ?? '')}</dd></div>}
                        </dl>
                        {deal.notes && <p dir="auto" className="mt-4 whitespace-pre-wrap border-t border-carbon-100 pt-4 text-body-sm text-carbon-700">{deal.notes}</p>}
                    </Panel>
                    <Panel title={tr('Next step', 'الخطوة التالية')} sub={tr('Reads the deal, its activity and recent messages.', 'يقرأ الصفقة ومتابعاتها وآخر الرسائل.')}>
                        {advice && (
                            <div dir="auto" className="mb-4 space-y-3 text-body-sm text-carbon-800">
                                <p className="font-semibold">{advice.next_step}</p>
                                <p className="text-carbon-600">{advice.why}</p>
                                {advice.message && <blockquote className="whitespace-pre-wrap rounded-lg bg-carbon-50 p-3">{advice.message}</blockquote>}
                            </div>
                        )}
                        <Button variant="secondary" loading={busy === 'advice'} onClick={() => void run('advice', () => post(`/api/sales/deals/${id}/advice`, { language: lang })).then((r) => r && setAdvice(r))}><Lightbulb size={16} />{tr('Suggest the next step', 'اقترح الخطوة التالية')}</Button>
                    </Panel>
                    <DealQuotes deal={deal} />
                </div>
                <Timeline by="deal_id" id={id} />
            </div>
        </>
    );
}

function Pipeline({ currency, onChanged, open, setOpen }: { currency: string; onChanged: () => void; open: string | null; setOpen: (id: string | null) => void }) {
    const { tr, say, money, day } = useWords();
    const dialogs = useDialogs();
    const { run, notice } = useRun();
    const deals = useApi<Row>('/api/records/deals?all=1');
    const contacts = useApi<Row>('/api/records/contacts?all=1');
    const rows: Row[] = deals.data?.data ?? [];
    const changed = () => { deals.reload(); onChanged(); };
    const add = () => dialogs.form(tr('Add a deal', 'إضافة صفقة'), { fields: DEAL, save: (body) => post('/api/records/deals', body), onDone: changed });
    const move = (deal: Row, stage: string) => void run(deal.id, () => patch(`/api/records/deals/${deal.id}`, { stage })).then(changed);
    if (open) return <Deal id={open} contacts={contacts.data?.data ?? []} currency={currency} onBack={() => setOpen(null)} onChanged={changed} />;
    if (!deals.data) return <Loading error={deals.error} reload={deals.reload} />;
    const button = <Button onClick={add}><Plus size={16} />{tr('Add a deal', 'إضافة صفقة')}</Button>;
    if (!rows.length) return <Empty icon={<Handshake size={20} />} text={tr('No deals yet. Add the first one and move it along until it is won.', 'لا توجد صفقات بعد. أضف أول صفقة وحرّكها بين المراحل حتى تكسبها.')} action={button} />;
    return (
        <div className="space-y-4">
            <div className="flex justify-end">{button}</div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {STAGES.map(([stage, name]) => {
                    const inside = rows.filter((d) => d.stage === stage);
                    // Closed deals pile up; the latest are enough here.
                    const shown = ['won', 'lost'].includes(stage) ? inside.slice(0, 5) : inside;
                    return (
                        <section
                            key={stage} aria-label={say(name)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => { const deal = rows.find((d) => d.id === e.dataTransfer.getData('text')); if (deal && deal.stage !== stage) move(deal, stage); }}
                            className="rounded-2xl border border-carbon-200 bg-carbon-100/60 p-3"
                        >
                            <h2 className="mb-3 flex items-baseline justify-between gap-2 px-1 text-sm font-semibold text-carbon-900">
                                <span>{say(name)} <span className="font-normal tabular-nums text-carbon-500">{inside.length}</span></span>
                                <span className="text-xs font-medium tabular-nums text-carbon-500">{money(inside.reduce((s, d) => s + d.value, 0), currency)}</span>
                            </h2>
                            <ul className="space-y-2">
                                {shown.map((d) => (
                                    <li key={d.id} draggable onDragStart={(e) => e.dataTransfer.setData('text', d.id)} className="rounded-xl border border-carbon-200 bg-card p-3">
                                        <button type="button" dir="auto" onClick={() => setOpen(d.id)} className="block w-full rounded text-start text-body-sm font-medium text-carbon-900 underline-offset-4 [overflow-wrap:anywhere] hover:underline">{d.title}</button>
                                        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-carbon-500">
                                            <span dir="auto" className="min-w-0 truncate">{contacts.data?.data.find((c: Row) => c.id === d.contact_id)?.name ?? '—'}</span>
                                            <span className="shrink-0 font-medium tabular-nums text-carbon-800">{money(d.value, currency)}</span>
                                        </div>
                                        <div className="mt-2 flex items-center justify-between gap-2">
                                            <span className="text-xs tabular-nums text-carbon-500">{d.expected_close ? day(d.expected_close) : ''}</span>
                                            <select value={d.stage} aria-label={`${tr('Stage of', 'مرحلة')} ${d.title}`} onChange={(e) => move(d, e.target.value)} className={cn(inputClass, 'h-8 w-auto px-2 text-xs')}>
                                                {STAGES.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}
                                            </select>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                            {inside.length > shown.length && <p className="mt-2 px-1 text-xs text-carbon-500">{tr(`and ${inside.length - shown.length} older`, `و${inside.length - shown.length} أقدم`)}</p>}
                        </section>
                    );
                })}
            </div>
        </div>
    );
}

function Contacts({ currency, onChanged, open, setOpen }: { currency: string; onChanged: () => void; open: string | null; setOpen: (id: string | null) => void }) {
    const { tr, label, num, money } = useWords();
    const { busy, run, notice } = useRun();
    const admin = useIsAdmin();
    const [counts, setCounts] = useState<Row | null>(null);
    const count = useCallback(() => void sales('list_customers', { per_page: 1 }).then((r) => setCounts(r.kpis), () => undefined), []);
    useEffect(count, [count, open]);
    if (open) return <Customer id={open} onBack={() => setOpen(null)} timeline={<Timeline by="contact_id" id={open} />} />;
    return (
        <>
        {counts && counts.total > 0 && (
            <div className="mb-5 grid grid-cols-2 gap-4 sm:grid-cols-3">
                <KpiCard accent="neutral" icon={UserCheck} label={tr('Customers', 'عملاء')} value={num(counts.customers)} hint={tr('Paid at least once', 'دفعوا مرة على الأقل')} />
                <KpiCard accent="neutral" icon={Users} label={tr('Prospects', 'عملاء محتملون')} value={num(counts.prospects)} hint={tr('Have not bought yet', 'لم يشتروا بعد')} />
                {admin && <KpiCard accent="neutral" icon={Wallet} className="col-span-2 sm:col-span-1" label={tr('Paid by all of them', 'إجمالي ما دفعوه')} value={money(counts.lifetime_value ?? 0, currency)} />}
            </div>
        )}
        <Records
            resource="contacts" fields={CONTACT_FIELDS} add={['Add a contact', 'إضافة عميل']} onOpen={(r) => setOpen(r.id)} onChanged={() => { count(); onChanged(); }}
            empty={['No contacts yet. Add one, or bring in everyone who wrote to you in the inbox.', 'لا يوجد عملاء بعد. أضف عميلًا، أو استورد كل من راسلك في صندوق الوارد.']}
            filters={[{ name: 'status', label: ['Status', 'الحالة'], options: CONTACT_STATUS }, { name: 'source', label: ['Source', 'المصدر'], options: SOURCES }]}
            columns={[
                { key: 'name', label: ['Name', 'الاسم'] },
                { key: 'company', label: ['Company', 'الشركة'] },
                { key: 'phone', label: ['Phone', 'الهاتف'], render: (r) => (r.phone ? <span dir="ltr">{r.phone}</span> : '—') },
                { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={r.status === 'customer' ? 'good' : r.status === 'lead' ? 'info' : 'neutral'}>{label(CONTACT_STATUS, r.status)}</Badge> },
                { key: 'source', label: ['Source', 'المصدر'], render: (r) => label(SOURCES, r.source) },
                ...(admin ? [{ key: 'total_spend', label: ['Paid', 'دفع'] as const, end: true, render: (r: Row) => (r.total_spend > 0 ? money(r.total_spend, currency) : '—') }] : []),
            ]}
            toolbar={(reload) => (
                <>
                <Button variant="secondary" loading={busy === 'import'} onClick={() => void run('import', async () => post<{ imported: number }>('/api/sales/import-inbox')).then((r) => { if (r) { notice(tr(`${r.imported} contacts added from the inbox.`, `أُضيف ${r.imported} من صندوق الوارد.`)); reload(); count(); } })}>
                    <Inbox size={16} />{tr('From the inbox', 'من صندوق الوارد')}
                </Button>
                <ImportContacts onDone={() => { reload(); count(); }} />
                <DuplicatesButton onDone={() => { reload(); count(); }} />
                </>
            )}
        />
        </>
    );
}

export default function Sales() {
    const { tr, money, month } = useWords();
    const { currency } = useSettings();
    const { data: summary, reload } = useApi<Row>('/api/sales/summary');
    const [contact, setContact] = useState<string | null>(null);
    const [deal, setDeal] = useState<string | null>(null);
    return (
        <Section module="sales" tabs={[{ key: 'pipeline', label: ['Pipeline', 'الصفقات'] }, { key: 'contacts', label: ['Contacts', 'العملاء'] }, { key: 'follow-up', label: ['Follow-up', 'المتابعة'] }, { key: 'quotes', label: ['Quotes', 'عروض الأسعار'] }, { key: 'forecast', label: ['Forecast', 'التوقعات'] }, { key: 'performance', label: ['Performance', 'الأداء'] }]}>
            {(tab, go) => (
                <>
                    {tab === 'pipeline' && <Pipeline currency={currency} onChanged={reload} open={deal} setOpen={setDeal} />}
                    {tab === 'contacts' && <Contacts currency={currency} onChanged={reload} open={contact} setOpen={setContact} />}
                    {tab === 'follow-up' && <FollowUps currency={currency} openContact={(id) => { setContact(id); go('contacts'); }} openDeal={(id) => { setDeal(id); go('pipeline'); }} />}
                    {tab === 'quotes' && <Quotes onChanged={reload} />}
                    {tab === 'performance' && <Performance currency={currency} />}
                    {tab === 'forecast' && (!summary ? <Loading /> : (
                        <div className="space-y-5">
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                                <KpiCard accent="neutral" icon={Handshake} label={tr('Open deals', 'صفقات مفتوحة')} value={money(summary.open.value, currency)} hint={tr(`${summary.open.count} deals`, `${summary.open.count} صفقة`)} />
                                <KpiCard accent="neutral" icon={Trophy} label={tr('Won this month', 'مكسوبة هذا الشهر')} value={money(summary.won_this_month, currency)} />
                                <KpiCard accent="neutral" icon={Percent} label={tr('Win rate', 'نسبة الفوز')} value={summary.win_rate === null ? '—' : `${summary.win_rate}%`} hint={tr('Of closed deals', 'من الصفقات المغلقة')} />
                            </div>
                            <Panel title={tr('Expected income by month', 'الدخل المتوقع شهريًا')} sub={tr('Deal value × chance at its stage: new 10%, qualified 30%, proposal 50%, negotiation 70%.', 'قيمة الصفقة × احتمال مرحلتها: جديدة 10%، مؤهلة 30%، عرض سعر 50%، تفاوض 70%.')} action={<CalendarClock size={18} className="shrink-0 text-carbon-400" />}>
                                <Bars rows={summary.forecast.map((f: Row) => ({ name: f.month === 'none' ? tr('No date', 'بلا تاريخ') : month(f.month), value: f.value, text: money(f.value, currency) }))} empty={tr('Open deals with a value appear here.', 'تظهر هنا الصفقات المفتوحة التي لها قيمة.')} />
                            </Panel>
                        </div>
                    ))}
                </>
            )}
        </Section>
    );
}
