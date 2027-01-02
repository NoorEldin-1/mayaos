'use client';

/** From a few notes to an offer: the AI drafts it, a person sends it or turns it into a quote or an invoice. */
import { TextArea } from '@components/Controls';
import { Check, FileText, Sparkles, X } from 'lucide-react';
import { FormEvent, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { sales } from './customer';
import { Back, Badge, inputClass, Loading, post, Row, useApi, useRun, useWords, Words } from './kit';
import { aiNote } from './leads';
import { isClosed, STAGES } from './shared';

/** Whom the offer is for: a deal, or somebody without one. */
export interface Target { name: string; deal_id?: string; contact_id?: string | null; title?: string; value?: number; email?: string | null; needs?: string | null; notes?: string | null }

const REFUSED: Record<string, Words> = {
    quiet_hours: ['It is the quiet hours of this workspace, so nothing was sent. Send it later, or a manager can send it now.', 'هذه ساعات الهدوء في مساحة العمل، لذلك لم يُرسل شيء. أرسله لاحقًا، أو يمكن لمدير إرساله الآن.'],
    not_connected: ['No email is connected yet, so nothing was sent. An admin can set it up in Settings.', 'لا يوجد بريد مربوط بعد، لذلك لم يُرسل شيء. يمكن للمسؤول إعداده من الإعدادات.'],
    send_disabled: ['Sending is switched off in this workspace, so nothing was sent.', 'الإرسال متوقف في مساحة العمل، لذلك لم يُرسل شيء.'],
    throttled: ['Too many messages went to this person lately, so nothing was sent.', 'وصلت رسائل كثيرة إلى هذا الشخص مؤخرًا، لذلك لم يُرسل شيء.'],
    duplicate: ['This version was already sent.', 'أُرسلت هذه النسخة من قبل.'],
};
const totalOf = (items: Row[]) => items.reduce((s, i) => s + i.quantity * i.unit_price, 0);

/** Sends one version and says honestly whether it left. */
export function useSend() {
    const { tr, say } = useWords();
    const { busy, run, notice } = useRun();
    const send = async (id: string, options: { recipient_email?: string; force?: boolean } = {}): Promise<{ sent: boolean; reason: string | null; words: string }> => {
        const r = await run('send', () => sales('send_proposal', { proposal_id: id, approve: true, ...options }));
        // Already told.
        if (!r) return { sent: false, reason: null, words: '' };
        if (r.delivered) notice(tr('The proposal was sent.', 'أُرسل العرض.'));
        return { sent: r.delivered, reason: r.reason_code, words: r.delivered ? '' : REFUSED[r.reason_code] ? say(REFUSED[r.reason_code]) : tr('The proposal could not be delivered. Try again.', 'تعذر توصيل العرض. حاول مرة أخرى.') };
    };
    return { sending: busy === 'send', send };
}

export function Lines({ items, currency }: { items: Row[]; currency: string }) {
    const { tr, money, num } = useWords();
    return (
        <div className="relative overflow-x-auto">
            <table className="w-full text-body-sm">
                <thead><tr className="border-b border-carbon-200 text-xs text-carbon-500"><th scope="col" className="py-2 text-start font-medium">{tr('Item', 'البند')}</th><th scope="col" className="py-2 text-end font-medium">{tr('Qty', 'الكمية')}</th><th scope="col" className="py-2 ps-3 text-end font-medium">{tr('Unit', 'سعر الوحدة')}</th><th scope="col" className="py-2 ps-3 text-end font-medium">{tr('Total', 'الإجمالي')}</th></tr></thead>
                <tbody>{items.map((i, n) => <tr key={n} className="border-b border-carbon-100 align-top"><td dir="auto" className="py-2 [overflow-wrap:anywhere]">{i.description}</td><td className="py-2 text-end tabular-nums">{num(i.quantity, 2)}</td><td className="py-2 ps-3 text-end tabular-nums">{money(i.unit_price, currency)}</td><td className="py-2 ps-3 text-end tabular-nums">{money(i.quantity * i.unit_price, currency)}</td></tr>)}</tbody>
                <tfoot><tr className="font-semibold text-carbon-900"><td colSpan={3} className="py-2.5">{tr('Total before tax', 'الإجمالي قبل الضريبة')}</td><td className="py-2.5 ps-3 text-end tabular-nums">{money(totalOf(items), currency)}</td></tr></tfoot>
            </table>
        </div>
    );
}

/** Who is the offer for? Open deals first, then the leads without one. */
export function PickTarget({ onPick }: { onPick: (target: Target) => void }) {
    const { tr, label } = useWords();
    const [words, setWords] = useState('');
    const deals = useApi<Row>('/api/records/deals?all=1');
    const leads = useApi<Row>('/api/records/leads?all=1');
    if (!deals.data || !leads.data) return <Loading error={deals.error ?? leads.error} />;
    const people = new Map<string, Row>(leads.data.data.map((l: Row) => [l.id, l]));
    const open: Row[] = deals.data.data.filter((d: Row) => !isClosed(d));
    const taken = new Set(open.map((d) => d.contact_id));
    const all: { key: string; name: string; sub: string; target: Target }[] = [
        ...open.map((d) => ({ key: d.id, name: d.title as string, sub: label(STAGES, d.stage), target: fromDeal(d, people.get(d.contact_id)) })),
        ...leads.data.data.filter((l: Row) => !taken.has(l.id) && !['converted', 'lost'].includes(l.lead_status)).map((l: Row) => ({ key: l.id, name: l.name, sub: l.company ?? tr('Lead', 'عميل محتمل'), target: { contact_id: l.id, name: l.name, email: l.email } })),
    ];
    const shown = all.filter((c) => `${c.name} ${c.sub}`.toLowerCase().includes(words.trim().toLowerCase())).slice(0, 50);
    return (
        <div className="space-y-3">
            <input type="search" dir="auto" value={words} onChange={(e) => setWords(e.target.value)} aria-label={tr('Find a deal or a lead', 'ابحث عن صفقة أو عميل محتمل')} placeholder={tr('Find a deal or a lead', 'ابحث عن صفقة أو عميل محتمل')} className={cn(inputClass, 'h-10')} />
            {!shown.length ? <p className="py-4 text-center text-body-sm text-carbon-500">{all.length ? tr('Nothing matches your search.', 'لا توجد نتائج مطابقة.') : tr('Add a lead or a deal first.', 'أضف عميلًا محتملًا أو صفقة أولًا.')}</p> : (
                <ul className="divide-y divide-carbon-100">{shown.map((c) => <li key={c.key}><button type="button" onClick={() => onPick(c.target)} className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2.5 text-start text-body-sm hover:bg-carbon-50"><span dir="auto" className="min-w-0 font-medium text-carbon-900 [overflow-wrap:anywhere]">{c.name}</span><span dir="auto" className="shrink-0 text-xs text-carbon-500">{c.sub}</span></button></li>)}</ul>
            )}
        </div>
    );
}

export const fromDeal = (deal: Row, contact?: Row | null): Target => ({ deal_id: deal.id, contact_id: deal.contact_id, name: contact?.name ?? deal.title, title: deal.title, value: deal.value, email: contact?.email, needs: deal.needs, notes: deal.notes });

export function Workspace({ target, currency, onBack, onChanged }: { target: Target; currency: string; onBack: () => void; onChanged: () => void }) {
    const { tr, money, moment, day, lang } = useWords();
    const { busy, run, notice } = useRun();
    const { sending, send } = useSend();
    const { data, error: failed, reload } = useApi<Row>(`/api/records/proposals?all=1&${target.deal_id ? `deal_id=${target.deal_id}` : `contact_id=${target.contact_id}`}`);
    const [products, setProducts] = useState<string[]>(target.title ? [target.title] : []);
    const [adding, setAdding] = useState('');
    const [editing, setEditing] = useState<number | null>(null);
    const [offer, setOffer] = useState(target.needs ?? '');
    const [context, setContext] = useState(target.notes ?? '');
    const [picked, setPicked] = useState<string | null>(null);
    const [email, setEmail] = useState('');
    const [problem, setProblem] = useState<{ text: string; quiet?: boolean } | null>(null);
    if (!data) return <><Back onClick={onBack} /><Loading error={failed} reload={reload} /></>;
    const versions: Row[] = data.data;
    const shown = versions.find((v) => v.id === picked) ?? versions[0];
    const items: Row[] = shown?.line_items ?? [];
    const addProduct = (e: FormEvent) => { e.preventDefault(); if (adding.trim()) setProducts([...products, adding.trim()]); setAdding(''); };
    const settle = () => { setProducts(products.map((p) => p.trim()).filter(Boolean)); setEditing(null); };
    const suggest = () => run('context', () => sales('suggest_proposal_context', { customer_name: target.name, product: products.join(', '), offer, language: lang })).then((r) => { if (!r) return; if (r.context) setContext(r.context); setProblem(r.ai_failure ? { text: aiNote(tr, r) } : null); });
    const generate = () => {
        setProblem(null);
        void run('generate', () => sales('generate_proposal', { customer_name: target.name, product: products.join(', '), needs: offer, context, budget: target.value || null, proposal_id: versions[0]?.id, deal_id: target.deal_id, customer_id: target.contact_id, language: lang })).then((r) => {
            if (!r) return;
            if (r.ai_failure) return setProblem({ text: aiNote(tr, r) });
            setPicked(r.proposal_id);
            reload();
            onChanged();
        });
    };
    const deliver = async (force = false) => {
        setProblem(null);
        const { sent, reason, words } = await send(shown.id, { ...(email.trim() ? { recipient_email: email.trim() } : {}), ...(force ? { force } : {}) });
        if (sent) reload();
        else if (words) setProblem({ text: words, quiet: reason === 'quiet_hours' });
    };
    const quote = () => run('quote', () => post(`/api/sales/proposals/${shown.id}/quote`)).then((q) => { if (q) { notice(tr(`Quote #${q.number} is ready as a draft in the Quotes tab.`, `عرض السعر #${q.number} جاهز كمسودة في تبويب عروض الأسعار.`)); reload(); onChanged(); } });
    const invoice = () => run('invoice', () => sales('convert_proposal_to_invoice', { proposal_id: shown.id })).then((r) => { if (r) { notice(r.idempotent ? tr('This proposal already has an invoice.', 'لهذا العرض فاتورة بالفعل.') : tr('A draft invoice is ready in Finance.', 'مسودة الفاتورة جاهزة في المالية.')); reload(); onChanged(); } });
    const sent = shown?.status === 'sent';
    const steps: [string, boolean][] = [[tr('Notes', 'الملاحظات'), Boolean(shown)], [tr('Draft', 'المسودة'), Boolean(shown)], [tr('Sent', 'الإرسال'), sent], [tr('Invoice', 'الفاتورة'), Boolean(shown?.invoice_id)]];
    const now = steps.findIndex(([, done]) => !done);
    const recipient = target.email || email.trim();
    return (
        <>
            <Back onClick={onBack} />
            <h2 dir="auto" className="font-display text-xl font-bold text-carbon-900 [overflow-wrap:anywhere]">{tr('Proposal for', 'عرض إلى')} {target.name}</h2>
            <ol className="mb-5 mt-3 flex flex-wrap gap-x-5 gap-y-2 text-body-sm">
                {steps.map(([name, done], i) => <li key={name} aria-current={i === now ? 'step' : undefined} className={cn('inline-flex items-center gap-2', done || i === now ? 'font-medium text-carbon-900' : 'text-carbon-500')}><span className={cn('flex size-5 items-center justify-center rounded-full border text-xs tabular-nums', done ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-300')}>{done ? <Check size={12} /> : i + 1}</span>{name}</li>)}
            </ol>
            {problem && (
                <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-warning-bg px-4 py-3 text-body-sm text-warning">
                    <span className="min-w-0">{problem.text}</span>
                    {problem.quiet && <Button size="sm" variant="secondary" loading={sending} onClick={() => void deliver(true)}>{tr('Send anyway', 'إرسال على أي حال')}</Button>}
                </div>
            )}
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
                <Panel title={tr('What to offer', 'ماذا نعرض')}>
                    <div className="space-y-4">
                        <div>
                            <span className="block text-sm font-medium text-carbon-800">{tr('Products and services', 'المنتجات والخدمات')}</span>
                            {products.length > 0 && (
                                <ul className="mt-2 flex flex-wrap gap-1.5">{products.map((p, i) => (
                                    <li key={i} className="field-box inline-flex max-w-full items-center rounded-lg border border-carbon-200 bg-carbon-50 text-body-sm">
                                        {editing === i
                                            ? <input autoFocus dir="auto" value={p} aria-label={tr('Name of the product', 'اسم المنتج')} onChange={(e) => setProducts(products.map((x, n) => (n === i ? e.target.value : x)))} onBlur={settle} onKeyDown={(e) => { if (['Enter', 'Escape'].includes(e.key)) settle(); }} className="h-8 w-40 bg-transparent px-2 outline-none" />
                                            : <button type="button" dir="auto" title={tr('Press to change', 'اضغط للتعديل')} onClick={() => setEditing(i)} className="min-w-0 px-2 py-1 text-start [overflow-wrap:anywhere]">{p}</button>}
                                        <button type="button" aria-label={`${tr('Remove', 'إزالة')} ${p}`} onClick={() => setProducts(products.filter((_, n) => n !== i))} className="flex size-7 shrink-0 items-center justify-center text-carbon-500 hover:text-carbon-900"><X size={13} /></button>
                                    </li>
                                ))}</ul>
                            )}
                            <form onSubmit={addProduct} className="mt-2 flex gap-2">
                                <input dir="auto" value={adding} onChange={(e) => setAdding(e.target.value)} aria-label={tr('Another product or service', 'منتج أو خدمة أخرى')} placeholder={tr('Product or service', 'منتج أو خدمة')} className={cn(inputClass, 'h-10')} />
                                <Button type="submit" variant="secondary" disabled={!adding.trim()}>{tr('Add', 'إضافة')}</Button>
                            </form>
                        </div>
                        <label className="block space-y-1.5 text-sm font-medium text-carbon-800"><span>{tr('Terms of the offer', 'شروط العرض')}</span><TextArea dir="auto" rows={3} value={offer} onChange={(e) => setOffer(e.target.value)} placeholder={tr('Discount, length, payment, what to stress', 'الخصم والمدة والدفع وما يجب إبرازه')} className={cn(inputClass, 'py-2 font-normal leading-relaxed')} /></label>
                        <div className="space-y-1.5">
                            <label className="block space-y-1.5 text-sm font-medium text-carbon-800"><span>{tr('What the AI should know', 'ما يجب أن يعرفه الذكاء الاصطناعي')}</span><TextArea dir="auto" rows={4} value={context} onChange={(e) => setContext(e.target.value)} placeholder={tr('Priorities, objections, tone', 'الأولويات والاعتراضات والأسلوب')} className={cn(inputClass, 'py-2 font-normal leading-relaxed')} /></label>
                            <Button size="sm" variant="ghost" loading={busy === 'context'} onClick={() => void suggest()}><Sparkles size={14} />{tr('Suggest this note', 'اقترح هذه الملاحظة')}</Button>
                        </div>
                        <Button className="w-full" loading={busy === 'generate'} disabled={!products.length} onClick={generate}><Sparkles size={16} />{shown ? tr('Write a new version', 'كتابة نسخة جديدة') : tr('Write the proposal', 'كتابة العرض')}</Button>
                    </div>
                </Panel>
                {!shown ? (
                    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-carbon-200 bg-card px-6 py-16 text-center">
                        <FileText size={22} className="text-carbon-400" />
                        <p className="max-w-sm text-pretty text-body-sm text-carbon-500">{tr('Say what you offer, then let the AI write the first version. Nothing is sent until you send it.', 'اكتب ما تعرضه، ثم دع الذكاء الاصطناعي يكتب النسخة الأولى. لن يُرسل شيء حتى ترسله أنت.')}</p>
                    </div>
                ) : (
                    <div className="min-w-0 space-y-5">
                        <Panel title={<span>{tr('Version', 'النسخة')} {shown.version}</span>} sub={moment(shown.created_at)} action={sent ? <Badge tone="good">{tr('Sent', 'أُرسل')}</Badge> : <Badge>{tr('Draft', 'مسودة')}</Badge>}>
                            <p dir="auto" className="whitespace-pre-wrap text-pretty text-body-sm leading-relaxed text-carbon-800 [overflow-wrap:anywhere]">{shown.proposal_text}</p>
                            {items.length > 0 && <div className="mt-5"><Lines items={items} currency={currency} /></div>}
                            {sent && <p className="mt-4 text-xs text-carbon-500">{tr('Sent to', 'أُرسل إلى')} <span dir="ltr">{shown.recipient}</span> · {day(shown.sent_at)}</p>}
                        </Panel>
                        <Panel title={tr('Next', 'التالي')} sub={shown.requires_approval ? tr('The price is outside the usual limits, so only a manager can send it.', 'السعر خارج الحدود المعتادة، لذلك لا يرسله إلا مدير.') : tr('The price is within the usual limits.', 'السعر ضمن الحدود المعتادة.')}>
                            {!target.email && <input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} aria-label={tr('Email of the customer', 'بريد العميل')} placeholder={tr('Email of the customer', 'بريد العميل')} className={cn(inputClass, 'mb-3 h-10 sm:max-w-xs')} />}
                            <div className="flex flex-wrap gap-2">
                                <Button loading={sending} disabled={!shown.proposal_text || !recipient} onClick={() => void deliver()}>{tr('Send by email', 'إرسال بالبريد')}</Button>
                                <Button variant="secondary" loading={busy === 'quote'} disabled={!items.length || Boolean(shown.quote_id)} onClick={() => void quote()}>{shown.quote_id ? tr('Quote made', 'تم إنشاء عرض السعر') : tr('Make a quote with a link', 'إنشاء عرض سعر برابط')}</Button>
                                <Button variant="secondary" loading={busy === 'invoice'} disabled={!items.length || Boolean(shown.invoice_id)} onClick={() => void invoice()}>{shown.invoice_id ? tr('Invoice made', 'تم إنشاء الفاتورة') : tr('Create the invoice', 'إنشاء الفاتورة')}</Button>
                            </div>
                            <p className="mt-3 text-xs text-carbon-500">{tr('The invoice is a draft, and one proposal never makes two.', 'الفاتورة مسودة، والعرض الواحد لا ينشئ فاتورتين.')}</p>
                        </Panel>
                        {versions.length > 1 && (
                            <Panel title={tr('Versions', 'النسخ')}>
                                <ul className="divide-y divide-carbon-100 text-body-sm">{versions.map((v) => <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-2"><span className="tabular-nums">{tr('Version', 'النسخة')} {v.version} · {money(totalOf(v.line_items), currency)} · {moment(v.created_at)}</span>{v.id === shown.id ? <span className="text-xs text-carbon-500">{tr('Open now', 'المفتوحة الآن')}</span> : <Button size="sm" variant="ghost" onClick={() => setPicked(v.id)}>{tr('Use this one', 'استخدام هذه')}</Button>}</li>)}</ul>
                            </Panel>
                        )}
                    </div>
                )}
            </div>
        </>
    );
}
