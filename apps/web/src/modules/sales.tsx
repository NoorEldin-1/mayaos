'use client';

import { Select } from '@components/Controls';
import { CalendarClock, FileText, Gauge, Handshake, Inbox, Lightbulb, Percent, Plus, Sparkles, Target as Aim, Trophy, UserCheck, Users, Wallet } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import { useOnScreen } from '@stores/useOnScreen';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Details, Rail, Stage, Track, usePicked, useSize } from '@components/Scene';
import { useItems } from '@/scenes/rows';
import { cn } from '@/lib/utils';
import { Back, Badge, Bars, Empty, Field, Form, inputClass, Loading, Option, isoToday, patch, post, Records, Row, Section, Tone, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';
import { Customer, DuplicatesButton, FollowUps, ImportContacts, LOST, Performance, sales } from './customer';
import { QUOTE_FIELDS, QuoteBadge, Quotes } from './quotes';
import { Intelligence } from './intelligence';
import { aiNote, Leads, useLine } from './leads';
import { fromDeal, Lines, PickTarget, Target, useSend, Workspace } from './proposal';
import { chanceOf, CONTACT_FIELDS, CONTACT_STATUS, isClosed, SOURCES, STAGES, useSettings } from './shared';

const KINDS: readonly Option[] = [['note', ['Note', 'ملاحظة']], ['call', ['Call', 'مكالمة']], ['meeting', ['Meeting', 'اجتماع']], ['email', ['Email', 'بريد']]];
const DEAL: Field[] = [
    { name: 'title', label: ['Deal', 'الصفقة'], required: true },
    { name: 'contact_id', label: ['Contact', 'العميل'], type: 'ref', from: 'contacts', half: true },
    { name: 'owner_id', label: ['Owner', 'المسؤول'], type: 'member', half: true },
    { name: 'value', label: ['Value', 'القيمة'], type: 'number', half: true },
    { name: 'expected_close', label: ['Expected close', 'الإغلاق المتوقع'], type: 'date', half: true },
    { name: 'stage', label: ['Stage', 'المرحلة'], type: 'select', options: STAGES, half: true },
    { name: 'lost_reason', label: ['If lost, why?', 'إن خسرتها، لماذا؟'], type: 'select', options: LOST, half: true, when: (v) => v.stage === 'lost' },
    { name: 'needs', label: ['What they need', 'ما يحتاجه العميل'], type: 'textarea', rows: 2 },
    { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea' },
];

/** What was said and done with a contact or in a deal. */
function Timeline({ by, id }: { by: 'contact_id' | 'deal_id'; id: string }) {
    const { tr, moment } = useWords();
    const line = useLine();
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
                        {/* The note itself is here, so the line that says a note was added would only repeat it. */}
                        {data.data.filter((a: Row) => a.kind !== 'note_added').map((a: Row) => {
                            const { title, text } = line(a.kind, a.content);
                            return (
                                <li key={a.id} className="border-s-2 border-carbon-200 ps-3">
                                    <div className="text-xs text-carbon-500">{title} · {moment(a.created_at)}</div>
                                    {text && <p dir="auto" className="mt-0.5 whitespace-pre-wrap text-body-sm text-carbon-800 [overflow-wrap:anywhere]">{text}</p>}
                                </li>
                            );
                        })}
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

const PAYMENT: Record<string, [readonly [string, string], Tone]> = { open: [['Not invoiced', 'بلا فاتورة'], 'neutral'], pending: [['Waiting for an invoice', 'في انتظار الفاتورة'], 'warn'], invoiced: [['Invoiced', 'صدرت الفاتورة'], 'info'], paid: [['Paid', 'مدفوعة'], 'good'] };

/** The chance of winning, how it moved, and what the AI would do next. */
function Score({ detail, onDone }: { detail: Row; onDone: () => void }) {
    const { tr, moment, lang } = useWords();
    const { busy, run, notice } = useRun();
    const { score } = detail;
    const points: number[] = score.history;
    const at = (v: number, i: number) => `${((i / (points.length - 1)) * 240 + 5).toFixed(1)},${(55 - v * 0.5).toFixed(1)}`;
    const ask = () => run('score', () => sales('auto_score_deal', { deal_id: detail.deal_id, language: lang })).then((r) => { if (r) { if (r.ai_failure) notice(aiNote(tr, r)); onDone(); } });
    return (
        <Panel title={tr('Chance of winning', 'احتمال الفوز')} action={<span className="text-body font-bold tabular-nums">{score.prob}%</span>}>
            <div className="h-2 rounded-full bg-carbon-100"><div className="h-2 rounded-full bg-carbon-800" style={{ width: `${score.prob}%` }} /></div>
            <p className="mt-2 text-xs text-carbon-500">{score.updated_at ? <>{tr('Scored by the AI', 'قيّمها الذكاء الاصطناعي')} · {moment(score.updated_at)}{score.confidence !== null && <> · {tr('confidence', 'درجة الثقة')} {score.confidence}%</>}</> : tr('The usual chance of this stage.', 'الاحتمال المعتاد لهذه المرحلة.')}</p>
            {points.length > 1 && (
                <figure className="mt-4">
                    <svg viewBox="0 0 250 60" role="img" aria-label={`${tr('Scores from old to new:', 'التقييمات من الأقدم إلى الأحدث:')} ${points.map((p) => `${p}%`).join(', ')}`} className="h-16 w-full rtl:-scale-x-100" preserveAspectRatio="none"><polyline points={points.map(at).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" className="text-carbon-800" /></svg>
                    <figcaption className="flex justify-between text-xs tabular-nums text-carbon-500"><span>{tr('First', 'الأول')} {points[0]}%</span><span>{tr('Latest', 'الأحدث')} {points.at(-1)}%</span></figcaption>
                </figure>
            )}
            {score.recommended && <p dir="auto" className="mt-4 border-t border-carbon-100 pt-4 text-pretty text-body-sm text-carbon-800">{score.recommended}</p>}
            {score.risks.length > 0 && <ul dir="auto" className="mt-2 list-disc space-y-1 ps-5 text-body-sm text-carbon-600">{score.risks.map((r: string) => <li key={r}>{r}</li>)}</ul>}
            <Button className="mt-4" variant="secondary" loading={busy === 'score'} onClick={() => void ask()}><Sparkles size={16} />{score.updated_at ? tr('Score again', 'إعادة التقييم') : tr('Score with AI', 'تقييم بالذكاء الاصطناعي')}</Button>
        </Panel>
    );
}

/** The last version of the offer, and what can be done with it from here. */
function Offer({ detail, currency, open, onDone }: { detail: Row; currency: string; open: () => void; onDone: () => void }) {
    const { tr } = useWords();
    const { busy, run, notice } = useRun();
    const { sending, send } = useSend();
    const { proposal } = detail;
    const items: Row[] = detail.line_items.map((l: Row) => ({ description: l.item, quantity: l.qty, unit_price: l.unit }));
    const deliver = async () => { const { sent, words } = await send(proposal.id); if (words) notice(words); if (sent) onDone(); };
    const invoice = () => run('invoice', () => sales('convert_proposal_to_invoice', { proposal_id: proposal.id })).then((r) => { if (r) { notice(tr('A draft invoice is ready in Finance.', 'مسودة الفاتورة جاهزة في المالية.')); onDone(); } });
    return (
        <Panel title={proposal ? `${tr('Proposal, version', 'العرض، النسخة')} ${proposal.version}` : tr('Proposal', 'العرض')} action={<Button size="sm" variant="secondary" onClick={open}><FileText size={14} />{proposal ? tr('Open the proposal', 'فتح العرض') : tr('Write a proposal', 'كتابة عرض')}</Button>}>
            {!proposal ? <p className="text-body-sm text-carbon-500">{tr('No proposal yet. The AI writes one from the deal and your notes.', 'لا يوجد عرض بعد. يكتبه الذكاء الاصطناعي من الصفقة وملاحظاتك.')}</p> : (
                <>
                    {items.length > 0 && <Lines items={items} currency={currency} />}
                    <div className="mt-4 flex flex-wrap gap-2">
                        <Button size="sm" loading={sending} disabled={!detail.contact?.email || proposal.status === 'sent'} onClick={() => void deliver()}>{proposal.status === 'sent' ? tr('Sent', 'أُرسل') : tr('Approve and send', 'اعتماد وإرسال')}</Button>
                        <Button size="sm" variant="secondary" loading={busy === 'invoice'} disabled={!items.length || Boolean(proposal.invoice_id)} onClick={() => void invoice()}>{proposal.invoice_id ? tr('Invoice made', 'تم إنشاء الفاتورة') : tr('Create the invoice', 'إنشاء الفاتورة')}</Button>
                    </div>
                </>
            )}
        </Panel>
    );
}

/** What happened to the deal itself, apart from what the team wrote. */
function History({ rows }: { rows: Row[] }) {
    const { tr, moment, label } = useWords();
    const words = (t: Row): string => {
        if (t.kind === 'scored') return tr(`The AI scored it ${t.value}%`, `قيّمها الذكاء الاصطناعي ${t.value}%`);
        if (t.kind === 'proposal') return tr(`Proposal version ${t.value} written`, `كُتبت النسخة ${t.value} من العرض`);
        if (t.kind === 'sent') return tr(`Proposal sent to ${t.value ?? 'the customer'}`, `أُرسل العرض إلى ${t.value ?? 'العميل'}`);
        if (t.kind === 'close_deal') return `${tr('Closed:', 'أُغلقت:')} ${label(STAGES, t.value)}`;
        if (t.kind === 'converted_from_lead') return `${tr('Came from', 'جاءت من')} ${t.value ?? ''}`;
        if (t.kind === 'convert_proposal_to_invoice') return tr('Invoice made from the proposal', 'أُنشئت فاتورة من العرض');
        return t.kind === 'created' ? tr('Deal added', 'أُضيفت الصفقة') : tr('The order moved', 'تحرّك الطلب');
    };
    return <Panel title={tr('History', 'السجل')}><ol className="space-y-3">{rows.map((t, i) => <li key={i} className="border-s-2 border-carbon-200 ps-3"><p dir="auto" className="text-body-sm text-carbon-800 [overflow-wrap:anywhere]">{words(t)}</p><p className="text-xs text-carbon-500">{moment(t.at)}</p></li>)}</ol></Panel>;
}

function Deal({ id, contacts, currency, onBack, onChanged, offer }: { id: string; contacts: Row[]; currency: string; onBack: () => void; onChanged: () => void; offer: (target: Target) => void }) {
    const { tr, say, money, day, label, lang } = useWords();
    const detail = useApi<Row>(`/api/sales/deals/${id}`);
    const { data: deal, error, reload } = useApi<Row>(`/api/records/deals/${id}`);
    useOnScreen('deal', id, deal?.title);
    const { busy, run, notice } = useRun();
    const dialogs = useDialogs();
    const [advice, setAdvice] = useState<Row | null>(null);
    if (!deal) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const contact = contacts.find((c) => c.id === deal.contact_id) ?? detail.data?.contact;
    const changed = () => { reload(); detail.reload(); onChanged(); };
    const [payment, tone] = PAYMENT[deal.payment_status] ?? PAYMENT.open;
    const close = (stage: 'won' | 'lost') => dialogs.confirm(
        stage === 'won' ? tr('Mark as won', 'تعيين كصفقة مكسوبة') : tr('Mark as lost', 'تعيين كصفقة خاسرة'),
        tr(`“${deal.title}” leaves the open deals and the forecast.`, `تخرج «${deal.title}» من الصفقات المفتوحة ومن التوقعات.`), tr('Confirm', 'تأكيد'), () => sales('update_deal', { deal_id: id, stage }), changed,
    );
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
                            <div><dt className="text-carbon-500">{tr('Payment', 'الدفع')}</dt><dd className="mt-0.5"><Badge tone={tone}>{say(payment)}</Badge></dd></div>
                            {deal.needs && <div className="col-span-2"><dt className="text-carbon-500">{tr('What they need', 'ما يحتاجه العميل')}</dt><dd dir="auto" className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">{deal.needs}</dd></div>}
                            {deal.stage === 'lost' && <div><dt className="text-carbon-500">{tr('Why it was lost', 'سبب الخسارة')}</dt><dd className="mt-0.5">{label(LOST, deal.lost_reason ?? '')}</dd></div>}
                        </dl>
                        {deal.notes && <p dir="auto" className="mt-4 whitespace-pre-wrap border-t border-carbon-100 pt-4 text-body-sm text-carbon-700">{deal.notes}</p>}
                        {!isClosed(deal) && deal.origin !== 'order' && <div className="mt-4 flex flex-wrap gap-2 border-t border-carbon-100 pt-4"><Button size="sm" variant="secondary" onClick={() => close('won')}>{tr('Mark as won', 'تعيين كصفقة مكسوبة')}</Button><Button size="sm" variant="ghost" onClick={() => close('lost')}>{tr('Mark as lost', 'تعيين كصفقة خاسرة')}</Button></div>}
                    </Panel>
                    {detail.data && deal.origin !== 'order' && <Score detail={detail.data} onDone={changed} />}
                    {detail.data && deal.origin !== 'order' && <Offer detail={detail.data} currency={currency} open={() => offer(fromDeal(deal, contact))} onDone={changed} />}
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
                <div className="min-w-0 space-y-5">
                    <Timeline by="deal_id" id={id} />
                    {detail.data && <History rows={detail.data.timeline} />}
                </div>
            </div>
        </>
    );
}

/** The last thing written about a deal, for the panel beside the track. */
function LastActivity({ id }: { id: string }) {
    const { tr, moment } = useWords();
    const line = useLine();
    const { data } = useApi<Row>(`/api/records/activities?all=1&deal_id=${id}`);
    const last: Row | undefined = data?.data[0];
    if (!data) return null;
    const words = last && line(last.kind, last.content);
    return <p dir="auto" className="text-body-sm text-carbon-600 [overflow-wrap:anywhere]"><span className="block text-xs text-carbon-500">{tr('Last activity', 'آخر متابعة')}{last && ` · ${moment(last.created_at)}`}</span>{words ? [words.title, words.text].filter(Boolean).join(': ').slice(0, 220) : tr('Nothing written yet.', 'لا توجد متابعات بعد.')}</p>;
}

/** Every deal that ended, won or lost. */
function Closed({ currency, onBack, setOpen }: { currency: string; onBack: () => void; setOpen: (id: string) => void }) {
    const { label, money, day } = useWords();
    return (
        <>
            <Back onClick={onBack} />
            <Records
                resource="deals" fields={DEAL} query="closed=true" write={false} onOpen={(r) => setOpen(r.id)} empty={['No closed deals yet.', 'لا توجد صفقات مغلقة بعد.']}
                filters={[{ name: 'stage', label: ['Result', 'النتيجة'], options: STAGES.slice(4) }]}
                columns={[
                    { key: 'title', label: ['Deal', 'الصفقة'] }, { key: 'stage', label: ['Result', 'النتيجة'], render: (r) => <Badge tone={r.stage === 'won' ? 'good' : 'bad'}>{label(STAGES, r.stage)}</Badge> },
                    { key: 'closed_at', label: ['Closed', 'أُغلقت'], render: (r) => day(r.closed_at) }, { key: 'lost_reason', label: ['Why it was lost', 'سبب الخسارة'], render: (r) => (r.stage === 'lost' ? label(LOST, r.lost_reason ?? '') : '—') }, { key: 'value', label: ['Value', 'القيمة'], end: true, render: (r) => money(r.value, currency) },
                ]}
            />
        </>
    );
}

/** The numbers of the section in one row. */
function Overview({ summary, currency }: { summary: Row; currency: string }) {
    const { tr, num, money } = useWords();
    const { leads, open } = summary;
    if (!leads.total && !open.count) return null;
    return (
        <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <KpiCard accent="neutral" icon={Users} label={tr('Leads', 'العملاء المحتملون')} value={num(leads.total)} hint={tr(`${num(leads.this_week)} this week, ${leads.qualified_rate}% qualified`, `${num(leads.this_week)} هذا الأسبوع، ${leads.qualified_rate}% مؤهلون`)} />
            <KpiCard accent="neutral" icon={Handshake} label={tr('Active deals', 'الصفقات النشطة')} value={num(open.count)} hint={tr(`${num(open.closing_soon)} close within 14 days`, `${num(open.closing_soon)} تُغلق خلال 14 يومًا`)} />
            <KpiCard accent="neutral" icon={Aim} label={tr('Expected income', 'الدخل المتوقع')} value={<span className="text-2xl [overflow-wrap:anywhere]">{money(open.expected, currency)}</span>} hint={tr('Value × chance of winning', 'القيمة × احتمال الفوز')} />
            <KpiCard accent="neutral" icon={Gauge} label={tr('Average chance', 'متوسط الاحتمال')} value={open.avg_win === null ? '—' : `${open.avg_win}%`} hint={tr('Across open deals', 'في الصفقات المفتوحة')} />
        </div>
    );
}

function Pipeline({ currency, onChanged, open, setOpen, offer, summary }: { currency: string; onChanged: () => void; open: string | null; setOpen: (id: string | null) => void; offer: (target: Target) => void; summary: Row | null }) {
    const { tr, say, label, money, day } = useWords();
    const dialogs = useDialogs();
    const { run, notice } = useRun();
    const deals = useApi<Row>('/api/records/deals?all=1');
    const contacts = useApi<Row>('/api/records/contacts?all=1');
    const rows: Row[] = deals.data?.data ?? [];
    const [past, setPast] = useState(false);
    const [turn, setTurn] = useState(0);
    /** How many deals of a stage are drawn: hundreds at once would hold the page up. */
    const [most, setMost] = useState<Record<string, number>>({});
    const of = useItems(currency);
    const nameOf = (d: Row): string | undefined => contacts.data?.data.find((c: Row) => c.id === d.contact_id)?.name;
    // Closed deals are history: what is open asks for somebody first.
    const [item, pick] = usePicked([...rows].sort((a, b) => Number(isClosed(a)) - Number(isClosed(b))).map((d) => ({ ...of.deals(d), owner: nameOf(d), onOpen: () => setOpen(d.id) })));
    const box = useRef<HTMLDivElement>(null);
    const { w } = useSize(box);
    const changed = () => { deals.reload(); setTurn((n) => n + 1); onChanged(); };
    const add = () => dialogs.form(tr('Add a deal', 'إضافة صفقة'), { fields: DEAL, save: (body) => post('/api/records/deals', body), onDone: changed });
    const move = (deal: Row, stage: string) => void run(deal.id, () => patch(`/api/records/deals/${deal.id}`, { stage })).then(changed);
    if (open) return <Deal id={open} contacts={contacts.data?.data ?? []} currency={currency} onBack={() => setOpen(null)} onChanged={changed} offer={offer} />;
    if (past) return <Closed currency={currency} onBack={() => setPast(false)} setOpen={setOpen} />;
    if (!deals.data) return <Loading error={deals.error} reload={deals.reload} />;
    const button = <Button onClick={add}><Plus size={16} />{tr('Add a deal', 'إضافة صفقة')}</Button>;
    if (!rows.length) return <Empty icon={<Handshake size={20} />} text={tr('No deals yet. Add the first one and move it along until it is won.', 'لا توجد صفقات بعد. أضف أول صفقة وحرّكها بين المراحل حتى تكسبها.')} action={button} />;
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap justify-end gap-2">{rows.some(isClosed) && <Button variant="secondary" onClick={() => setPast(true)}>{tr(`Closed deals (${rows.filter(isClosed).length})`, `الصفقات المغلقة (${rows.filter(isClosed).length})`)}</Button>}{button}</div>
            <Stage
                broad id="sales" label={tr('deals on their way from new to won', 'الصفقات في طريقها من جديدة إلى مكسوبة')}
                scene={(
                    <div ref={box} className="relative min-w-0">
                        {w >= 900 && <Rail w={w} full={STAGES.map(([stage]) => rows.some((d) => d.stage === stage))} />}
                    <div className={cn('grid gap-2.5', w >= 900 ? 'grid-cols-6 pt-14' : w >= 560 ? 'grid-cols-2' : 'grid-cols-1')}>
                        {STAGES.map(([stage, name]) => {
                            const inside = rows.filter((d) => d.stage === stage);
                            // Closed deals pile up; the latest are enough here.
                            const shown = ['won', 'lost'].includes(stage) ? inside.slice(0, 5) : inside.slice(0, most[stage] ?? 20);
                            return (
                                <section
                                    key={stage} aria-label={say(name)}
                                    onDragOver={(e) => e.preventDefault()}
                                    onDrop={(e) => { const deal = rows.find((d) => d.id === e.dataTransfer.getData('text')); if (deal && deal.stage !== stage) move(deal, stage); }}
                                    className="min-w-0 rounded-3xl border border-carbon-200 bg-glass p-2.5"
                                >
                                    <h2 className="mb-3 flex flex-wrap items-baseline justify-between gap-x-2 px-1 text-sm font-semibold text-carbon-900">
                                        <span>{say(name)} <span className="font-normal tabular-nums text-carbon-500">{inside.length}</span></span>
                                        <span className="text-xs font-medium tabular-nums text-carbon-500">{money(inside.reduce((s, d) => s + d.value, 0), currency)}</span>
                                    </h2>
                                    <ul className="scrollbar-custom max-h-[34rem] space-y-2 overflow-y-auto">
                                        {shown.map((d) => (
                                            <li key={d.id} draggable onDragStart={(e) => e.dataTransfer.setData('text', d.id)} onClick={() => pick({ id: d.id })} onFocus={() => pick({ id: d.id })} className={cn('cursor-grab rounded-2xl border p-3 transition-colors', d.id === item?.id ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-card hover:border-carbon-300')}>
                                                <button type="button" dir="auto" onClick={() => setOpen(d.id)} className="block w-full rounded text-start text-body-sm font-medium text-carbon-900 underline-offset-4 [overflow-wrap:anywhere] hover:underline">{d.title}</button>
                                                <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-xs text-carbon-500">
                                                    <span dir="auto" className="min-w-0 truncate">{nameOf(d) ?? '—'}</span>
                                                    <span className="shrink-0 font-medium tabular-nums text-carbon-800">{money(d.value, currency)}</span>
                                                </div>
                                                <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                                                    <span className="text-xs tabular-nums text-carbon-500">{!isClosed(d) && `${Math.round(chanceOf(d) * 100)}%`}{d.expected_close ? `${isClosed(d) ? '' : ' · '}${day(d.expected_close)}` : ''}</span>
                                                    <Select value={d.stage} aria-label={`${tr('Stage of', 'مرحلة')} ${d.title}`} onChange={(e) => move(d, e.target.value)} className={cn(inputClass, 'h-8 w-auto max-w-full px-2 text-xs')}>
                                                        {STAGES.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}
                                                    </Select>
                                                </div>
                                            </li>
                                        ))}
                                    </ul>
                                    {inside.length > shown.length && !['won', 'lost'].includes(stage) && <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => setMost((m) => ({ ...m, [stage]: shown.length + 50 }))}>{tr(`Show more (${inside.length - shown.length})`, `عرض المزيد (${inside.length - shown.length})`)}</Button>}
                                    {inside.length > shown.length && ['won', 'lost'].includes(stage) && <p className="mt-2 px-1 text-xs text-carbon-500">{tr(`and ${inside.length - shown.length} older`, `و${inside.length - shown.length} أقدم`)}</p>}
                                </section>
                            );
                        })}
                    </div>
                    </div>
                )}
                panel={<Details item={item} eyebrow={tr('Deal', 'الصفقة')}>{item && <LastActivity key={item.id} id={item.id} />}</Details>}
                list={(
                    <Records
                        resource="deals" fields={DEAL} write={false} turn={turn} empty={['No deals yet.', 'لا توجد صفقات بعد.']} filters={[{ name: 'stage', label: ['Stage', 'المرحلة'], options: STAGES }]}
                        columns={[
                            { key: 'title', label: ['Deal', 'الصفقة'] }, { key: 'contact_id', label: ['Contact', 'العميل'], render: (r) => <span dir="auto">{nameOf(r) ?? '—'}</span> },
                            { key: 'stage', label: ['Stage', 'المرحلة'], render: (r) => <Badge tone={r.stage === 'won' ? 'good' : r.stage === 'lost' ? 'bad' : 'neutral'}>{label(STAGES, r.stage)}</Badge> }, { key: 'probability', label: ['Chance', 'الاحتمال'], render: (r) => `${Math.round(chanceOf(r) * 100)}%` },
                            { key: 'expected_close', label: ['Expected close', 'الإغلاق المتوقع'], render: (r) => (r.expected_close ? day(r.expected_close) : '—') }, { key: 'value', label: ['Value', 'القيمة'], end: true, render: (r) => money(r.value, currency) },
                        ]}
                        actions={(r) => <Button variant="ghost" size="sm" aria-label={`${tr('Open', 'فتح')} ${r.title}`} onClick={() => setOpen(r.id)}>{tr('Open', 'فتح')}</Button>}
                    />
                )}
            />
            {summary && summary.closing_this_month.count > 0 && (
                <Panel title={tr('Closing this month', 'تُغلق هذا الشهر')} sub={tr(`${summary.closing_this_month.count} deals`, `${summary.closing_this_month.count} صفقة`)}>
                    <dl className="grid grid-cols-2 gap-4 text-body-sm lg:grid-cols-4">
                        {([[tr('Together', 'الإجمالي'), money(summary.closing_this_month.value, currency)], [tr('Expected', 'المتوقع'), money(summary.closing_this_month.expected, currency)], [tr('Average deal', 'متوسط الصفقة'), money(summary.closing_this_month.average, currency)], [tr('Biggest', 'الأكبر'), `${summary.closing_this_month.biggest.title} · ${money(summary.closing_this_month.biggest.value, currency)}`]] as const).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-carbon-500">{k}</dt><dd dir="auto" className="mt-0.5 font-semibold tabular-nums text-carbon-900 [overflow-wrap:anywhere]">{v}</dd></div>)}
                    </dl>
                </Panel>
            )}
        </div>
    );
}

function Contacts({ currency, onChanged, open, setOpen }: { currency: string; onChanged: () => void; open: string | null; setOpen: (id: string | null) => void }) {
    const { tr, say, label, num, money } = useWords();
    const of = useItems(currency);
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
            scene={{
                id: 'contacts', label: ['people by how far they came', 'العملاء حسب مرحلتهم'], eyebrow: ['Contact', 'العميل'],
                item: (r) => ({ ...of.contacts(r), status: label(CONTACT_STATUS, r.status), tone: r.status === 'customer' ? 'good' : r.status === 'lead' ? 'info' : 'neutral' }),
                draw: ({ items, rows, picked, onPick }) => <Track picked={picked} onPick={onPick} none={tr('Nobody here.', 'لا أحد هنا.')} stops={CONTACT_STATUS.map(([key, name]) => ({ id: key, title: say(name), items: items.filter((_, i) => rows[i].status === key) }))} />,
            }}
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
    // Another section may point at one person: /sales?lead=… or /sales?customer=…
    const [linked] = useState(() => {
        const query = new URLSearchParams(window.location.search);
        return { lead: query.get('lead'), customer: query.get('customer') };
    });
    const [lead, setLead] = useState(linked.lead);
    const [contact, setContact] = useState(linked.lead ? null : linked.customer);
    const [deal, setDeal] = useState<string | null>(null);
    const [target, setTarget] = useState<Target | null>(null);
    const dialogs = useDialogs();
    const { notice } = useRun();
    useEffect(() => {
        // Only once the screen stands: React may draw it twice, and the second time must still find the link.
        if (linked.lead || linked.customer) history.replaceState(null, '', `${window.location.pathname}#${linked.lead ? 'leads' : 'contacts'}`);
        // The link may be old: the person was merged or deleted.
        if (linked.lead) sales('get_lead_detail', { lead_id: linked.lead }).catch(() => { setLead(null); notice(tr('That lead no longer exists.', 'هذا العميل المحتمل لم يعد موجودًا.')); });
        else if (linked.customer) sales('get_customer_detail', { customer_id: linked.customer }).catch(() => { setContact(null); notice(tr('That customer no longer exists.', 'هذا العميل لم يعد موجودًا.')); });
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const pick = () => dialogs.open(tr('Who is the proposal for?', 'لمن هذا العرض؟'), <PickTarget onPick={(t) => { dialogs.close(); setTarget(t); }} />);
    const actions = (
        <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => dialogs.open(tr('Sales intelligence', 'ذكاء المبيعات'), <Intelligence currency={currency} onChanged={reload} />)}><Sparkles size={16} />{tr('Sales intelligence', 'ذكاء المبيعات')}</Button>
            <Button variant="secondary" onClick={pick}><FileText size={16} />{tr('New proposal', 'عرض جديد')}</Button>
        </div>
    );
    return (
        <Section module="sales" wide={['pipeline', 'leads', 'contacts']} start={linked.lead ? 'leads' : linked.customer ? 'contacts' : undefined} actions={actions} tabs={[{ key: 'pipeline', label: ['Pipeline', 'الصفقات'] }, { key: 'leads', label: ['Leads', 'العملاء المحتملون'] }, { key: 'contacts', label: ['Contacts', 'العملاء'] }, { key: 'follow-up', label: ['Follow-up', 'المتابعة'] }, { key: 'quotes', label: ['Quotes', 'عروض الأسعار'] }, { key: 'forecast', label: ['Forecast', 'التوقعات'] }, { key: 'performance', label: ['Performance', 'الأداء'] }]}>
            {(tab, go) => target ? <Workspace key={target.deal_id ?? target.contact_id} target={target} currency={currency} onBack={() => setTarget(null)} onChanged={reload} /> : (
                <>
                    {summary && ((tab === 'pipeline' && !deal) || (tab === 'leads' && !lead)) && <Overview summary={summary} currency={currency} />}
                    {tab === 'pipeline' && <Pipeline currency={currency} onChanged={reload} open={deal} setOpen={setDeal} offer={setTarget} summary={summary} />}
                    {tab === 'leads' && <Leads summary={summary} onChanged={reload} open={lead} setOpen={setLead} offer={setTarget} openDeal={(id) => { setLead(null); setDeal(id); go('pipeline'); }} />}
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
                            <Panel title={tr('Expected income by month', 'الدخل المتوقع شهريًا')} sub={tr('Deal value × chance at its stage: new 15%, qualified 40%, proposal 60%, negotiation 70%. A score from the AI replaces it.', 'قيمة الصفقة × احتمال مرحلتها: جديدة 15%، مؤهلة 40%، عرض سعر 60%، تفاوض 70%. ويحل تقييم الذكاء الاصطناعي محله.')} action={<CalendarClock size={18} className="shrink-0 text-carbon-400" />}>
                                <Bars rows={summary.forecast.map((f: Row) => ({ name: f.month === 'none' ? tr('No date', 'بلا تاريخ') : month(f.month), value: f.value, text: money(f.value, currency) }))} empty={tr('Open deals with a value appear here.', 'تظهر هنا الصفقات المفتوحة التي لها قيمة.')} />
                            </Panel>
                        </div>
                    ))}
                </>
            )}
        </Section>
    );
}
