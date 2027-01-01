'use client';

/** Goods on their way in or out. The stock changes when a shipment is completed. */
import { NumberInput, Select } from '@components/Controls';
import { Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { Badge, Empty, Field, inputClass, isoToday, Loading, Option, Row, Tone, useDialogs, useRun, useWords } from '../kit';
import { useAction } from '../products/list';
import { places } from '../products/store';
import { Pager, Table } from '../products/table';

const TYPE: readonly Option[] = [['inbound', ['Coming in', 'واردة']], ['outbound', ['Going out', 'صادرة']]];
const STATUS: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['pending', ['Waiting', 'بانتظار الشحن']], ['in_transit', ['On the way', 'في الطريق']], ['arrived', ['Arrived', 'وصلت']], ['processing', ['Being checked', 'قيد الفحص']], ['completed', ['Completed', 'مكتملة']], ['cancelled', ['Cancelled', 'ملغاة']]];
const TONE: Record<string, Tone> = { draft: 'neutral', pending: 'warn', in_transit: 'info', arrived: 'info', processing: 'info', completed: 'good', cancelled: 'bad' };
/** What the button says that takes it there. */
const STEP: readonly Option[] = [['pending', ['Confirm', 'تأكيد']], ['in_transit', ['Mark as sent', 'تم الإرسال']], ['arrived', ['Mark as arrived', 'وصلت']], ['processing', ['Start checking', 'بدء الفحص']], ['completed', ['Complete', 'إكمال']]];
const OPEN = (s: string) => !['completed', 'cancelled'].includes(s);

/** Items by their code, with the ones that match offered while typing. */
function Goods({ value, onChange }: { value: Row[] | ''; onChange: (rows: Row[]) => void }) {
    const { tr } = useWords();
    const list = useId();
    const [q, setQ] = useState('');
    const { data } = useAction('inventory_list', { search: q.trim() || null, per_page: 50 });
    const blank = { sku: '', quantity: 1 };
    const rows = value && value.length ? value : [blank];
    const set = (i: number, change: Row) => onChange(rows.map((r, n) => (n === i ? { ...r, ...change } : r)));
    return (
        <div className="space-y-2">
            <datalist id={list}>{(data?.items ?? []).map((i: Row) => <option key={i.item_id} value={i.sku}>{i.name}</option>)}</datalist>
            {rows.map((r, i) => (
                <div key={i} className="flex items-center gap-2">
                    <input required list={list} dir="auto" aria-label={tr('Item code', 'كود الصنف')} placeholder={tr('Item code', 'كود الصنف')} value={r.sku} onChange={(e) => { setQ(e.target.value); set(i, { sku: e.target.value }); }} className={cn(inputClass, 'h-10 flex-1')} />
                    <NumberInput required min={1} step={1} aria-label={tr('Quantity', 'الكمية')} value={r.quantity} onChange={(e) => set(i, { quantity: e.target.value })} className={cn(inputClass, 'h-10 w-20')} />
                    <Button type="button" variant="ghost" className="px-2.5" disabled={rows.length === 1} aria-label={tr('Remove line', 'حذف البند')} onClick={() => onChange(rows.filter((_, n) => n !== i))}><Trash2 size={16} /></Button>
                </div>
            ))}
            <Button type="button" variant="secondary" size="sm" onClick={() => onChange([...rows, blank])}><Plus size={14} />{tr('Add a line', 'إضافة بند')}</Button>
        </div>
    );
}

