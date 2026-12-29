'use client';

import { Plus, Trash2 } from 'lucide-react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { inputClass, Picker, Row, useWords } from './kit';

/** Rows of an invoice (free text), an order (products) or a purchase (products by what they cost). */
export function Lines({ value, onChange, products, cost }: { value: Row[] | ''; onChange: (rows: Row[]) => void; products?: boolean; cost?: boolean }) {
    const { tr } = useWords();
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
                            ? <Picker from="products" label={tr('Product', 'المنتج')} required value={r.product_id} filter={(p) => p.active && (!cost || p.kind === 'product')} onChange={(id, p) => set(i, { product_id: id, [price]: p?.[price] ?? '' })} />
                            : <input required dir="auto" aria-label={tr('Description', 'الوصف')} placeholder={tr('Description', 'الوصف')} value={r.description} onChange={(e) => set(i, { description: e.target.value })} className={cn(inputClass, 'h-10')} />}
                    </div>
                    <input required type="number" min={products ? 1 : 0.01} step={products ? 1 : 'any'} aria-label={tr('Quantity', 'الكمية')} placeholder={tr('Quantity', 'الكمية')} value={r.quantity} onChange={(e) => set(i, { quantity: e.target.value })} className={cn(inputClass, 'h-10 flex-1 basis-16')} />
                    <input required type="number" min={0} step="any" aria-label={priceName} placeholder={priceName} value={r[price]} onChange={(e) => set(i, { [price]: e.target.value })} className={cn(inputClass, 'h-10 flex-1 basis-20')} />
                    <Button type="button" variant="ghost" className="px-2.5" disabled={rows.length === 1} aria-label={tr('Remove line', 'حذف البند')} onClick={() => onChange(rows.filter((_, n) => n !== i))}><Trash2 size={16} /></Button>
                </div>
            ))}
            <Button type="button" variant="secondary" size="sm" onClick={() => onChange([...rows, blank])}><Plus size={14} />{tr('Add a line', 'إضافة بند')}</Button>
        </div>
    );
}
