'use client';

/** Every item with its stock: in, out, moved, corrected and set aside. */
import { Select } from '@components/Controls';
import { CalendarClock, PackagePlus, Search } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { Badge, Empty, Field, inputClass, Loading, Option, Row, Tone, useDialogs, useRun, useWords } from '../kit';
import { useAction } from '../products/list';
import { PlaceFields } from '../products/stock';
import { places, useCatalog } from '../products/store';
import { Code, Pager, placeOf, StockBadge, Table, usePageSize } from '../products/table';
import { useFieldWords } from '../products/words';

const STATUSES = ['in_stock', 'low_stock', 'out_of_stock', 'quarantine', 'discontinued'];
const SEVERITY: readonly (readonly [string, Option[1], Tone])[] = [['expired', ['Expired', 'منتهي'], 'bad'], ['critical', ['Within 2 days', 'خلال يومين'], 'bad'], ['warning', ['Soon', 'قريبًا'], 'warn']];
type Place = { warehouse: string; bin: string };

const place = (optional: boolean): Field => ({
    name: 'place', label: ['Where it lies', 'مكان الصنف'], type: 'custom',
    render: (v: Place | '', set) => <div className="grid grid-cols-1 gap-4 sm:grid-cols-2"><PlaceFields optional={optional} warehouse={v ? v.warehouse : ''} bin={v ? v.bin : ''} onChange={(warehouse, bin) => set({ warehouse, bin })} /></div>,
});
const whole = (name: string, label: Field['label'], required = false): Field => ({ name, label, type: 'number', step: '1', half: true, required });
/** What is written about an item, besides its number and its place. */
const ABOUT: Field[] = [
    { name: 'unit_cost', label: ['Unit cost', 'تكلفة الوحدة'], type: 'number', half: true }, { name: 'unit_price', label: ['Selling price', 'سعر البيع'], type: 'number', half: true },
    whole('reorder_point', ['Buy again at', 'اطلب عند']), { ...whole('reorder_quantity', ['How many to buy', 'كمية الطلب']), hint: ['The autopilot orders this many.', 'يطلب الطيار الآلي هذه الكمية.'] },
    { name: 'batch_number', label: ['Batch number', 'رقم التشغيلة'], half: true }, { name: 'expiry_date', label: ['Expires on', 'تاريخ الانتهاء'], type: 'date', half: true },
];

