'use client';

/** The orders of customers: what was promised, to whom, and who has to act next. */
import { Select } from '@components/Controls';
import { ArrowDownUp, Plus, Search } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import { Details, type Item, Stage, Track, usePicked } from '@components/Scene';
import { cn } from '@/lib/utils';
import { Empty, inputClass, Loading, Option, Row, useDialogs, useRun, useWords } from '../../kit';
import { useAction } from '../list';
import { orders } from '../store';
import { Pager, Table, usePageSize } from '../table';
import { OrderPage, useOrderWork } from './detail';
import { OrderForm } from './form';
import { GOODS, PAYMENT, PaymentBadge, STAGE, STATUS, StatusBadge, WORK } from './words';

const SCOPES: readonly Option[] = [['all', ['All', 'الكل']], ['physical', ['Goods', 'بضاعة']], ['service', ['Services', 'خدمات']], ['closed', ['Closed', 'مغلقة']]];
const SORTS: readonly Option[] = [['placedAt', ['Date', 'التاريخ']], ['orderNumber', ['Number', 'الرقم']], ['customer', ['Customer', 'العميل']], ['total', ['Total', 'الإجمالي']], ['status', ['Status', 'الحالة']]];

export function OrdersTab({ onStock }: { onStock: () => void }) {
    // Finance and Sales point here with ?order=…
    // Read by the router: while a link is being followed, the window still shows the old address.
    const search = useSearchParams();
    const [open, setOpen] = useState(() => search.get('order'));
    const [turn, setTurn] = useState(0);
    const changed = () => { setTurn((n) => n + 1); onStock(); };
    return (
        <>
            {open && <OrderPage key={open} id={open} onChanged={changed} onBack={() => { history.replaceState(null, '', `${window.location.pathname}#orders`); setOpen(null); }} />}
            {/* It stays behind the open order, with its search and its page. */}
            <div hidden={Boolean(open)}><List turn={turn} onOpen={setOpen} onChanged={changed} /></div>
        </>
    );
}

