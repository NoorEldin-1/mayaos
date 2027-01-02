'use client';

/** Buying, moving and counting stock, and what the sales say about it. */
import { askFirst } from '@components/UI/Ask';
import { NumberInput } from '@components/Controls';
import { ArrowLeftRight, ClipboardList, PackageCheck, ShoppingCart } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Bars, inputClass, isoToday, Loading, Option, post, Records, Row, Tone, useApi, useDialogs, useRun, useWords } from './kit';
import { Lines } from './lines';
import { places } from './products/store';

const STATUS: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['ai_suggested', ['Suggested', 'مقترح']], ['approved', ['Approved', 'معتمد']], ['ordered', ['Ordered', 'مطلوب من المورد']], ['received', ['Received', 'تم الاستلام']], ['cancelled', ['Cancelled', 'ملغي']]];
const TONE: Record<string, Tone> = { draft: 'neutral', ai_suggested: 'warn', approved: 'info', ordered: 'info', received: 'good', cancelled: 'bad' };

const URGENT: readonly Option[] = [['critical', ['Out of stock', 'نفد المخزون']], ['high', ['Urgent', 'عاجل']]];
/** What the autopilot or a person prepared, and nobody ordered yet. */
const IDEA = ['draft', 'ai_suggested'];
const keyOf = (i: Row): string => (i.variant_id ? `${i.product_id}:${i.variant_id}` : i.product_id);

export function Suppliers() {
    return (
        <Records
            resource="suppliers" add={['Add a supplier', 'إضافة مورد']} empty={['No suppliers yet. Add who you buy from, then choose them on each product.', 'لا يوجد موردون بعد. أضف من تشتري منهم، ثم اخترهم في كل منتج.']}
            fields={[
                { name: 'name', label: ['Name', 'الاسم'], required: true, half: true }, { name: 'contact_person', label: ['Contact person', 'مسؤول التواصل'], half: true },
                { name: 'phone', label: ['Phone', 'الهاتف'], type: 'tel', half: true }, { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', half: true }, { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea' },
            ]}
            columns={[
                { key: 'name', label: ['Name', 'الاسم'] }, { key: 'contact_person', label: ['Contact person', 'مسؤول التواصل'] },
                { key: 'phone', label: ['Phone', 'الهاتف'], render: (r) => (r.phone ? <a dir="ltr" className="underline underline-offset-2" href={`tel:${r.phone}`}>{r.phone}</a> : '—') }, { key: 'email', label: ['Email', 'البريد الإلكتروني'] },
            ]}
        />
    );
}

