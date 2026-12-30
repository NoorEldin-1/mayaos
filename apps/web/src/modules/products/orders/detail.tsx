'use client';

/** One order: where it stands, who it is for, what is on it, what was paid, and everything that happened to it. */
import { Check, FileText, Pencil, Printer, Tag, Wallet } from 'lucide-react';
import { ReactNode, useState } from 'react';
import Button from '@components/UI/Button';
import { useOnScreen } from '@stores/useOnScreen';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Back, Badge, Loading, Row, useDialogs, useIsAdmin, useIsManager, useRun, useWords } from '../../kit';
import { useAction } from '../list';
import { orders, useCatalog } from '../store';
import { Code, Menu, placeOf } from '../table';
import { billed, OrderForm } from './form';
import { InvoiceForm, PaymentForm } from './money';
import { Labels, PickingList } from './print';
import { ENTRY, GOODS, METHOD, PaymentBadge, STATUS, StatusBadge, useNotes, VIA, WORK } from './words';

const INVOICE: Record<string, [string, string]> = { draft: ['Draft', 'مسودة'], sent: ['Sent', 'مرسلة'], paid: ['Paid', 'مدفوعة'], void: ['Void', 'ملغاة'] };

function Steps({ order }: { order: Row }) {
    const { tr, label, num } = useWords();
    // A line of steps through something that stopped would only confuse.
    if (order.status === 'cancelled') return <p className="rounded-xl bg-carbon-50 px-4 py-3 text-body-sm text-carbon-600">{order.cancelReason ? <>{tr('Cancelled:', 'أُلغي:')} <span dir="auto">{order.cancelReason}</span></> : tr('This order was cancelled.', 'هذا الطلب ملغي.')}</p>;
    const flow = order.kind === 'service' ? WORK : GOODS;
    const at = flow.indexOf(order.status);
    return (
        <ol aria-label={tr('Progress', 'مراحل الطلب')} className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:flex lg:justify-between">
            {flow.map((s, i) => (
                <li key={s} aria-current={i === at ? 'step' : undefined} className="flex min-w-0 items-center gap-2">
                    <span aria-hidden className={cn('grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums', i < at ? 'bg-carbon-300 text-carbon-900' : i === at ? 'bg-carbon-900 text-carbon-0' : 'bg-carbon-100 text-carbon-500')}>{i < at ? <Check size={13} /> : num(i + 1)}</span>
                    <span className={cn('min-w-0 text-xs', i === at ? 'font-semibold text-carbon-900' : 'text-carbon-500')}>{label(STATUS, s)}</span>
                </li>
            ))}
        </ol>
    );
}

/** What can be done with an order, from its page and from the list alike. */
export function useOrderWork(done: (text: string) => void) {
    const { tr } = useWords();
    const dialogs = useDialogs();
    return {
        edit: (order: Row) => dialogs.open(`${tr('Edit', 'تعديل')} ${order.orderNumber}`, <OrderForm order={order} onDone={() => done(tr(`${order.orderNumber} was saved.`, `تم حفظ ${order.orderNumber}.`))} />, true),
        pay: (order: Row) => dialogs.open(`${tr('Record payment', 'تسجيل دفعة')} · ${order.orderNumber}`, <PaymentForm order={order} onDone={() => done(tr(`Payment recorded on ${order.orderNumber}.`, `سُجلت الدفعة على ${order.orderNumber}.`))} />),
        cancel: ({ id, orderNumber: no }: Row) => dialogs.form(tr(`Cancel ${no}?`, `إلغاء ${no}؟`), {
            fields: [{ name: 'reason', label: ['Why', 'السبب'], hint: ['What it holds goes back on the shelf. This cannot be undone.', 'ترجع الكمية المحجوزة إلى الرف. لا يمكن التراجع عن ذلك.'] }],
            submit: tr('Cancel the order', 'إلغاء الطلب'), save: (body) => orders('order.cancel', { id, ...body }), onDone: () => done(tr(`${no} was cancelled.`, `أُلغي الطلب ${no}.`)),
        }),
    };
}

