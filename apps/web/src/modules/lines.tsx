'use client';

import { Plus, Trash2 } from 'lucide-react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { inputClass, Picker, Row, useApi, useWords } from './kit';

/** Rows of an invoice (free text), an order (products) or a purchase (products by what they cost). */
export function Lines({ value, onChange, products, cost }: { value: Row[] | ''; onChange: (rows: Row[]) => void; products?: boolean; cost?: boolean }) {
    const { tr } = useWords();
    const { data: goods } = useApi<Row>(products && !cost ? '/api/records/products?all=1' : null);
    const { data: stock } = useApi<Row>(products && !cost ? '/api/stock' : null);
    /** The variations of a product that is not sold as one thing. */
    const kinds = (r: Row): Row[] => (goods?.data.find((g: Row) => g.id === r.product_id)?.has_variants ? (stock?.variants ?? []).filter((v: Row) => v.product_id === r.product_id && (v.active || v.id === r.variant_id)) : []);
    const price = cost ? 'cost' : products ? 'price' : 'unit_price';
    const priceName = cost ? tr('Unit cost', 'تكلفة الوحدة') : tr('Unit price', 'سعر الوحدة');
    const blank: Row = products ? { product_id: '', quantity: 1, [price]: '' } : { description: '', quantity: 1, unit_price: '' };
    const rows = value && value.length ? value : [blank];
    const set = (i: number, change: Row) => onChange(rows.map((r, n) => (n === i ? { ...r, ...change } : r)));
    return (
        <div className="space-y-2">
            {rows.map((r, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg bg-carbon-50 p-2">
                    <div className="w-full">
                        {products
                            ? <Picker from="products" label={tr('Product', 'المنتج')} required value={r.product_id} filter={(p) => p.active && (!cost || p.kind === 'physical')} onChange={(id, p) => set(i, { product_id: id, ...(cost ? {} : { variant_id: undefined }), [price]: p?.[price] ?? '' })} />
                            : <input required dir="auto" aria-label={tr('Description', 'الوصف')} placeholder={tr('Description', 'الوصف')} value={r.description} onChange={(e) => set(i, { description: e.target.value })} className={cn(inputClass, 'h-10')} />}
                    </div>
                    {kinds(r).length > 0 && (
                        <select required aria-label={tr('Variation', 'الشكل')} value={r.variant_id ?? ''} onChange={(e) => { const v = kinds(r).find((k) => k.id === e.target.value); set(i, { variant_id: v?.id, ...(v ? { price: v.price } : {}) }); }} className={cn(inputClass, 'h-10')}>
                            <option value="">{tr('Choose a variation', 'اختر الشكل')}</option>
                            {kinds(r).map((v) => <option key={v.id} value={v.id}>{v.label} · {v.sku}</option>)}
                        </select>
                    )}
                    <input required type="number" min={products ? 1 : 0.01} step={products ? 1 : 'any'} aria-label={tr('Quantity', 'الكمية')} placeholder={tr('Quantity', 'الكمية')} value={r.quantity} onChange={(e) => set(i, { quantity: e.target.value })} className={cn(inputClass, 'h-10 flex-1 basis-16')} />
                    <input required type="number" min={0} step="any" aria-label={priceName} placeholder={priceName} value={r[price]} onChange={(e) => set(i, { [price]: e.target.value })} className={cn(inputClass, 'h-10 flex-1 basis-20')} />
                    <Button type="button" variant="ghost" className="px-2.5" disabled={rows.length === 1} aria-label={tr('Remove line', 'حذف البند')} onClick={() => onChange(rows.filter((_, n) => n !== i))}><Trash2 size={16} /></Button>
                </div>
            ))}
            <Button type="button" variant="secondary" size="sm" onClick={() => onChange([...rows, blank])}><Plus size={14} />{tr('Add a line', 'إضافة بند')}</Button>
        </div>
    );
}