function List({ turn, onOpen, onChanged }: { turn: number; onOpen: (id: string) => void; onChanged: () => void }) {
    const { tr, say, label, num, money, day } = useWords();
    const dialogs = useDialogs();
    const { run, notice } = useRun();
    const work = useOrderWork((text) => { onChanged(); notice(text); });
    // A row says little; the order itself is read before it is changed.
    const read = (o: Row, then: (order: Row) => void) => void run(o.id, () => orders('order.get', { id: o.id })).then((r) => { if (r) then(r.order); });
    const [typed, setTyped] = useState('');
    const [q, setQ] = useState('');
    const [scope, setScope] = useState('all');
    const [status, setStatus] = useState('');
    const [paid, setPaid] = useState('');
    const [sort, setSort] = useState({ sort: 'placedAt', dir: 'desc' });
    const [page, setPage] = useState(1);
    const [perPage, setPerPage] = usePageSize('orders');
    useEffect(() => {
        if (typed.trim() === q) return;
        const wait = setTimeout(() => { setQ(typed.trim()); setPage(1); }, 300);
        return () => clearTimeout(wait);
    }, [typed, q]);
    const { data, error, reload } = useAction('order.list', { ...(q ? { q } : {}), ...(scope !== 'all' ? { scope } : {}), ...(status ? { status } : {}), ...(paid ? { paymentStatus: paid } : {}), ...sort, page, perPage });
    useEffect(() => { if (turn) reload(); }, [turn, reload]);
    const add = () => dialogs.open(tr('New order', 'طلب جديد'), <OrderForm onDone={(o) => { onChanged(); notice(tr(`${o.orderNumber} was placed.`, `سُجل الطلب ${o.orderNumber}.`)); }} />, true);
    const button = <Button onClick={add}><Plus size={16} />{tr('New order', 'طلب جديد')}</Button>;
    const narrowed = Boolean(q || status || paid || scope !== 'all');
    const clear = () => { setTyped(''); setQ(''); setScope('all'); setStatus(''); setPaid(''); setPage(1); };
    const pick = (set: (v: string) => void) => (e: { target: { value: string } }) => { set(e.target.value); setPage(1); };
    const k = data?.kpis;
    const orderRows: Row[] = data?.items ?? [];
    const things: Item[] = orderRows.map((o) => ({
        id: o.id, title: o.orderNumber, value: money(o.total, o.currency), owner: o.customerName, when: day(o.placedAt), status: label(PAYMENT, o.paymentStatus), note: o.contents, tone: o.status === 'cancelled' ? 'neutral' : o.paymentStatus === 'paid' ? 'good' : o.paymentStatus === 'refunded' ? 'bad' : 'warn',
        facts: [[tr('Stage', 'المرحلة'), label(STATUS, o.status)], [tr('Waits for', 'بانتظار'), o.nextStage ? label(STAGE, o.nextStage) : o.nextStatus ? label(STAGE, 'service') : null]], onOpen: () => onOpen(o.id), open: tr('Open the order', 'فتح الطلب'),
    }));
    const [item, pickOrder] = usePicked(things);
    const stops = (keys: string[]) => keys.map((key) => ({ id: key, title: label(STATUS, key), items: things.filter((_, i) => orderRows[i].status === key) }));
    const goods = orderRows.some((o) => GOODS.includes(o.status));
    const jobs = orderRows.some((o) => WORK.includes(o.status));
    const none = tr('None here.', 'لا شيء هنا.');
    const last = data ? Math.max(1, Math.ceil(data.total / data.perPage)) : 1;
    useEffect(() => { if (data && page > last) setPage(last); }, [data, page, last]);
    const box = cn(inputClass, 'h-10 w-auto max-w-44');
    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                <KpiCard accent="neutral" label={tr('Active orders', 'طلبات نشطة')} value={k && num(k.activeCount)} />
                <KpiCard accent="neutral" label={tr('Being picked', 'قيد التجميع')} value={k && num(k.pickingCount)} />
                <KpiCard accent="neutral" label={tr('Being packed', 'قيد التغليف')} value={k && num(k.packingCount)} />
                <KpiCard accent="neutral" label={tr('Shipped', 'تم الشحن')} value={k && num(k.shippedCount)} />
                {k?.unpaidTotal != null && <KpiCard accent="neutral" className="col-span-2 sm:col-span-1" label={tr('Waiting to be paid', 'بانتظار السداد')} value={<span className="text-2xl [overflow-wrap:anywhere]">{money(k.unpaidTotal, k.currency)}</span>} />}
            </div>
            <div role="tablist" aria-label={tr('Which orders', 'أي طلبات')} className="flex flex-wrap gap-2">
                {SCOPES.map(([v, w]) => <button key={v} type="button" role="tab" aria-selected={scope === v} onClick={() => { setScope(v); setPage(1); }} className={cn('rounded-full px-3.5 py-1.5 text-body-sm font-medium transition-colors', scope === v ? 'bg-carbon-900 text-carbon-0' : 'bg-carbon-100 text-carbon-600 hover:bg-carbon-200')}>{say(w)}</button>)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1 basis-48">
                    <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-carbon-400" aria-hidden />
                    <input type="search" dir="auto" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={tr('Search', 'بحث')} placeholder={tr('Order number or customer', 'رقم الطلب أو العميل')} className={cn(inputClass, 'h-10 ps-9')} />
                </div>
                <Select aria-label={tr('Status', 'الحالة')} value={status} onChange={pick(setStatus)} className={box}><option value="">{tr('Status: all', 'الحالة: الكل')}</option>{STATUS.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</Select>
                <Select aria-label={tr('Payment', 'الدفع')} value={paid} onChange={pick(setPaid)} className={box}><option value="">{tr('Payment: all', 'الدفع: الكل')}</option>{PAYMENT.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</Select>
                <Select aria-label={tr('Sort by', 'الترتيب')} value={sort.sort} onChange={(e) => { setSort((s) => ({ ...s, sort: e.target.value })); setPage(1); }} className={box}>{SORTS.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</Select>
                <Button variant="secondary" className="px-3" aria-label={sort.dir === 'desc' ? tr('Highest or newest first', 'الأعلى أو الأحدث أولًا') : tr('Lowest or oldest first', 'الأقل أو الأقدم أولًا')} title={tr('Turn the order around', 'عكس الترتيب')} onClick={() => setSort((s) => ({ ...s, dir: s.dir === 'desc' ? 'asc' : 'desc' }))}><ArrowDownUp size={16} /></Button>
                {button}
            </div>
            {!data ? <Loading error={error} reload={reload} /> : !data.items.length ? (
                <Empty text={narrowed ? tr('Nothing matches your search.', 'لا توجد نتائج مطابقة.') : tr('No orders yet. An order holds its stock from the moment it is placed.', 'لا توجد طلبات بعد. يحجز الطلب كميته من المخزون بمجرد تسجيله.')} action={narrowed ? <Button variant="secondary" size="sm" onClick={clear}>{tr('Clear the search', 'مسح البحث')}</Button> : button} />
            ) : (
                <Stage
                    id="orders" label={tr('orders on their way to the customer', 'الطلبات في طريقها إلى العميل')} panel={<Details item={item} eyebrow={tr('Order', 'الطلب')} />}
                    scene={(
                        <div className="space-y-6">
                            {goods && <Track stops={stops(GOODS)} picked={item?.id} onPick={pickOrder} none={none} />}
                            {jobs && <Track stops={stops(WORK)} picked={item?.id} onPick={pickOrder} none={none} />}
                            {orderRows.some((o) => o.status === 'cancelled') && <p className="text-xs text-carbon-500">{tr('Cancelled orders are in the list below.', 'الطلبات الملغاة في القائمة بالأسفل.')}</p>}
                        </div>
                    )}
                    list={<div className="space-y-4">
                    <Table
                        rows={data.items} name={(o) => o.orderNumber}
                        menu={(o) => [
                            { label: tr('Open', 'فتح'), act: () => onOpen(o.id) },
                            ...(o.status === 'cancelled' ? [] : [{ label: tr('Edit', 'تعديل'), act: () => read(o, work.edit) }, { label: tr('Record payment', 'تسجيل دفعة'), act: () => read(o, work.pay) }]),
                            ...(['cancelled', 'delivered', 'completed'].includes(o.status) ? [] : [{ label: tr('Cancel order', 'إلغاء الطلب'), act: () => work.cancel(o), danger: true }]),
                        ]}
                        cols={[
                            { key: 'orderNumber', label: tr('Order', 'الطلب'), cell: (o) => <button type="button" dir="ltr" onClick={() => onOpen(o.id)} className="rounded font-medium tabular-nums text-carbon-900 underline-offset-4 hover:underline">{o.orderNumber}</button> },
                            { key: 'customer', label: tr('Customer', 'العميل'), cell: (o) => <span dir="auto">{o.customerName}</span> },
                            { key: 'contents', label: tr('Items', 'البنود'), cell: (o) => <span dir="auto" className="line-clamp-2" title={o.contents}>{o.contents}</span> },
                            { key: 'payment', label: tr('Payment', 'الدفع'), cell: (o) => <PaymentBadge value={o.paymentStatus} /> },
                            { key: 'status', label: tr('Status', 'الحالة'), cell: (o) => <StatusBadge value={o.status} /> },
                            // It says who has to act. Doing it belongs to whoever holds that stage.
                            { key: 'next', label: tr('Waits for', 'بانتظار'), cell: (o: Row) => (o.nextStage ? label(STAGE, o.nextStage) : o.nextStatus ? label(STAGE, 'service') : '—') },
                            { key: 'placedAt', label: tr('Date', 'التاريخ'), cell: (o) => day(o.placedAt) },
                            { key: 'total', label: tr('Total', 'الإجمالي'), end: true, cell: (o) => money(o.total, o.currency) },
                        ]}
                    />
                    <Pager page={page} perPage={perPage} total={data.total} go={setPage} setPerPage={(n) => { setPerPage(n); setPage(1); }} />
                    </div>}
                />
            )}
        </div>
    );
}