export function Purchases({ currency, onStock }: { currency: string; onStock: () => void }) {
    const { tr, money, label, day } = useWords();
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    const { data: suppliers } = useApi<Row>('/api/records/suppliers?all=1');
    const step = (r: Row, name: string, reload: () => void) => void run(r.id + name, () => post(`/api/stock/purchases/${r.id}/${name}`)).then(() => { reload(); onStock(); });
    const decide = (r: Row, action: 'approve' | 'reject', reload: () => void) => void run(r.id + action, () => places('purchase_order_action', { po_id: r.id, action }), action === 'approve' ? tr('Approved. Mark it as ordered when you order it.', 'تم الاعتماد. علّمه كمطلوب عندما تطلبه من المورد.') : tr('Refused.', 'تم الرفض.')).then((done) => done && reload());
    const receive = (r: Row, reload: () => void) => {
        const open = r.items.filter((i: Row) => i.received < i.quantity);
        dialogs.form(`${tr('What arrived from purchase', 'ما وصل من أمر الشراء')} #${r.number}`, {
            submit: tr('Put in stock', 'إضافة للمخزون'), initial: { items: Object.fromEntries(open.map((i: Row) => [keyOf(i), i.quantity - i.received])), expense: true },
            fields: [
                { name: 'items', label: ['Products', 'المنتجات'], type: 'custom', render: (v, set) => (
                    <ul className="space-y-2">{open.map((i: Row) => (
                        <li key={keyOf(i)} className="flex items-center justify-between gap-3 text-body-sm"><span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{i.name}<span className="block text-xs text-carbon-500">{tr(`${i.quantity - i.received} expected`, `المنتظر ${i.quantity - i.received}`)}</span></span><NumberInput min={0} max={i.quantity - i.received} step={1} aria-label={`${tr('Arrived', 'وصل')} ${i.name}`} value={v[keyOf(i)]} onChange={(e) => set({ ...v, [keyOf(i)]: e.target.value })} className={cn(inputClass, 'h-10 w-24 shrink-0')} /></li>
                    ))}</ul>
                ) },
                { name: 'expense', label: ['Write its cost in the expenses', 'تسجيل تكلفته في المصروفات'], type: 'switch' },
            ],
            save: (body) => post(`/api/stock/purchases/${r.id}/receive`, { expense: body.expense ?? false, items: Object.entries(body.items as Row).map(([key, quantity]) => ({ ...unit(key), quantity: Number(quantity) })) }),
            onDone: () => { reload(); onStock(); },
        });
    };
    return (
        <Records
            resource="purchases" add={['New purchase', 'أمر شراء جديد']}
            fields={[
                { name: 'supplier_id', label: ['Supplier', 'المورد'], type: 'ref', from: 'suppliers', half: true }, { name: 'warehouse_id', label: ['Warehouse', 'المستودع'], type: 'ref', from: 'warehouses', half: true },
                { name: 'items', label: ['Products', 'المنتجات'], type: 'custom', big: true, render: (v, set) => <Lines cost value={v} onChange={set} /> },
                { name: 'expected_on', label: ['Expected on', 'موعد الوصول'], type: 'date' }, { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 },
            ]}
            empty={['No purchases yet. Order from a supplier here; receiving it fills the stock and writes the cost.', 'لا توجد أوامر شراء بعد. اطلب من المورد هنا، واستلام الطلب يزيد المخزون ويسجل التكلفة.']}
            filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATUS }]} canEdit={(r) => IDEA.includes(r.status)} canDelete={(r) => r.status === 'draft'}
            columns={[
                { key: 'number', label: ['Purchase', 'أمر الشراء'], render: (r) => `#${r.number}` },
                { key: 'supplier_id', label: ['Supplier', 'المورد'], render: (r) => <span dir="auto">{suppliers?.data.find((s: Row) => s.id === r.supplier_id)?.name ?? '—'}</span> },
                { key: 'items', label: ['Products', 'المنتجات'], render: (r) => <span dir="auto">{r.items.map((i: Row) => `${i.received && i.received < i.quantity ? `${i.received}/` : ''}${i.quantity} × ${i.name}`).join('، ')}</span> },
                { key: 'status', label: ['Status', 'الحالة'], render: (r) => (r.status === 'ordered' && r.expected_on && r.expected_on.slice(0, 10) < isoToday() ? <Badge tone="warn">{tr('Late', 'متأخر')}</Badge> : <span className="inline-flex flex-wrap gap-1"><Badge tone={TONE[r.status]}>{label(STATUS, r.status)}</Badge>{['ai_suggested', 'approved'].includes(r.status) && URGENT.some(([u]) => u === r.urgency) && <Badge tone="bad">{label(URGENT, r.urgency)}</Badge>}</span>) },
                { key: 'expected_on', label: ['Expected on', 'موعد الوصول'], render: (r) => day(r.expected_on) },
                { key: 'total', label: ['Total', 'الإجمالي'], end: true, render: (r) => money(r.total, currency) },
            ]}
            actions={(r, reload) => (
                <>
                    {r.status === 'ai_suggested' && <Button size="sm" loading={busy === `${r.id}approve`} onClick={() => decide(r, 'approve', reload)}>{tr('Approve', 'اعتماد')}</Button>}
                    {['ai_suggested', 'approved'].includes(r.status) && <Button size="sm" variant="ghost" loading={busy === `${r.id}reject`} onClick={() => void askFirst({ title: tr(`Refuse purchase #${r.number}?`, `رفض أمر الشراء #${r.number}؟`), text: tr('It leaves the list of what to buy. The products stay low until somebody orders them.', 'يخرج من قائمة المشتريات، وتبقى المنتجات ناقصة حتى يطلبها أحد.'), action: tr('Refuse', 'رفض') }).then((yes) => (yes ? decide(r, 'reject', reload) : undefined))}>{tr('Refuse', 'رفض')}</Button>}
                    {['draft', 'approved'].includes(r.status) && <Button size="sm" loading={busy === `${r.id}order`} onClick={() => step(r, 'order', reload)}>{tr('Mark as ordered', 'تم الطلب')}</Button>}
                    {r.status === 'ordered' && <Button size="sm" onClick={() => receive(r, reload)}><PackageCheck size={14} />{tr('Receive', 'استلام')}</Button>}
                    {r.status === 'ordered' && <Button size="sm" variant="ghost" loading={busy === `${r.id}close`} onClick={() => void askFirst({ title: tr(`Close purchase #${r.number}?`, `إغلاق أمر الشراء #${r.number}؟`), text: tr('What has not arrived is no longer expected, and cannot be received on this purchase.', 'ما لم يصل لن يكون منتظرًا، ولا يمكن استلامه على هذا الأمر.'), action: tr('Close it', 'إغلاق') }).then((yes) => (yes ? step(r, 'close', reload) : undefined))}>{tr('Close', 'إغلاق')}</Button>}
                </>
            )}
        />
    );
}

