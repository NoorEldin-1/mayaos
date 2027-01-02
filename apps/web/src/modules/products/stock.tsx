'use client';

/** Where goods lie, how many there are, and everything that ever moved. */
import { Check, Select } from '@components/Controls';
import { ArrowRight, PackagePlus } from 'lucide-react';
import { FormEvent, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { useModalStore } from '@stores/useModalStore';
import { useToastStore } from '@stores/useToastStore';
import { Badge, Empty, FieldBox, inputClass, Loading, Option, post, Row, useApi, useDialogs, useIsAdmin, useWords, Words } from '../kit';
import { messageOf } from '../messages';
import { StockTools, unit } from '../purchasing';
import { useAction } from './list';
import { catalog, useCatalog } from './store';
import { Code, Pager, placeOf, Table } from './table';

/* ── A place: a warehouse and a bin in it ─────────────────────────────── */

const isFree = (b: Row): boolean => b.status === 'available' && !(b.capacity > 0 && b.count >= b.capacity);
export const activePlaces = (options: Row): Row[] => (options.warehouses ?? []).filter((w: Row) => w.status === 'active');
/** Whoever has one place to choose from has chosen it. */
export const onlyBin = (options: Row, warehouse: string): string => {
    const free = (options.warehouses ?? []).find((w: Row) => w.id === warehouse)?.bins.filter(isFree) ?? [];
    return free.length === 1 ? free[0].id : '';
};

export function PlaceFields({ warehouse, bin, held, onChange, errors = {}, optional }: { warehouse: string; bin: string; /** Where it lies now: that place is open even when it is full. */ held?: { warehouse?: string | null; bin?: string | null }; onChange: (warehouse: string, bin: string) => void; errors?: Record<string, string>; optional?: boolean }) {
    const { tr } = useWords();
    const { options } = useCatalog();
    const all: Row[] = options.warehouses ?? [];
    const shown = all.filter((w) => w.status === 'active' || w.id === held?.warehouse);
    const bins: Row[] = all.find((w) => w.id === warehouse)?.bins ?? [];
    const full = Boolean(warehouse) && !bins.some((b) => isFree(b) || b.id === held?.bin);
    const none: Option = ['', optional ? ['Unassigned', 'غير محدد'] : ['Choose', 'اختر']];
    const same = (text: string): Words => [text, text];
    return (
        <>
            <FieldBox field={{ name: 'warehouseId', label: ['Warehouse', 'المستودع'], type: 'select', half: true, required: !optional, options: [none, ...shown.map((w) => [w.id, same(`${w.code} · ${w.name}`)] as const)] }} value={warehouse} error={errors.warehouseId} onChange={(v) => onChange(String(v), v === held?.warehouse ? held?.bin ?? '' : onlyBin(options, String(v)))} />
            <div className="min-w-0 space-y-1.5">
                <label className="block space-y-1.5 text-sm font-medium text-carbon-800">
                    <span>{tr('Bin', 'الرف')}</span>
                    <Select aria-label={tr('Bin', 'الرف')} aria-invalid={Boolean(errors.binId)} disabled={!warehouse} value={bin} onChange={(e) => onChange(warehouse, e.target.value)} className={cn(inputClass, 'h-10 font-normal')}>
                        <option value="">{tr('Choose', 'اختر')}</option>
                        {bins.map((b) => <option key={b.id} value={b.id} disabled={!isFree(b) && b.id !== held?.bin}>{b.code}{b.capacity > 0 ? ` (${b.count}/${b.capacity})` : ''}{!isFree(b) && b.id !== held?.bin ? ` · ${b.status === 'available' || b.status === 'full' ? tr('full', 'ممتلئ') : tr('closed', 'مغلق')}` : ''}</option>)}
                    </Select>
                </label>
                {(errors.binId || full) && <p className="text-xs text-error">{errors.binId || tr('Every bin in this warehouse is full.', 'كل أرفف هذا المستودع ممتلئة.')}</p>}
            </div>
        </>
    );
}

/* ── Changing the number, or the place ────────────────────────────────── */

const REASONS: readonly (readonly [value: string, name: Words, hint: Words])[] = [
    ['stock_in', ['Stock in', 'وارد'], ['Goods arrived. Adds to the balance.', 'وصلت بضاعة. تُضاف إلى الرصيد.']],
    ['stock_out', ['Stock out', 'صادر'], ['Goods left without an order. Takes from the balance.', 'خرجت بضاعة دون طلب. تُخصم من الرصيد.']],
    ['correction', ['Correction', 'تصحيح'], ['The count was wrong. Write + or − the difference.', 'العدد المسجل غير صحيح. اكتب الفرق بالزائد أو الناقص.']],
    ['damaged', ['Damaged', 'تالف'], ['Broken or expired. Takes from the balance.', 'مكسور أو منتهي الصلاحية. يُخصم من الرصيد.']],
    ['return', ['Returned', 'مرتجع'], ['A customer brought it back. Adds to the balance.', 'أعاده العميل. يُضاف إلى الرصيد.']],
];

/** What is being moved: a product, or one of its variations. */
export interface Target { noun: 'product' | 'variant'; row: Row; name: string }

function Buttons({ submit, busy, off }: { submit: string; busy: boolean; off: boolean }) {
    const { tr } = useWords();
    const { leave } = useModalStore();
    return <div className="form-foot flex justify-end gap-2"><Button type="button" variant="ghost" onClick={leave}>{tr('Cancel', 'إلغاء')}</Button><Button type="submit" loading={busy} disabled={off}>{submit}</Button></div>;
}
/** Sends one change, then closes the window and says what happened. */
function useSend(onDone: () => void, done: string) {
    const { lang } = useWords();
    const { close } = useModalStore();
    const show = useToastStore((s) => s.show);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const send = async (work: () => Promise<unknown>) => {
        if (busy) return;
        setBusy(true);
        setError('');
        try { await work(); close(); show(done); onDone(); } catch (e) { setError(messageOf(e, lang)); setBusy(false); }
    };
    return { busy, error, send };
}

export function AdjustForm({ target: { noun, row, name }, onDone }: { target: Target; onDone: () => void }) {
    const { tr, say, num } = useWords();
    const { touch } = useModalStore();
    const [reason, setReason] = useState('stock_in');
    const [typed, setTyped] = useState('');
    const [note, setNote] = useState('');
    const { busy, error, send } = useSend(onDone, tr('Stock updated.', 'تم تحديث المخزون.'));
    const n = Math.trunc(Number(typed)) || 0;
    const delta = reason === 'correction' ? n : reason === 'stock_out' || reason === 'damaged' ? -Math.abs(n) : Math.abs(n);
    const after = row.balance + delta;
    const submit = (e: FormEvent) => { e.preventDefault(); void send(() => catalog(`${noun}.adjustStock`, { id: row.id, reason, qty: n, note })); };
    return (
        <form onSubmit={submit} className="space-y-5">
            <p className="text-body-sm text-carbon-600"><b dir="auto">{name}</b> <Code>{row.sku}</Code></p>
            <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-medium text-carbon-800">{tr('Reason', 'السبب')}</legend>
                {REASONS.map(([value, title, hint]) => (
                    <label key={value} className={cn('flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2', reason === value ? 'border-carbon-900' : 'border-carbon-200 hover:bg-carbon-50')}>
                        <Check type="radio" name="reason" aria-label={say(title)} checked={reason === value} onChange={() => { setReason(value); touch(); }} className="mt-1" />
                        <span className="text-sm"><span className="font-medium text-carbon-900">{say(title)}</span><span className="block text-xs text-carbon-500">{say(hint)}</span></span>
                    </label>
                ))}
            </fieldset>
            <FieldBox field={{ name: 'qty', label: ['Quantity', 'الكمية'], type: 'number', step: '1', required: true }} value={typed} onChange={(v) => { setTyped(String(v)); touch(); }} />
            <div className="rounded-lg bg-carbon-50 px-3 py-2.5 text-body-sm" aria-live="polite">
                <span className="flex items-center gap-2 tabular-nums"><span>{num(row.balance)}</span><ArrowRight size={14} className="text-carbon-400 rtl:-scale-x-100" /><b className={cn(after < 0 && 'text-error')}>{num(after)}</b></span>
                {after < 0 ? <p className="mt-1 text-xs text-error">{tr(`Only ${row.balance} in stock.`, `المتاح ${row.balance} فقط.`)}</p>
                    : delta !== 0 && after === 0 ? <p className="mt-1 text-xs text-carbon-500">{tr('Nothing will be left.', 'لن يتبقى شيء.')}</p>
                    : delta !== 0 && after <= row.minStock ? <p className="mt-1 text-xs text-carbon-500">{tr(`This is at or below the minimum of ${row.minStock}.`, `يساوي الحد الأدنى ${row.minStock} أو يقل عنه.`)}</p> : null}
            </div>
            <FieldBox field={{ name: 'note', label: ['Note', 'ملاحظة'] }} value={note} onChange={(v) => { setNote(String(v)); touch(); }} />
            {error && <p role="alert" className="text-body-sm text-error">{error}</p>}
            <Buttons submit={tr('Save', 'حفظ')} busy={busy} off={!delta || after < 0} />
        </form>
    );
}

export function MoveForm({ target: { noun, row, name }, onDone }: { target: Target; onDone: () => void }) {
    const { tr } = useWords();
    const { touch } = useModalStore();
    const { options, load } = useCatalog();
    const held = { warehouse: row.warehouseId as string | null, bin: row.binId as string | null };
    const [to, setTo] = useState({ warehouse: held.warehouse ?? '', bin: held.bin ?? '' });
    const [note, setNote] = useState('');
    const { busy, error, send } = useSend(() => { void load('options'); onDone(); }, tr('Moved.', 'تم النقل.'));
    const same = to.warehouse === (held.warehouse ?? '') && to.bin === (held.bin ?? '');
    const place = (options.warehouses ?? []).find((w: Row) => w.id === to.warehouse);
    const submit = (e: FormEvent) => { e.preventDefault(); void send(() => catalog(`${noun}.move`, { id: row.id, warehouseId: to.warehouse, binId: to.bin || null, note })); };
    return (
        <form onSubmit={submit} className="space-y-5">
            <p className="text-body-sm text-carbon-600"><b dir="auto">{name}</b> <Code>{row.sku}</Code></p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2"><PlaceFields warehouse={to.warehouse} bin={to.bin} held={held} onChange={(warehouse, bin) => { setTo({ warehouse, bin }); touch(); }} /></div>
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-carbon-50 px-3 py-2.5 text-body-sm" dir="ltr">
                <span>{placeOf(row.warehouseCode, row.bin) || tr('Unassigned', 'غير محدد')}</span><ArrowRight size={14} className="text-carbon-400" /><b>{same || !place ? '…' : placeOf(place.code, place.bins.find((b: Row) => b.id === to.bin)?.code)}</b>
            </div>
            <FieldBox field={{ name: 'note', label: ['Note', 'ملاحظة'] }} value={note} onChange={(v) => { setNote(String(v)); touch(); }} />
            {error && <p role="alert" className="text-body-sm text-error">{error}</p>}
            <Buttons submit={tr('Move', 'نقل')} busy={busy} off={same || !to.warehouse || !to.bin} />
        </form>
    );
}

export function useStockForms() {
    const { tr } = useWords();
    const { open } = useModalStore();
    return {
        adjust: (target: Target, onDone: () => void) => open(tr('Adjust quantity', 'تعديل الكمية'), <AdjustForm target={target} onDone={onDone} />),
        move: (target: Target, onDone: () => void) => open(tr('Move', 'نقل'), <MoveForm target={target} onDone={onDone} />),
    };
}

/* ── The ledger ───────────────────────────────────────────────────────── */

const TYPES: readonly Option[] = [['inbound', ['Stock in', 'وارد']], ['outbound', ['Stock out', 'صادر']], ['transfer', ['Moved', 'نقل']], ['adjustment', ['Adjusted', 'تعديل']], ['return', ['Returned', 'مرتجع']]];
const WHY: readonly Option[] = [
    ['purchase', ['Purchase (in)', 'شراء (وارد)']], ['sale', ['Sale', 'بيع']], ['return', ['Return (in)', 'مرتجع (وارد)']], ['damage', ['Damage (out)', 'تالف (صادر)']], ['adjustment', ['Count correction', 'تصحيح جرد']], ['transfer', ['Between warehouses', 'نقل بين المستودعات']], ['count', ['Shelf count', 'جرد']],
    ['stock_in', ['Stock in', 'وارد']], ['stock_out', ['Stock out', 'صادر']], ['correction', ['Correction', 'تصحيح']], ['damaged', ['Damaged', 'تالف']], ['move', ['Moved', 'نقل']],
];
/** The choices of a variation, in words. */
export const useOptionWords = () => {
    const { fields } = useCatalog();
    const { lang } = useWords();
    return (options: Record<string, string> | null | undefined): string => Object.entries(options ?? {}).map(([key, value]) => {
        const text = fields.find((f) => f.entityType === 'product_physical' && f.key === key)?.options?.find((o) => o.value === value)?.label;
        return (lang === 'ar' ? text?.ar || text?.en : text?.en || text?.ar) || value;
    }).join(' / ');
};

/** Every move, newest first: of one warehouse, of one product, or of all. `turn` changes when something moved. */
export function Ledger({ of = {}, turn = 0 }: { of?: { id?: string; productId?: string; variantId?: string }; turn?: number }) {
    const { tr, say, label, moment, num } = useWords();
    const words = useOptionWords();
    const [type, setType] = useState('');
    const [page, setPage] = useState(1);
    const { data, error, reload } = useAction('warehouse.movements', { ...of, ...(type ? { type } : {}), page, perPage: 15 });
    const [seen, setSeen] = useState(turn);
    if (seen !== turn) { setSeen(turn); reload(); }
    return (
        <div className="space-y-4">
            <Select aria-label={tr('Type of move', 'نوع الحركة')} value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} className={cn(inputClass, 'h-10 w-auto')}>
                <option value="">{tr('All moves', 'كل الحركات')}</option>
                {TYPES.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}
            </Select>
            {!data ? <Loading error={error} reload={reload} /> : !data.items.length ? <Empty text={tr('Nothing moved yet.', 'لا توجد حركات بعد.')} /> : (
                <>
                    <Table
                        rows={data.items} name={(m) => m.productName}
                        cols={[
                            { key: 'product', label: tr('Product', 'المنتج'), cell: (m) => <><span dir="auto" className="block font-medium text-carbon-900">{m.productName || '—'}</span>{m.variantOptions && <span dir="auto" className="block text-xs text-carbon-500">{words(m.variantOptions)}</span>}<Code>{m.sku}</Code></> },
                            { key: 'at', label: tr('When', 'الوقت'), cell: (m) => moment(m.at) },
                            { key: 'why', label: tr('Reason', 'السبب'), cell: (m) => label(WHY, m.reason) },
                            { key: 'change', label: tr('Change', 'التغيير'), end: true, cell: (m) => <span dir="ltr" className="font-semibold text-carbon-900">{m.type === 'transfer' ? num(m.moved) : `${m.qtyDelta > 0 ? '+' : '−'}${num(Math.abs(m.qtyDelta))}`}</span> },
                            { key: 'after', label: tr('Balance after', 'الرصيد بعدها'), end: true, cell: (m) => num(m.balanceAfter) },
                            { key: 'place', label: tr('Place', 'المكان'), cell: (m) => { const [from, to] = [placeOf(m.fromWarehouseCode, m.fromBin), placeOf(m.toWarehouseCode, m.toBin)]; return <span dir="ltr" className="text-xs">{m.type === 'transfer' ? `${from || '—'} → ${to || '—'}` : to || from || '—'}</span>; } },
                            { key: 'by', label: tr('By', 'بواسطة'), cell: (m) => <span dir="auto">{m.userName}</span> },
                            { key: 'note', label: tr('Note', 'ملاحظة'), cell: (m) => <span dir="auto">{m.note === 'Opening balance' ? tr('Opening balance', 'رصيد افتتاحي') : m.note || '—'}</span> },
                        ]}
                    />
                    <Pager page={page} perPage={15} total={data.total} go={setPage} />
                </>
            )}
        </div>
    );
}

