'use client';

import { NumberInput, Select } from '@components/Controls';
import { Plus, Trash2 } from 'lucide-react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { inputClass, Picker, Row, useWords } from './kit';
import { useAction } from './products/list';

/** Which of its variations: each one is bought and counted by itself. */
function Variation({ product, value, onChange }: { product: string; value: string; onChange: (id: string, row?: Row) => void }) {
    const { tr } = useWords();
    const { data } = useAction('variant.list', { productId: product, status: 'active', perPage: 100 });
    const rows: Row[] = data?.items ?? [];
    return (
        <Select required aria-label={tr('Variation', 'الشكل')} value={value} onChange={(e) => onChange(e.target.value, rows.find((v) => v.id === e.target.value))} className={cn(inputClass, 'mt-2 h-10')}>
            <option value="">{tr('Choose a variation', 'اختر الشكل')}</option>
            {value && !rows.some((v) => v.id === value) && <option value={value}>…</option>}
            {rows.map((v) => <option key={v.id} value={v.id}>{v.label}{v.sku ? ` · ${v.sku}` : ''}</option>)}
        </Select>
    );
}

/** Rows of an invoice (free text) or of a purchase (products by what they cost). */
export function Lines({ value, onChange, cost, discount }: { value: Row[] | ''; onChange: (rows: Row[]) => void; cost?: boolean; /** Each line may cost less by an amount. */ discount?: boolean }) {
    const { tr } = useWords();
    const price = cost ? 'cost' : 'unit_price';
    const priceName = cost ? tr('Unit cost', 'تكلفة الوحدة') : tr('Unit price', 'سعر الوحدة');
    const blank: Row = cost ? { product_id: '', quantity: 1, cost: '' } : { description: '', quantity: 1, unit_price: '' };
    const rows = value && value.length ? value : [blank];
    const set = (i: number, change: Row) => onChange(rows.map((r, n) => (n === i ? { ...r, ...change } : r)));
    return (
        <div className="space-y-2">
            {rows.map((r, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg bg-carbon-50 p-2">
                    <div className="w-full">
                        {cost
                            ? <Picker from="products" label={tr('Product', 'المنتج')} required value={r.product_id} filter={(p) => p.active && p.kind === 'physical'} onChange={(id, p) => set(i, { product_id: id, variant_id: null, has_variants: Boolean(p?.has_variants), cost: p?.cost ?? '' })} />
                            : <input required dir="auto" aria-label={tr('Description', 'الوصف')} placeholder={tr('Description', 'الوصف')} value={r.description} onChange={(e) => set(i, { description: e.target.value })} className={cn(inputClass, 'h-10')} />}
                        {cost && r.product_id && (r.has_variants || r.variant_id) && <Variation key={r.product_id} product={r.product_id} value={r.variant_id ?? ''} onChange={(id, v) => set(i, { variant_id: id || null, ...(v && v.cost !== null ? { cost: v.cost } : {}) })} />}
                    </div>
                    <NumberInput required min={cost ? 1 : 0.01} step={cost ? 1 : 'any'} aria-label={tr('Quantity', 'الكمية')} placeholder={tr('Quantity', 'الكمية')} value={r.quantity} onChange={(e) => set(i, { quantity: e.target.value })} className={cn(inputClass, 'h-10 flex-1 basis-16')} />
                    <NumberInput required min={0} step="any" aria-label={priceName} placeholder={priceName} value={r[price]} onChange={(e) => set(i, { [price]: e.target.value })} className={cn(inputClass, 'h-10 flex-1 basis-20')} />
                    {discount && <NumberInput min={0} step="any" aria-label={tr('Discount', 'خصم')} placeholder={tr('Discount', 'خصم')} value={r.discount ?? ''} onChange={(e) => set(i, { discount: e.target.value })} className={cn(inputClass, 'h-10 flex-1 basis-16')} />}
                    <Button type="button" variant="ghost" className="px-2.5" disabled={rows.length === 1} aria-label={tr('Remove line', 'حذف البند')} onClick={() => onChange(rows.filter((_, n) => n !== i))}><Trash2 size={16} /></Button>
                </div>
            ))}
            <Button type="button" variant="secondary" size="sm" onClick={() => onChange([...rows, blank])}><Plus size={14} />{tr('Add a line', 'إضافة بند')}</Button>
        </div>
    );
}