export function Shipments() {
    const { tr, say, label, num, day } = useWords();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const [type, setType] = useState('');
    const [status, setStatus] = useState('');
    const [page, setPage] = useState(1);
    const { data, error, reload } = useAction('shipment_list', { type: type || null, status: status || null, page, per_page: 20 });
    const form = (s?: Row) => {
        const fields: Field[] = [
            { name: 'type', label: ['Direction', 'الاتجاه'], type: 'select', options: TYPE, half: true }, { name: 'warehouse_id', label: ['Warehouse', 'المستودع'], type: 'ref', from: 'warehouses', half: true },
            ...(s ? [] : [{ name: 'items', label: ['Items', 'الأصناف'], type: 'custom', render: (v, set) => <Goods value={v} onChange={set} /> } as Field]),
            { name: 'carrier', label: ['Carrier', 'شركة الشحن'], half: true }, { name: 'tracking_number', label: ['Tracking number', 'رقم التتبع'], half: true },
            { name: 'expected_date', label: ['Expected on', 'موعد الوصول'], type: 'date', half: true }, { name: 'shipping_cost', label: ['Shipping cost', 'تكلفة الشحن'], type: 'number', half: true, hint: ['Written in the expenses when it is completed.', 'تُسجل في المصروفات عند الإكمال.'] },
            { name: 'customer_id', label: ['Customer', 'العميل'], type: 'ref', from: 'contacts' }, { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 },
        ];
        dialogs.form(s ? `${tr('Shipment', 'الشحنة')} #${s.number}` : tr('New shipment', 'شحنة جديدة'), { fields, initial: s, keepEmpty: Boolean(s), save: (body) => places('shipment_upsert', { ...body, shipment_id: s?.shipment_id }), onDone: reload });
    };
    const move = (s: Row, new_status: string) => run(s.shipment_id, () => places('shipment_status', { shipment_id: s.shipment_id, new_status }), `#${s.number}: ${label(STATUS, new_status)}`).then((r) => { if (r) reload(); });
    const select = cn(inputClass, 'h-10 w-auto');
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <Select aria-label={tr('Direction', 'الاتجاه')} value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} className={select}><option value="">{tr('In and out', 'الكل')}</option>{TYPE.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</Select>
                <Select aria-label={tr('State', 'الحالة')} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={select}><option value="">{tr('Any state', 'كل الحالات')}</option>{STATUS.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</Select>
                <Button className="ms-auto" onClick={() => form()}><Plus size={16} />{tr('New shipment', 'شحنة جديدة')}</Button>
            </div>
            {!data ? <Loading error={error} reload={reload} /> : !data.shipments.length ? <Empty text={type || status ? tr('Nothing matches.', 'لا توجد نتائج.') : tr('No shipments yet. Follow goods on their way in or out here.', 'لا توجد شحنات بعد. تابع هنا البضاعة الواردة والصادرة.')} /> : (
                <>
                    <Table
                        rows={data.shipments} idOf={(s) => s.shipment_id} name={(s) => `#${s.number}`}
                        cols={[
                            { key: 'number', label: tr('Shipment', 'الشحنة'), cell: (s) => <span className="block"><span className="font-medium text-carbon-900">#{s.number}</span> <span>{label(TYPE, s.type)}</span>{(s.carrier || s.tracking_number) && <span dir="auto" className="block text-xs text-carbon-500 [overflow-wrap:anywhere]">{[s.carrier, s.tracking_number].filter(Boolean).join(' · ')}</span>}</span> },
                            { key: 'items', label: tr('Items', 'الأصناف'), cell: (s) => <span dir="auto">{s.items.map((i: Row) => `${s.status === 'completed' && i.received_quantity < i.quantity ? `${num(i.received_quantity)}/` : ''}${num(i.quantity)} × ${i.name ?? tr('Deleted item', 'صنف محذوف')}`).join('، ') || '—'}</span> },
                            { key: 'place', label: tr('Warehouse', 'المستودع'), cell: (s) => <span dir="auto">{s.warehouse ?? '—'}</span> },
                            { key: 'status', label: tr('State', 'الحالة'), cell: (s) => <span className="inline-flex flex-wrap gap-1"><Badge tone={TONE[s.status]}>{label(STATUS, s.status)}</Badge>{OPEN(s.status) && s.status !== 'arrived' && s.status !== 'processing' && s.expected_date && s.expected_date < isoToday() && <Badge tone="warn">{tr('Late', 'متأخرة')}</Badge>}</span> },
                            { key: 'expected', label: tr('Expected on', 'موعد الوصول'), cell: (s) => (s.expected_date ? day(s.expected_date) : '—') },
                            { key: 'next', label: tr('Next step', 'الخطوة التالية'), cell: (s) => (s.next.length ? <Button size="sm" variant="secondary" loading={busy === s.shipment_id} onClick={() => void move(s, s.next[0])}>{label(STEP, s.next[0])}</Button> : '—') },
                        ]}
                        menu={(s) => (OPEN(s.status) ? [
                            { label: tr('Edit', 'تعديل'), act: () => form(s) },
                            { label: tr('Cancel shipment', 'إلغاء الشحنة'), danger: true, act: () => dialogs.confirm(`${tr('Cancel shipment', 'إلغاء الشحنة')} #${s.number}`, tr('It stays in the list, and the stock does not change.', 'تبقى في القائمة ولا يتغير المخزون.'), tr('Cancel shipment', 'إلغاء الشحنة'), () => places('shipment_status', { shipment_id: s.shipment_id, new_status: 'cancelled' }), reload) },
                        ] : [])}
                    />
                    <Pager page={page} perPage={20} total={data.total} go={setPage} />
                </>
            )}
        </div>
    );
}