export function useItemForms(onDone: () => void) {
    const { tr } = useWords();
    const dialogs = useDialogs();
    const { notice, run } = useRun();
    const { load } = useCatalog();
    const done = (text: string) => { onDone(); void load('options'); notice(text); };
    const flow = (item: Row, out: boolean) =>
        dialogs.form(`${out ? tr('Send out', 'صرف') : tr('Receive', 'استلام')} · ${item.name}`, {
            submit: out ? tr('Send out', 'صرف') : tr('Put in stock', 'إضافة للمخزون'),
            fields: [
                { ...whole('amount', ['Quantity', 'الكمية'], true), half: false, hint: out ? [`${Math.max(0, item.quantity - item.reserved_quantity)} free to send`, `المتاح للصرف ${Math.max(0, item.quantity - item.reserved_quantity)}`] : undefined }, { name: 'reason', label: ['Note', 'ملاحظة'] },
            ],
            save: (body) => places(out ? 'ship' : 'receive', { ...body, item_id: item.item_id }),
            // Less may have left than was asked: orders hold the rest.
            onDone: (r: Row) => done(out ? tr(`${r.moved} went out, ${r.quantity} left.`, `خرج ${r.moved} وتبقى ${r.quantity}.`) : tr(`${r.moved} came in, ${r.quantity} in stock.`, `دخل ${r.moved} والرصيد ${r.quantity}.`)),
        });
    return {
        receive: (item: Row) => flow(item, false), ship: (item: Row) => flow(item, true),
        create: () =>
            dialogs.form(tr('New item', 'صنف جديد'), {
                initial: { quantity: 0, reorder_point: 10, reorder_quantity: 50 },
                fields: [
                    { name: 'product_name', label: ['Name', 'الاسم'], required: true, half: true }, { name: 'sku', label: ['Code (SKU)', 'الكود (SKU)'], required: true, half: true },
                    whole('quantity', ['Quantity', 'الكمية']), { name: 'category', label: ['Category', 'التصنيف'], half: true }, ...ABOUT, place(true),
                ],
                save: ({ place: at, ...body }) => places('create_item', { ...body, warehouse_id: at?.warehouse || null, bin_id: at?.bin || null }), onDone: () => done(tr('The item is in stock and in your products.', 'أُضيف الصنف إلى المخزون والمنتجات.')),
            }),
        edit: (item: Row) =>
            dialogs.form(`${tr('Edit', 'تعديل')} · ${item.name}`, {
                keepEmpty: true, initial: item,
                fields: [
                    ...(item.variant_id ? [] : [{ name: 'product_name', label: ['Name', 'الاسم'], required: true, half: true } as Field, { name: 'category', label: ['Category', 'التصنيف'], half: true } as Field]),
                    whole('quantity', ['Quantity', 'الكمية'], true), { name: 'reason', label: ['Why it changed', 'سبب التغيير'], half: true, when: (all) => Number(all.quantity) !== item.quantity }, ...ABOUT,
                ],
                save: (body) => places('inventory_update', { ...body, item_id: item.item_id }), onDone: () => done(tr('Saved.', 'تم الحفظ.')),
            }),
        move: (item: Row) =>
            dialogs.form(`${tr('Move', 'نقل')} · ${item.name}`, {
                submit: tr('Move', 'نقل'), initial: { quantity: item.quantity },
                fields: [{ ...whole('quantity', ['Quantity', 'الكمية'], true), half: false, hint: ['A part leaves the rest where it is.', 'نقل جزء يترك الباقي في مكانه.'] }, place(false), { name: 'reason', label: ['Note', 'ملاحظة'] }],
                save: ({ place: to, ...body }) => places('stock_transfer', { ...body, item_id: item.item_id, destination_warehouse_id: to?.warehouse || null, destination_bin_id: to?.bin || null }), onDone: () => done(tr('Moved.', 'تم النقل.')),
            }),
        aside: (item: Row, quarantine: boolean) =>
            void run(item.item_id, () => places('inventory_update', { item_id: item.item_id, quarantine })).then((r) => r && done(quarantine ? tr('Set aside.', 'تم عزل الصنف.') : tr('Back on the shelf.', 'عاد الصنف إلى الرف.'))),
    };
}

/** What expired or soon will, asked on a press. */
function Expiry() {
    const { tr, day, num, say } = useWords();
    const { data, error, reload } = useAction('expiry_scan', {});
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.count) return <p className="text-body-sm text-carbon-600">{tr('Nothing expires soon.', 'لا يوجد ما تقترب صلاحيته من الانتهاء.')}</p>;
    return (
        <div className="space-y-3">
            {data.quarantined > 0 && <p className="text-body-sm text-carbon-600">{tr(`${num(data.quarantined)} expired items were set aside.`, `تم عزل ${num(data.quarantined)} من الأصناف المنتهية.`)}</p>}
            <ul className="divide-y divide-carbon-100">{data.expiring.map((e: Row) => {
                const [, text, tone] = SEVERITY.find(([s]) => s === e.severity)!;
                return <li key={e.item_id} className="flex items-center justify-between gap-3 py-2.5 text-body-sm"><span className="min-w-0"><span dir="auto" className="block font-medium [overflow-wrap:anywhere]">{e.name}</span><span className="text-xs text-carbon-500">{day(e.expiry_date)} · {tr(`${num(e.quantity)} pieces`, `${num(e.quantity)} قطعة`)}</span></span><Badge tone={tone}>{say(text)}</Badge></li>;
            })}</ul>
        </div>
    );
}