export function OrderPage({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
    const { tr, say, label, money, num, moment, lang } = useWords();
    const admin = useIsAdmin();
    const manager = useIsManager();
    const dialogs = useDialogs();
    const { notice } = useRun();
    const notes = useNotes();
    const { options } = useCatalog();
    const { data, error, reload } = useAction('order.get', { id });
    useOnScreen('order', id, data?.order?.orderNumber);
    const [tab, setTab] = useState<'items' | 'history'>('items');
    const done = (text: string) => { reload(); onChanged(); notice(text); };
    const work = useOrderWork(done);
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const order: Row = data.order;
    const no = order.orderNumber;
    const open = order.status !== 'cancelled';
    const cash = (n: number) => money(n, order.currency);
    const goods = order.lines.some((l: Row) => l.lineKind === 'physical');
    const place = (options.warehouses ?? []).find((w: Row) => w.id === order.warehouseId);
    const holder = order.assignments.map((a: Row) => a.holderName).join('، ');
    const left = order.totals.total - order.totals.amountPaid;
    const invoice = () => dialogs.open(`${tr('Invoice', 'فاتورة')} ${no}`, <InvoiceForm order={order} onDone={(bill) => done(tr(`${bill} created for ${no}.`, `أُنشئت الفاتورة ${bill} للطلب ${no}.`))} />);
    const labels = () => dialogs.open(`${tr('Labels', 'الملصقات')} · ${no}`, <Labels id={id} count={order.parcelCount} canChange={['picking', 'packing'].includes(order.status) || (order.status === 'packed' && manager)} onDone={() => { reload(); onChanged(); }} />, true);
    const facts: [string, ReactNode][] = [];
    if (order.customerPhone) facts.push([tr('Phone', 'الهاتف'), <a key="p" dir="ltr" className="underline underline-offset-2" href={`tel:${order.customerPhone}`}>{order.customerPhone}</a>]);
    if (order.customerEmail) facts.push([tr('Email', 'البريد'), <a key="e" dir="ltr" className="underline underline-offset-2" href={`mailto:${order.customerEmail}`}>{order.customerEmail}</a>]);
    if (order.customerAddress || goods) facts.push([tr('Delivery address', 'عنوان التوصيل'), order.customerAddress ? <span key="a" dir="auto" className="whitespace-pre-line">{order.customerAddress}</span> : <span key="a" className="text-orange-800 dark:text-orange-300">{tr('Not given. It is needed before this can ship.', 'غير مذكور. نحتاجه قبل الشحن.')}</span>]);
    if (order.invoiceNumber) facts.push([tr('Invoice', 'الفاتورة'), <span key="i" className="inline-flex flex-wrap items-center gap-2">{order.invoiceNumber}<Badge>{say(INVOICE[order.invoiceStatus] ?? ['', ''])}</Badge>{admin && <Link className="underline underline-offset-2" href={`/finance?invoice=${order.invoiceId}#invoices`}>{tr('Open in Finance', 'فتح في المالية')}</Link>}</span>]);
    if (order.paymentMethod) facts.push([tr('Payment method', 'طريقة الدفع'), label(METHOD, order.paymentMethod)]);
    if (place) facts.push([tr('Send from', 'الصرف من'), <span key="w" dir="auto">{place.code} · {place.name}</span>]);
    if (holder) facts.push([tr('With', 'مع'), <span key="h" dir="auto">{holder}</span>]);
    if (order.notes) facts.push([tr('Notes', 'ملاحظات'), <span key="n" dir="auto" className="whitespace-pre-line">{order.notes}</span>]);
    const row = 'flex justify-between gap-6';
    return (
        <>
            <Back onClick={onBack} />
            <div className="space-y-5">
                <Panel
                    title={<span className="flex flex-wrap items-center gap-2"><span dir="ltr">{no}</span><StatusBadge value={order.status} /><PaymentBadge value={order.paymentStatus} />{order.source === 'chat' && <Badge>{tr('From chat', 'من المحادثة')}</Badge>}</span>}
                    sub={<span dir="auto">{order.customerName}</span>}
                >
                    <div className="space-y-5">
                        {open && (
                            <div className="flex flex-wrap items-center gap-2">
                                <Button size="sm" onClick={() => work.pay(order)}><Wallet size={14} />{tr('Record payment', 'تسجيل دفعة')}</Button>
                                {order.invoiceable && <Button size="sm" variant="secondary" onClick={invoice}><FileText size={14} />{tr('Invoice this order', 'إنشاء فاتورة')}</Button>}
                                <Button size="sm" variant="secondary" onClick={() => work.edit(order)}><Pencil size={14} />{tr('Edit', 'تعديل')}</Button>
                                {goods && <Button size="sm" variant="secondary" onClick={() => dialogs.open(tr('Picking list', 'قائمة التجهيز'), <PickingList order={order} />, true)}><Printer size={14} />{tr('Picking list', 'قائمة التجهيز')}</Button>}
                                {(order.parcelCount > 0 || ['picking', 'packing', 'packed'].includes(order.status)) && <Button size="sm" variant="secondary" onClick={labels}><Tag size={14} />{tr('Labels', 'الملصقات')}</Button>}
                                {!['delivered', 'completed'].includes(order.status) && <Menu label={`${tr('More for', 'المزيد عن')} ${no}`} items={[{ label: tr('Cancel order', 'إلغاء الطلب'), act: () => work.cancel(order), danger: true }]} />}
                            </div>
                        )}
                        <Steps order={order} />
                        {facts.length > 0 && <dl className="grid grid-cols-1 gap-x-8 gap-y-3 text-body-sm sm:grid-cols-2">{facts.map(([name, value]) => <div key={name} className="min-w-0"><dt className="text-xs text-carbon-500">{name}</dt><dd className="mt-0.5 text-carbon-900 [overflow-wrap:anywhere]">{value}</dd></div>)}</dl>}
                        {order.conversationId && <p className="text-body-sm"><Link className="underline underline-offset-2" href={`/inbox?conversation=${order.conversationId}`}>{tr('Open the conversation', 'فتح المحادثة')}</Link></p>}
                        {order.crm && (
                            <p className="flex flex-wrap items-center gap-2 border-t border-carbon-100 pt-4 text-body-sm">
                                <Badge tone={order.crm.lifecycle === 'customer' ? 'good' : 'neutral'}>{order.crm.lifecycle === 'customer' ? tr('Customer', 'عميل') : tr('Prospect', 'عميل محتمل')}</Badge>
                                <Link className="underline underline-offset-2" href={order.crm.lifecycle !== 'customer' && order.crm.leadNumber ? `/sales?lead=${order.crm.customerId}` : `/sales?customer=${order.crm.customerId}`}>{order.crm.lifecycle !== 'customer' && order.crm.leadNumber ? tr('Open lead', 'فتح العميل المحتمل') : tr('Open in Sales', 'فتح في المبيعات')}</Link>
                            </p>
                        )}
                    </div>
                </Panel>
                <div role="tablist" aria-label={tr('Parts of the order', 'أجزاء الطلب')} className="flex gap-2">
                    {([['items', tr('Items', 'البنود')], ['history', tr('History', 'السجل')]] as const).map(([key, name]) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={cn('rounded-full px-3.5 py-1.5 text-body-sm font-medium', tab === key ? 'bg-carbon-900 text-carbon-0' : 'bg-carbon-100 text-carbon-600 hover:bg-carbon-200')}>{name}</button>)}
                </div>
                {tab === 'items' ? (
                    <Panel title={tr('Items', 'البنود')}>
                        <ul className="divide-y divide-carbon-100">
                            {order.lines.map((l: Row) => {
                                const child = Boolean(l.parentLineId);
                                const free = child && l.gross === 0;
                                return (
                                    <li key={l.id} className={cn('flex flex-wrap items-start justify-between gap-x-6 gap-y-1 py-3 text-body-sm', child && 'ps-6')}>
                                        <div className="min-w-0 flex-1 basis-48">
                                            <p dir="auto" className="font-medium text-carbon-900 [overflow-wrap:anywhere]">{child && <span aria-hidden className="text-carbon-400">↳ </span>}{l.name}</p>
                                            {l.captureText && <p dir="auto" className="text-xs italic text-carbon-600">“{l.captureText}”</p>}
                                            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-carbon-500">
                                                {l.sku && <Code>{l.sku}</Code>}
                                                {l.lineKind === 'physical' && placeOf(l.warehouseCode, l.bin) && <span>{tr('Pick from', 'من')} <Code>{placeOf(l.warehouseCode, l.bin)}</Code></span>}
                                                {l.jobStatus && <StatusBadge value={l.jobStatus} />}
                                                {l.scheduledAt && <span>{moment(l.scheduledAt)}</span>}
                                                {l.assigneeName && <span dir="auto">{l.assigneeName}</span>}
                                                {l.discount > 0 && <span>{tr('Discount', 'خصم')} {cash(l.discount)}</span>}
                                            </p>
                                        </div>
                                        <p className="shrink-0 tabular-nums text-carbon-600">{num(l.qty)} × {child && l.unitPrice === 0 ? tr('Free', 'مجانًا') : cash(l.unitPrice)}</p>
                                        <p className="min-w-20 shrink-0 text-end font-medium tabular-nums text-carbon-900">{free ? tr('Free', 'مجانًا') : cash(l.gross)}</p>
                                    </li>
                                );
                            })}
                        </ul>
                        <dl className="ms-auto mt-4 w-fit min-w-52 space-y-1 border-t border-carbon-200 pt-4 text-body-sm tabular-nums">
                            <div className={row}><dt className="text-carbon-500">{tr('Subtotal', 'المجموع')}</dt><dd>{cash(order.totals.subtotal)}</dd></div>
                            <div className={row}><dt className="text-carbon-500">{tr('Tax', 'الضريبة')} {num(order.taxRate ?? 0, 3)}%</dt><dd>{cash(order.totals.tax)}</dd></div>
                            <div className={cn(row, 'text-body font-bold text-carbon-900')}><dt>{tr('Total', 'الإجمالي')}</dt><dd>{cash(order.totals.total)}</dd></div>
                            {order.totals.amountPaid > 0 && <div className={row}><dt className="text-carbon-500">{tr('Received', 'المستلم')}</dt><dd>{cash(order.totals.amountPaid)}</dd></div>}
                            {order.totals.amountPaid > 0 && left > 0 && <div className={row}><dt className="text-carbon-500">{tr('Still owed', 'المتبقي')}</dt><dd>{cash(left)}</dd></div>}
                        </dl>
                        {order.linesLocked && open && !billed(order) && <p className="mt-4 text-xs text-carbon-500">{tr('The box is closed, so the items no longer change.', 'الطرد مغلق، فلا تتغيّر البنود.')}</p>}
                    </Panel>
                ) : (
                    <Panel title={tr('History', 'السجل')}>
                        <ol className="space-y-5 border-s border-carbon-200 ps-5">
                            {order.events.map((e: Row) => (
                                <li key={e.id} className="relative text-body-sm">
                                    <span aria-hidden className="absolute -start-[1.45rem] top-1.5 size-2 rounded-full bg-carbon-400" />
                                    <p className="flex flex-wrap items-center gap-2 font-medium text-carbon-900">{e.toStatus ? label(STATUS, e.toStatus) : label(ENTRY, e.entryType)}<Badge tone={e.via === 'override' ? 'warn' : 'neutral'}>{label(VIA, e.via)}</Badge></p>
                                    <p className="text-xs text-carbon-500"><span dir="auto">{e.userName}</span> · {moment(e.createdAt)}</p>
                                    {e.note && <p dir={lang === 'ar' ? 'rtl' : 'auto'} className="mt-0.5 text-xs text-carbon-600">{notes(e)}</p>}
                                </li>
                            ))}
                        </ol>
                    </Panel>
                )}
            </div>
        </>
    );
}