/* ── The stock of the whole workspace ─────────────────────────────────── */

const MOVE_REASONS: readonly Option[] = [['purchase', ['Purchase (in)', 'شراء (وارد)']], ['return', ['Return (in)', 'مرتجع (وارد)']], ['damage', ['Damage (out)', 'تالف (صادر)']], ['adjustment', ['Count correction (+ or −)', 'تصحيح جرد (+ أو −)']]];

export function Stock({ levels, variants, reload }: { levels: Row[]; variants: Row[]; reload: () => void }) {
    const { tr, num } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { load } = useCatalog();
    const [turn, setTurn] = useState(0);
    const products = useApi<Row>('/api/records/products?all=1&kind=physical');
    const warehouses = useApi<Row>('/api/records/warehouses?all=1');
    if (!products.data || !warehouses.data) return <Loading error={products.error ?? warehouses.error} />;
    const goods: Row[] = products.data.data;
    const places: Row[] = warehouses.data.data;
    const changed = () => { reload(); warehouses.reload(); setTurn((n) => n + 1); void load('options'); };
    /** Of a product with all its variations, or of one of them ("product:variation"). */
    const at = (key: string, warehouse: string) => levels.filter((l) => l.warehouse_id === warehouse && (l.product_id === key || (l.variant_id && `${l.product_id}:${l.variant_id}` === key))).reduce((s, l) => s + l.quantity, 0);
    /** What can be moved and counted: a product, or each of its variations. */
    const units: Row[] = goods.flatMap((g) => (g.has_variants ? variants.filter((v) => v.product_id === g.id).map((v) => ({ id: `${g.id}:${v.id}`, name: `${g.name} (${v.label})` })) : [g]));
    const move = () =>
        dialogs.form(tr('Stock in or out', 'حركة مخزون'), {
            fields: [
                { name: 'product_id', label: ['Product', 'المنتج'], type: 'custom', render: (v, set) => (
                    <Select required aria-label={tr('Product', 'المنتج')} value={v} onChange={(e) => set(e.target.value)} className={cn(inputClass, 'h-10')}>
                        <option value="">{tr('Choose', 'اختر')}</option>
                        {units.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </Select>
                ) },
                { name: 'warehouse_id', label: ['Warehouse', 'المستودع'], type: 'ref', from: 'warehouses', hint: ['Left empty, the first warehouse is used.', 'إذا تُرك فارغًا يُستخدم أول مستودع.'] },
                { name: 'reason', label: ['Reason', 'السبب'], type: 'select', options: MOVE_REASONS, half: true },
                { name: 'quantity', label: ['Quantity', 'الكمية'], type: 'number', step: '1', required: true, half: true },
                { name: 'note', label: ['Note', 'ملاحظة'] },
            ],
            save: (body) => post('/api/stock/moves', { ...body, ...unit(body.product_id), quantity: body.reason === 'damage' ? -Math.abs(body.quantity) : body.reason === 'adjustment' ? body.quantity : Math.abs(body.quantity) }),
            onDone: changed,
        });
    if (!goods.length) return <Empty text={tr('Add a product first; its stock appears here.', 'أضف منتجًا أولًا، وسيظهر مخزونه هنا.')} />;
    return (
        <div className="space-y-5">
            {admin && <div className="flex flex-wrap justify-end gap-2"><StockTools goods={units} places={places} at={at} onDone={changed} /><Button onClick={move}><PackagePlus size={16} />{tr('Stock in or out', 'حركة مخزون')}</Button></div>}
            <Panel title={tr('On hand', 'المتاح الآن')} bodyClassName="relative overflow-x-auto">
                <table className="w-full text-body-sm">
                    <thead><tr className="border-b border-carbon-100 text-xs text-carbon-500">
                        <th scope="col" className="px-5 py-3 text-start font-medium">{tr('Product', 'المنتج')}</th>
                        {places.map((w) => <th key={w.id} scope="col" dir="auto" className="px-3 py-3 text-end font-medium">{w.name}</th>)}
                        <th scope="col" className="px-5 py-3 text-end font-medium">{tr('Total', 'الإجمالي')}</th>
                    </tr></thead>
                    <tbody>
                        {goods.map((g) => {
                            const total = levels.filter((l) => l.product_id === g.id).reduce((s, l) => s + l.quantity, 0);
                            const low = g.low_stock_at !== null && total <= g.low_stock_at;
                            return (
                                <tr key={g.id} className="border-b border-carbon-100 last:border-0">
                                    <th scope="row" className="px-5 py-3 text-start font-medium"><div dir="auto" className="min-w-32 max-w-md [overflow-wrap:anywhere]">{g.name}</div></th>
                                    {places.map((w) => <td key={w.id} className="px-3 py-3 text-end tabular-nums text-carbon-600">{num(at(g.id, w.id))}</td>)}
                                    <td className="px-5 py-3 text-end tabular-nums"><span className="inline-flex items-center gap-2">{low && <Badge tone="warn">{tr('Low', 'منخفض')}</Badge>}<b>{num(total)}</b></span></td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </Panel>
            <section aria-label={tr('Stock moves', 'حركات المخزون')} className="space-y-3">
                <h2 className="text-body font-bold text-carbon-900">{tr('Stock moves', 'حركات المخزون')}</h2>
                <Ledger turn={turn} />
            </section>
        </div>
    );
}