/** "product:variation", as the lists of stock name it, back into its two parts. */
export const unit = (key: string) => { const [product_id, variant_id] = key.split(':'); return { product_id, ...(variant_id ? { variant_id } : {}) }; };

/** Buttons beside "Stock in or out": between warehouses, and the count of a shelf. */
export function StockTools({ goods, places, at, onDone }: { goods: Row[]; places: Row[]; at: (product: string, warehouse: string) => number; onDone: () => void }) {
    const { tr } = useWords();
    const dialogs = useDialogs();
    const { notice } = useRun();
    const names = (rows: Row[]) => rows.map((r) => [r.id, [r.name, r.name]] as const);
    const transfer = () =>
        dialogs.form(tr('Move between warehouses', 'نقل بين المستودعات'), {
            initial: { to: places[1]?.id },
            fields: [
                { name: 'product_id', label: ['Product', 'المنتج'], type: 'select', options: names(goods) },
                { name: 'from', label: ['From', 'من'], type: 'select', options: names(places), half: true }, { name: 'to', label: ['To', 'إلى'], type: 'select', options: names(places), half: true },
                { name: 'quantity', label: ['Quantity', 'الكمية'], type: 'number', step: '1', required: true }, { name: 'note', label: ['Note', 'ملاحظة'] },
            ],
            save: (body) => post('/api/stock/transfer', { ...body, ...unit(body.product_id) }), onDone,
        });
    const count = () =>
        dialogs.form(tr('Count the shelf', 'جرد المستودع'), {
            submit: tr('Save the count', 'حفظ الجرد'), initial: { counts: {} },
            fields: [
                { name: 'warehouse_id', label: ['Warehouse', 'المستودع'], type: 'select', options: names(places) },
                { name: 'counts', label: ['What you counted', 'ما عددته'], type: 'custom', render: (v, set, all) => (
                    <ul className="max-h-80 space-y-2 overflow-y-auto">{goods.map((g) => <li key={g.id} className="flex items-center justify-between gap-3 text-body-sm"><span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{g.name}<span className="block text-xs text-carbon-500">{tr(`${at(g.id, all.warehouse_id)} in the books`, `المسجل ${at(g.id, all.warehouse_id)}`)}</span></span><NumberInput min={0} step={1} aria-label={`${tr('Counted', 'العدد')} ${g.name}`} value={v[g.id] ?? ''} onChange={(e) => set({ ...v, [g.id]: e.target.value })} className={cn(inputClass, 'h-10 w-24 shrink-0')} /></li>)}</ul>
                ) },
            ],
            save: (body) => post<Row>('/api/stock/count', { warehouse_id: body.warehouse_id, counts: Object.entries(body.counts as Row).filter(([, n]) => n !== '').map(([product_id, n]) => ({ ...unit(product_id), counted: Number(n) })) }),
            onDone: (r: Row) => { notice(r.changed ? tr(`Counted ${r.counted}. ${r.missing} missing, ${r.extra} extra.`, `تم جرد ${r.counted}. الناقص ${r.missing} والزائد ${r.extra}.`) : tr('The shelf matches the books.', 'المستودع مطابق للمسجل.')); onDone(); },
        });
    if (!places.length) return null;
    return (
        <>
            {places.length > 1 && <Button variant="secondary" onClick={transfer}><ArrowLeftRight size={16} />{tr('Move between warehouses', 'نقل بين المستودعات')}</Button>}
            <Button variant="secondary" onClick={count}><ClipboardList size={16} />{tr('Count the shelf', 'جرد المستودع')}</Button>
        </>
    );
}

