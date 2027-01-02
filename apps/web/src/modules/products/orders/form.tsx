'use client';

/** Taking an order, or changing one: the same questions both times. */
import { NumberInput, Select, TextArea } from '@components/Controls';
import { cloneElement, FormEvent, ReactElement, ReactNode, useId, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { useModalStore } from '@stores/useModalStore';
import { inputClass, Row, useApi, useIsManager, useWords } from '../../kit';
import { messageOf } from '../../messages';
import { orders, refusal, useCatalog } from '../store';
import { fromOrder, Line, LineEditor, signature, toWire, Totals } from './lines';
import { METHOD } from './words';

const NEW = '__new';
export const billed = (order: Row): boolean => Boolean(order.invoiceId) && order.invoiceStatus !== 'void';
export function Label({ text, need, hint, wide, children }: { text: string; need?: boolean; hint?: string; wide?: boolean; children: ReactElement<{ id?: string; 'aria-describedby'?: string }> }) {
    const id = useId();
    return (
        <div className={cn('min-w-0 space-y-1.5', wide && 'sm:col-span-2')}>
            <label htmlFor={id} className="block text-sm font-medium text-carbon-800">{text}{need && <span className="text-carbon-400" aria-hidden> *</span>}</label>
            {cloneElement(children, { id, 'aria-describedby': hint ? `${id}-note` : undefined })}
            {hint && <p id={`${id}-note`} className="text-xs text-carbon-500">{hint}</p>}
        </div>
    );
}
const Part = ({ title, children }: { title: string; children: ReactNode }) => <fieldset className="min-w-0"><legend className="mb-3 text-xs font-semibold text-carbon-500">{title}</legend>{children}</fieldset>;

export function OrderForm({ order, onDone }: { order?: Row; onDone: (order: Row) => void }) {
    const { tr, lang, num } = useWords();
    const options = useCatalog((s) => s.options);
    const manager = useIsManager();
    const { close, leave, touch } = useModalStore();
    const { data: people } = useApi<Row>(order ? null : '/api/records/contacts?all=1');
    const currency: string = order?.currency ?? options.currency ?? 'USD';
    const [who, setWho] = useState('');
    const [v, setV] = useState({
        name: order?.customerName ?? '', phone: order?.customerPhone ?? '', email: order?.customerEmail ?? '', address: order?.customerAddress ?? '', taxRate: String(order ? order.taxRate ?? 0 : options.taxRate ?? 0),
        paymentMethod: order?.paymentMethod ?? '', warehouseId: order?.warehouseId ?? '', notes: order?.notes ?? '',
    });
    const [lines, setLines] = useState<Line[]>(() => (order ? fromOrder(order) : []));
    const before = useRef(signature(lines));
    const [failed, setFailed] = useState<{ index: number; text: string } | null>(null);
    const [problem, setProblem] = useState('');
    const [busy, setBusy] = useState(false);
    const sending = useRef(false);
    const set = (change: Partial<typeof v>) => { touch(); setV((s) => ({ ...s, ...change })); };
    const invoiced = Boolean(order && billed(order));
    const locked = Boolean(order?.linesLocked) && (invoiced || order!.status !== 'packed' || !manager);
    const places: Row[] = (options.warehouses ?? []).filter((w: Row) => w.status === 'active' || w.id === v.warehouseId);
    const pick = (id: string) => {
        setWho(id);
        const c = people?.data.find((p: Row) => p.id === id);
        set({ name: '', phone: c?.phone ?? '', email: c?.email ?? '' });
    };
    const send = async (e: FormEvent) => {
        e.preventDefault();
        if (sending.current) return;
        if (!lines.length) return setProblem(tr('Add at least one item.', 'أضف بندًا واحدًا على الأقل.'));
        sending.current = true;
        setBusy(true);
        setProblem('');
        setFailed(null);
        try {
            const customer = { ...(order || who === NEW ? { name: v.name } : {}), phone: v.phone, email: v.email, address: v.address };
            const head = { customer, taxRate: Number(v.taxRate) || 0, paymentMethod: v.paymentMethod || null, warehouseId: v.warehouseId || null, notes: v.notes || null };
            // The items first: they are what can fail, and then nothing else was changed either.
            if (order && !locked && signature(lines) !== before.current) { await orders('order.setLines', { id: order.id, lines: toWire(lines) }); before.current = signature(lines); }
            const done = order ? await orders('order.update', { id: order.id, ...head }) : await orders('order.create', { ...head, ...(who === NEW ? {} : { customerId: who }), lines: toWire(lines) });
            close();
            onDone(done.order);
        } catch (error) {
            const { index } = refusal(error);
            const text = messageOf(error, lang);
            if (typeof index === 'number') setFailed({ index, text });
            else setProblem(text);
        } finally {
            sending.current = false;
            setBusy(false);
        }
    };
    const input = cn(inputClass, 'h-10');
    return (
        <form onSubmit={(e) => void send(e)} className="space-y-6">
            <Part title={tr('Customer', 'العميل')}>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {!order && (
                        <Label text={tr('Customer', 'العميل')} need wide={who !== NEW}>
                            <Select required value={who} onChange={(e) => pick(e.target.value)} className={input}>
                                <option value="">{people ? tr('Choose a customer', 'اختر عميلًا') : tr('Loading…', 'جارٍ التحميل…')}</option>
                                <option value={NEW}>{tr('+ New customer', '+ عميل جديد')}</option>
                                {(people?.data ?? []).map((c: Row) => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </Select>
                        </Label>
                    )}
                    {(order || who === NEW) && <Label text={tr('Customer name', 'اسم العميل')} need wide={Boolean(order)} hint={order ? tr('Changes this order only, not the record of the customer.', 'يتغيّر في هذا الطلب فقط، وليس في سجل العميل.') : undefined}><input required dir="auto" maxLength={255} value={v.name} onChange={(e) => set({ name: e.target.value })} className={input} /></Label>}
                    <Label text={tr('Phone', 'الهاتف')} hint={tr('Who to call about this delivery.', 'من نتصل به بخصوص هذا التوصيل.')}><input type="tel" dir="ltr" maxLength={64} value={v.phone} onChange={(e) => set({ phone: e.target.value })} className={cn(input, 'rtl:text-right')} /></Label>
                    <Label text={tr('Email', 'البريد')}><input type="email" dir="ltr" maxLength={255} value={v.email} onChange={(e) => set({ email: e.target.value })} className={cn(input, 'rtl:text-right')} /></Label>
                    <Label text={tr('Delivery address', 'عنوان التوصيل')} wide hint={tr('Kept with this order, because one person may order to different places.', 'يُحفظ مع هذا الطلب، لأن الشخص نفسه قد يطلب إلى أماكن مختلفة.')}><TextArea dir="auto" rows={3} maxLength={500} value={v.address} onChange={(e) => set({ address: e.target.value })} className={cn(inputClass, 'py-2')} /></Label>
                </div>
            </Part>
            <Part title={tr('Items', 'البنود')}>
                {locked ? (
                    <>
                        <p className="mb-3 rounded-lg bg-warning-bg px-3 py-2 text-body-sm text-carbon-800">{invoiced
                            ? tr(`Items and tax are locked while invoice ${order!.invoiceNumber} stands. Void it in Finance to change them, then invoice the order again. Everything else can still change.`, `البنود والضريبة مقفلة ما دامت الفاتورة ${order!.invoiceNumber} قائمة. ألغها من المالية لتعديلها، ثم أنشئ فاتورة جديدة. باقي البيانات يمكن تعديلها.`)
                            : tr('The box is closed, so its items no longer change. Everything else still can.', 'الطرد مغلق، فلا تتغيّر بنوده. باقي البيانات يمكن تعديلها.')}</p>
                        <ul className="divide-y divide-carbon-100 text-body-sm">{lines.map((l) => <li key={l.key} className="flex justify-between gap-3 py-2"><span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{l.name}</span><span className="shrink-0 tabular-nums text-carbon-500">× {num(Number(l.qty))}</span></li>)}</ul>
                    </>
                ) : <LineEditor lines={lines} currency={currency} failed={failed} onChange={(next) => { touch(); setFailed(null); setLines(next); }} />}
                <div className="mt-4 border-t border-carbon-100 pt-4"><Totals lines={lines} rate={Number(v.taxRate) || 0} currency={currency} /></div>
            </Part>
            <Part title={tr('Payment and delivery', 'الدفع والتوصيل')}>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Label text={tr('Tax %', 'الضريبة %')} hint={tr('On every item of this order.', 'على كل بنود الطلب.')}><NumberInput min={0} max={100} step="0.001" disabled={invoiced} value={v.taxRate} onChange={(e) => set({ taxRate: e.target.value })} className={input} /></Label>
                    <Label text={tr('Payment method', 'طريقة الدفع')}><Select value={v.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value })} className={input}>{METHOD.map(([value, w]) => <option key={value} value={value}>{w[lang === 'ar' ? 1 : 0]}</option>)}</Select></Label>
                    {places.length > 0 && options.profile?.sellsPhysical !== false && (
                        <Label text={tr('Send from', 'الصرف من')} wide hint={tr('Stock leaves this warehouse first. It is on the picking list and the labels.', 'يُصرف المخزون من هذا المستودع أولًا، ويظهر في قائمة التجهيز والملصقات.')}>
                            <Select value={v.warehouseId} onChange={(e) => set({ warehouseId: e.target.value })} className={input}><option value="">{tr('Not set', 'غير محدد')}</option>{places.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select>
                        </Label>
                    )}
                    <Label text={tr('Notes', 'ملاحظات')} wide hint={tr('Anything the warehouse or the driver should know.', 'ما يجب أن يعرفه المستودع أو المندوب.')}><TextArea dir="auto" rows={3} maxLength={5000} value={v.notes} onChange={(e) => set({ notes: e.target.value })} className={cn(inputClass, 'py-2')} /></Label>
                </div>
            </Part>
            {problem && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-body-sm text-error">{problem}</p>}
            <div className="form-foot flex flex-wrap justify-end gap-2">
                <Button type="button" variant="ghost" onClick={leave}>{tr('Cancel', 'إلغاء')}</Button>
                <Button type="submit" loading={busy}>{order ? tr('Save changes', 'حفظ التعديلات') : tr('Place order', 'تسجيل الطلب')}</Button>
            </div>
        </form>
    );
}
