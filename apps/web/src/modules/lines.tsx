'use client';

import { NumberInput, Select } from '@components/Controls';
import { Cell, LineRows } from '@components/UI/LineRows';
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
    const { tr, num } = useWords();
    const price = cost ? 'cost' : 'unit_price';
    const priceName = cost ? tr('Unit cost', 'تكلفة الوحدة') : tr('Unit price', 'سعر الوحدة');
    const blank: Row = cost ? { product_id: '', quantity: 1, cost: '' } : { description: '', quantity: 1, unit_price: '' };
    const rows = value && value.length ? value : [blank];
    const set = (i: number, change: Row) => onChange(rows.map((r, n) => (n === i ? { ...r, ...change } : r)));
    const each = (r: Row) => Math.max(0, (Number(r.quantity) || 0) * (Number(r[price]) || 0) - (discount ? Number(r.discount) || 0 : 0));
    const field = cn(inputClass, 'h-10');
    return (
        <LineRows
            rows={rows} least={1} cols={discount ? 'minmax(0,1fr) 6rem 8.5rem 7rem 7.5rem' : 'minmax(0,1fr) 6.5rem 9rem 8rem'} onAdd={() => onChange([...rows, blank])} onRemove={(i) => onChange(rows.filter((_, n) => n !== i))}
            // Where there is a discount, the sums of the whole paper are counted below.
            foot={!discount && <p className="text-body-sm text-carbon-600">{tr('Sum before tax', 'المجموع قبل الضريبة')} <b className="ms-1 tabular-nums text-carbon-900">{num(rows.reduce((sum, r) => sum + each(r), 0), 2)}</b></p>}
        >
            {(r, i) => (
                <>
                    <Cell name={cost ? tr('Product', 'المنتج') : tr('Description', 'الوصف')}>
                        {cost
                            ? <Picker from="products" label={tr('Product', 'المنتج')} required value={r.product_id} filter={(p) => p.active && p.kind === 'physical'} onChange={(id, p) => set(i, { product_id: id, variant_id: null, has_variants: Boolean(p?.has_variants), cost: p?.cost ?? '' })} />
                            : <input required dir="auto" aria-label={tr('Description', 'الوصف')} placeholder={tr('What is it for?', 'مقابل ماذا؟')} value={r.description} onChange={(e) => set(i, { description: e.target.value })} className={field} />}
                        {cost && r.product_id && (r.has_variants || r.variant_id) && <Variation key={r.product_id} product={r.product_id} value={r.variant_id ?? ''} onChange={(id, v) => set(i, { variant_id: id || null, ...(v && v.cost !== null ? { cost: v.cost } : {}) })} />}
                    </Cell>
                    <Cell name={tr('Quantity', 'الكمية')}><NumberInput required min={cost ? 1 : 0.01} step={cost ? 1 : 'any'} aria-label={tr('Quantity', 'الكمية')} value={r.quantity} onChange={(e) => set(i, { quantity: e.target.value })} className={field} /></Cell>
                    <Cell name={priceName}><NumberInput required min={0} step="any" aria-label={priceName} placeholder="0" value={r[price]} onChange={(e) => set(i, { [price]: e.target.value })} className={field} /></Cell>
                    {discount && <Cell name={tr('Discount', 'خصم')}><NumberInput min={0} step="any" aria-label={tr('Discount', 'خصم')} placeholder="0" value={r.discount ?? ''} onChange={(e) => set(i, { discount: e.target.value })} className={field} /></Cell>}
                    <Cell name={tr('Line total', 'إجمالي البند')}><output className="flex h-10 items-center truncate text-sm font-semibold tabular-nums text-carbon-900">{num(each(r), 2)}</output></Cell>
                </>
            )}
        </LineRows>
    );
}