export function Insights({ go }: { go: (tab: string) => void }) {
    const { tr, money, num } = useWords();
    const { data, error, reload } = useApi<Row>('/api/stock/insights');
    const { busy, run } = useRun();
    const [wanted, setWanted] = useState<Record<string, string>>({});
    if (!data) return <Loading error={error} reload={reload} />;
    const amount = (r: Row) => Math.floor(Number(wanted[r.id] ?? r.quantity)) || 0;
    const items = data.reorder.map((r: Row) => ({ ...unit(r.id), quantity: amount(r) })).filter((i: Row) => i.quantity > 0);
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <KpiCard accent="neutral" label={tr('Value of the stock', 'قيمة المخزون')} value={money(data.stock_value, data.currency)} hint={tr('By cost', 'حسب التكلفة')} />
                <KpiCard accent="neutral" label={tr('Products to order now', 'منتجات يجب طلبها الآن')} value={num(data.reorder.length)} />
            </div>
            <Panel
                title={tr('Order before it runs out', 'اطلبها قبل أن تنفد')} sub={tr('From what was sold in the last 30 days, enough for the next 30.', 'حسب مبيعات آخر 30 يومًا، وتكفي 30 يومًا قادمة.')} bodyClassName="relative overflow-x-auto p-5"
                action={items.length > 0 && <Button size="sm" loading={busy === 'reorder'} onClick={() => void run('reorder', () => post<Row>('/api/stock/reorder', { items }), tr('Draft purchases are ready.', 'أوامر الشراء جاهزة كمسودات.')).then((r) => r && go('purchases'))}><ShoppingCart size={14} />{tr('Make purchases', 'إنشاء أوامر شراء')}</Button>}
            >
                {!data.reorder.length ? <p className="text-body-sm text-carbon-500">{tr('Nothing is about to run out.', 'لا يوجد ما يوشك على النفاد.')}</p> : (
                    <table className="w-full text-body-sm tabular-nums">
                        <thead><tr className="text-xs text-carbon-500"><th scope="col" className="pb-2 text-start font-medium">{tr('Product', 'المنتج')}</th><th scope="col" className="px-2 pb-2 text-end font-medium">{tr('In stock', 'المتاح')}</th><th scope="col" className="px-2 pb-2 text-end font-medium">{tr('Sold in 30 days', 'المباع في 30 يومًا')}</th><th scope="col" className="px-2 pb-2 text-end font-medium">{tr('Days left', 'يكفي أيام')}</th><th scope="col" className="pb-2 text-end font-medium">{tr('Order', 'اطلب')}</th></tr></thead>
                        <tbody>{data.reorder.map((r: Row) => <tr key={r.id} className="border-t border-carbon-100"><th scope="row" className="min-w-32 max-w-60 py-2 text-start font-medium"><span dir="auto" className="[overflow-wrap:anywhere]">{r.name}</span>{r.supplier && <span dir="auto" className="block text-xs font-normal text-carbon-500">{r.supplier}</span>}</th><td className="px-2 py-2 text-end">{num(r.stock)}{r.incoming > 0 && <span className="text-carbon-500"> +{num(r.incoming)}</span>}</td><td className="px-2 py-2 text-end">{num(r.sold_month)}</td><td className="px-2 py-2 text-end">{r.days_left === null ? '—' : num(r.days_left)}</td><td className="py-2 text-end"><NumberInput min={0} step={1} aria-label={`${tr('Order', 'اطلب')} ${r.name}`} value={wanted[r.id] ?? r.quantity} onChange={(e) => setWanted((w) => ({ ...w, [r.id]: e.target.value }))} className={cn(inputClass, 'ms-auto h-9 w-20 text-end')} /></td></tr>)}</tbody>
                    </table>
                )}
            </Panel>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('Best sellers, last 90 days', 'الأكثر مبيعًا، آخر 90 يومًا')}><Bars rows={data.best.map((b: Row) => ({ name: b.name, value: b.revenue, text: `${money(b.revenue, data.currency)}${b.profit === null ? '' : ` · ${tr('profit', 'ربح')} ${money(b.profit, data.currency)}`}` }))} empty={tr('Confirmed orders appear here.', 'تظهر هنا الطلبات المؤكدة.')} /></Panel>
                <Panel title={tr('Standing still', 'مخزون راكد')} sub={tr('In stock, and not sold for 90 days.', 'متاح ولم يُبع منذ 90 يومًا.')}>{data.still.length ? <ul className="divide-y divide-carbon-100 text-body-sm">{data.still.map((s: Row) => <li key={s.id} className="flex justify-between gap-3 py-2"><span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{s.name}</span><span className="shrink-0 tabular-nums text-carbon-600">{num(s.stock)} · {money(s.value, data.currency)}</span></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('Everything moves.', 'كل المنتجات تتحرك.')}</p>}</Panel>
            </div>
        </div>
    );
}