export function Items() {
    const { tr, num, day } = useWords();
    const { own } = useFieldWords();
    const { options } = useCatalog();
    const dialogs = useDialogs();
    const [q, setQ] = useState('');
    const [status, setStatus] = useState('');
    const [warehouse, setWarehouse] = useState('');
    const [page, setPage] = useState(1);
    const [size, setSize] = usePageSize('warehouse');
    const { data, error, reload } = useAction('inventory_list', { search: q.trim() || null, status: status || null, warehouse_id: warehouse || null, page, per_page: size });
    const forms = useItemForms(reload);
    const first = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
    const select = cn(inputClass, 'h-10 w-auto max-w-full');
    const asked = q || status || warehouse;
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-48 flex-1">
                    <Search size={16} className="pointer-events-none absolute inset-y-0 start-3 my-auto text-carbon-400" />
                    <input type="search" aria-label={tr('Search by name or code', 'ابحث بالاسم أو الكود')} placeholder={tr('Search by name or code', 'ابحث بالاسم أو الكود')} value={q} onChange={(e) => first(setQ)(e.target.value)} className={cn(inputClass, 'h-10 ps-9')} />
                </div>
                <Select aria-label={tr('State', 'الحالة')} value={status} onChange={(e) => first(setStatus)(e.target.value)} className={select}><option value="">{tr('Any state', 'كل الحالات')}</option>{STATUSES.map((s) => <option key={s} value={s}>{own('stockStatus', s)}</option>)}</Select>
                <Select aria-label={tr('Warehouse', 'المستودع')} value={warehouse} onChange={(e) => first(setWarehouse)(e.target.value)} className={select}><option value="">{tr('Any warehouse', 'كل المستودعات')}</option>{(options.warehouses ?? []).map((w: Row) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>
                <Button variant="secondary" onClick={() => { dialogs.open(tr('What expires', 'ما تنتهي صلاحيته'), <Expiry />); }}><CalendarClock size={16} />{tr('Check expiry', 'فحص الصلاحية')}</Button>
                <Button onClick={forms.create}><PackagePlus size={16} />{tr('New item', 'صنف جديد')}</Button>
            </div>
            {!data ? <Loading error={error} reload={reload} /> : !data.items.length ? <Empty text={asked ? tr('Nothing matches.', 'لا توجد نتائج.') : tr('Nothing is kept here yet.', 'لا توجد أصناف هنا بعد.')} /> : (
                <>
                    <Table
                        rows={data.items} idOf={(i) => i.item_id} name={(i) => i.name}
                        cols={[
                            { key: 'name', label: tr('Item', 'الصنف'), cell: (i) => <span className="block min-w-0"><span dir="auto" className="block font-medium text-carbon-900 [overflow-wrap:anywhere]">{i.name}</span><Code>{i.sku}</Code></span> },
                            { key: 'quantity', label: tr('In stock', 'المتاح'), end: true, cell: (i) => <span><b className="font-semibold text-carbon-900">{num(i.quantity)}</b>{i.reserved_quantity > 0 && <span className="block text-xs text-carbon-500">{tr(`${num(i.reserved_quantity)} held by orders`, `${num(i.reserved_quantity)} محجوز لطلبات`)}</span>}</span> },
                            { key: 'status', label: tr('State', 'الحالة'), cell: (i) => <StockBadge value={i.status} /> },
                            { key: 'place', label: tr('Place', 'المكان'), cell: (i) => <span dir="auto">{placeOf(i.warehouse, i.bin) || '—'}</span> },
                            { key: 'days', label: tr('Lasts', 'يكفي'), end: true, cell: (i) => (i.days_of_stock === null ? '—' : tr(`${num(i.days_of_stock)} days`, `${num(i.days_of_stock)} يومًا`)) },
                            { key: 'expiry', label: tr('Expires', 'ينتهي'), cell: (i) => (i.expiry_date ? day(i.expiry_date) : '—') },
                        ]}
                        menu={(i) => [
                            { label: tr('Receive', 'استلام'), act: () => forms.receive(i) }, { label: tr('Send out', 'صرف'), act: () => forms.ship(i), off: i.quantity - i.reserved_quantity <= 0 }, { label: tr('Move', 'نقل'), act: () => forms.move(i), off: i.quantity <= 0 },
                            { label: tr('Edit', 'تعديل'), act: () => forms.edit({ ...i, product_name: i.name }) },
                            ...(i.status === 'discontinued' ? [] : [i.status === 'quarantine' ? { label: tr('Put back', 'إعادة للرف'), act: () => forms.aside(i, false) } : { label: tr('Set aside', 'عزل'), act: () => forms.aside(i, true) }]),
                        ]}
                    />
                    <Pager page={page} perPage={size} total={data.total} go={setPage} setPerPage={(n) => { setSize(n); setPage(1); }} />
                </>
            )}
        </div>
    );
}
