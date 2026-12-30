'use client';

/** What is on an order: finding it, how many, for how much, and what goes with it. */
import { ChevronLeft, ChevronRight, Search, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { inputClass, Row, useWords } from '../../kit';
import { useAction } from '../list';
import { catalog, useCatalog } from '../store';
import { Code } from '../table';
import { cents, KIND } from './words';

export interface Extra { additionId: string; name: string; qty: number; unitPrice: number; text: string | null; scales: boolean }
export interface Line {
    key: string; refType: 'product' | 'variant' | 'service'; refId: string; name: string; sku: string | null; qty: number | ''; unitPrice: number | ''; discount: number | '';
    /** How many can be promised. Null: there is no such limit, or the server knows better. */
    available: number | null;
    additions: Extra[];
}
interface Hit extends Pick<Line, 'refType' | 'refId' | 'name' | 'sku' | 'available'> { kind: string; unitPrice: number; /** It is sold by its variations, so one of them has to be chosen. */ forms?: boolean; image?: string | null }

/** With other add-ons it is another line: joined, one customer's screen protector would be lost. */
const extras = (list: Extra[]): string => [...list].sort((a, b) => a.additionId.localeCompare(b.additionId)).map((a) => `${a.additionId}:${a.qty}:${a.text ?? ''}`).join('|');
export const signature = (lines: Line[]): string => JSON.stringify(lines.map((l) => [l.refType, l.refId, Number(l.qty), Number(l.unitPrice), Number(l.discount), extras(l.additions)]));
/** The add-ons go without a price: the server knows what each costs with this product. */
export const toWire = (lines: Line[]) => lines.map((l) => ({
    refType: l.refType, refId: l.refId, qty: Number(l.qty), unitPrice: Number(l.unitPrice), discount: Number(l.discount),
    ...(l.additions.length ? { additions: l.additions.map((a) => ({ additionId: a.additionId, qty: a.qty, ...(a.text?.trim() ? { text: a.text } : {}) })) } : {}),
}));
/** The lines of an order as they are edited: an add-on stands inside its item, and counts for one of it. */
export const fromOrder = (order: Row): Line[] => order.lines.filter((l: Row) => !l.parentLineId).map((l: Row) => ({
    key: l.id, refType: l.refType, refId: l.refId, name: l.name, sku: l.sku, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, available: null,
    additions: order.lines.filter((c: Row) => c.parentLineId === l.id && c.additionId).map((c: Row) => ({ additionId: c.additionId, name: c.name, qty: c.additionScales ? Math.max(1, Math.round(c.qty / Math.max(1, l.qty))) : c.qty, unitPrice: c.unitPrice, text: c.captureText, scales: c.additionScales })),
}));

function Finder({ currency, onPick }: { currency: string; onPick: (hit: Hit) => void }) {
    const { tr, money, num, label, isRtl } = useWords();
    const { sellsProducts = true, sellsServices = true } = useCatalog((s) => s.options.profile) ?? {};
    const [words, setWords] = useState('');
    const [hits, setHits] = useState<Hit[] | null>(null);
    const [of, setOf] = useState<Hit | null>(null);
    const [forms, setForms] = useState<Hit[] | null>(null);
    const turn = useRef(0);
    const input = useRef<HTMLInputElement>(null);
    useEffect(() => {
        const mine = ++turn.current;
        const q = words.trim();
        setHits(null);
        setOf(null);
        if (!q) return;
        const wait = setTimeout(() => {
            const ask = { q, perPage: 8, status: 'active' };
            Promise.all([sellsProducts ? catalog('product.list', ask) : null, sellsServices ? catalog('service.list', ask) : null]).then(([goods, work]) => {
                // Somebody types faster than the answers come.
                if (mine !== turn.current) return;
                setHits([
                    ...(goods?.items ?? []).map((p: Row): Hit => ({ refType: 'product', refId: p.id, name: p.name, sku: p.sku, kind: p.kind, unitPrice: p.price, available: p.kind === 'physical' && !p.hasVariants ? Math.max(0, p.balance - p.reserved) : null, forms: p.hasVariants, image: p.imageUrl })),
                    ...(work?.items ?? []).map((s: Row): Hit => ({ refType: 'service', refId: s.id, name: s.name, sku: null, kind: 'service', unitPrice: s.price, available: null, image: s.imageUrl })),
                ]);
            }, () => mine === turn.current && setHits([]));
        }, 250);
        return () => clearTimeout(wait);
    }, [words, sellsProducts, sellsServices]);
    const choose = (hit: Hit) => {
        if (hit.forms) {
            setOf(hit);
            setForms(null);
            catalog('variant.list', { productId: hit.refId, status: 'active', perPage: 100 }).then((r) => setForms(r.items.map((v: Row): Hit => ({ refType: 'variant', refId: v.id, name: `${hit.name} (${v.label})`, sku: v.sku, kind: 'physical', unitPrice: v.effectivePrice, available: Math.max(0, v.balance - v.reserved) }))), () => setForms([]));
            return;
        }
        onPick(hit);
        setWords('');
        input.current?.focus();
    };
    const shown = of ? forms : hits;
    const Before = isRtl ? ChevronRight : ChevronLeft;
    return (
        <div>
            <div className="relative">
                <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-carbon-400" aria-hidden />
                <input ref={input} type="search" dir="auto" value={words} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); if (e.key === 'Escape' && words) { e.nativeEvent.stopImmediatePropagation(); setWords(''); } }} aria-label={tr('Add an item to this order', 'أضف بندًا إلى الطلب')} placeholder={tr('Search products and services', 'ابحث في المنتجات والخدمات')} className={cn(inputClass, 'h-10 ps-9')} />
            </div>
            {words.trim() && (
                <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-carbon-200 bg-card p-1" aria-live="polite">
                    {of && <button type="button" onClick={() => setOf(null)} className="mb-1 flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-start text-xs font-medium text-carbon-500 hover:bg-carbon-50"><Before size={14} aria-hidden /><span dir="auto">{tr('Choose a variation of', 'اختر شكلًا من')} {of.name}</span></button>}
                    {!shown ? <p className="px-3 py-3 text-body-sm text-carbon-500">{tr('Searching…', 'جارٍ البحث…')}</p> : !shown.length ? <p className="px-3 py-3 text-body-sm text-carbon-500">{tr('Nothing matches. Check the spelling, or add it to the catalog first.', 'لا توجد نتائج. راجع الكتابة، أو أضفه إلى الكتالوج أولًا.')}</p> : shown.map((hit) => {
                        const gone = hit.available === 0;
                        return (
                            <button key={hit.refType + hit.refId} type="button" disabled={gone} onClick={() => choose(hit)} className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-start hover:bg-carbon-50 focus-visible:bg-carbon-100 focus-visible:outline-none disabled:opacity-50">
                                <span className="min-w-0 flex-1">
                                    <span dir="auto" className="block text-body-sm font-medium text-carbon-900 [overflow-wrap:anywhere]">{hit.name}</span>
                                    <span className="flex flex-wrap items-center gap-x-2 text-xs text-carbon-500">
                                        {hit.sku && <Code>{hit.sku}</Code>}<span>{label(KIND, hit.kind)}</span>
                                        {hit.available !== null && <span>{gone ? tr('None available', 'غير متاح') : tr(`${num(hit.available)} available`, `المتاح ${num(hit.available)}`)}</span>}
                                        {hit.forms && <span>{tr('Has variations', 'له أشكال')}</span>}
                                    </span>
                                </span>
                                <span className="shrink-0 text-body-sm tabular-nums text-carbon-800">{money(hit.unitPrice, currency)}</span>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

/** What can be bought with this item, at its price there. Nobody types that price. */
function Extras({ line, currency, onChange }: { line: Line; currency: string; onChange: (next: Extra[]) => void }) {
    const { tr, lang, money } = useWords();
    // It may fail without stopping the order: then there is just nothing more to offer.
    const { data } = useAction('addition.forItem', { refType: line.refType, refId: line.refId });
    const offers: Row[] = data?.items ?? [];
    // Sold before and no longer offered: it is still on the order, and can be taken off.
    const lost = data ? line.additions.filter((a) => !offers.some((o) => o.additionId === a.additionId)) : [];
    if (!offers.length && !lost.length) return null;
    const patch = (id: string, change: Partial<Extra>) => onChange(line.additions.map((a) => (a.additionId === id ? { ...a, ...change } : a)));
    return (
        <ul aria-label={`${tr('Add-ons of', 'إضافات')} ${line.name}`} className="w-full space-y-2 border-t border-carbon-200 pt-2">
            {lost.map((a) => <li key={a.additionId}><label className="flex items-center gap-2 text-body-sm"><input type="checkbox" className="size-4 shrink-0 accent-pulse-600" checked onChange={() => onChange(line.additions.filter((x) => x !== a))} /><span dir="auto" className="min-w-0 flex-1 [overflow-wrap:anywhere]">{a.name}</span><span className="shrink-0 text-xs text-carbon-500">{tr('no longer offered', 'لم تعد متاحة')}</span></label></li>)}
            {offers.map((o) => {
                const on = line.additions.find((a) => a.additionId === o.additionId);
                const units = on ? on.qty * (on.scales ? Math.max(1, Number(line.qty)) : 1) : 0;
                const asks = on && o.capture === 'text';
                const empty = asks && !o.captureOptional && !on.text?.trim();
                const words = (lang === 'ar' ? o.captureLabel?.ar || o.captureLabel?.en : o.captureLabel?.en || o.captureLabel?.ar) || tr('Text to use', 'النص المطلوب');
                return (
                    <li key={o.additionId}>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm">
                            <label className="flex min-w-0 flex-1 items-center gap-2">
                                <input type="checkbox" className="size-4 shrink-0 accent-pulse-600" checked={Boolean(on)} onChange={() => onChange(on ? line.additions.filter((a) => a !== on) : [...line.additions, { additionId: o.additionId, name: o.name, qty: 1, unitPrice: o.price, text: null, scales: o.scalesWithParent }])} />
                                <span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{o.name}</span>
                                {o.required && <span className="shrink-0 text-xs text-carbon-500">({tr('required', 'مطلوبة')})</span>}
                            </label>
                            {on && o.maxQty > 1 && <input type="number" min={1} max={o.maxQty} aria-label={`${tr('Quantity of', 'كمية')} ${o.name}`} value={on.qty} onChange={(e) => patch(o.additionId, { qty: Math.min(o.maxQty, Math.max(1, Math.trunc(Number(e.target.value)) || 1)) })} className={cn(inputClass, 'h-8 w-16')} />}
                            <span className="shrink-0 tabular-nums text-carbon-600">{o.price <= 0 ? tr('Free', 'مجانًا') : `+${money(on ? units * on.unitPrice : o.price, currency)}`}</span>
                        </div>
                        {asks && (
                            <label className="mt-1.5 block ps-6 text-xs text-carbon-500">
                                {words}{o.captureOptional && ` ${tr('(optional)', '(اختياري)')}`}
                                <input dir="auto" required={!o.captureOptional} maxLength={o.captureMax} aria-invalid={empty || undefined} value={on.text ?? ''} onChange={(e) => patch(o.additionId, { text: e.target.value })} className={cn(inputClass, 'mt-1 h-9')} />
                            </label>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}

export function LineEditor({ lines, currency, onChange, failed }: { lines: Line[]; currency: string; onChange: (next: Line[]) => void; failed: { index: number; text: string } | null }) {
    const { tr, money, num } = useWords();
    const add = (hit: Hit) => {
        // The same thing at another price stays a line of its own, or a discount given before would vanish.
        const same = lines.findIndex((l) => l.refType === hit.refType && l.refId === hit.refId && Number(l.unitPrice) === hit.unitPrice && !l.additions.length);
        onChange(same >= 0 ? lines.map((l, i) => (i === same ? { ...l, qty: Number(l.qty) + 1 } : l)) : [...lines, { key: `${hit.refId}:${Date.now()}`, refType: hit.refType, refId: hit.refId, name: hit.name, sku: hit.sku, available: hit.available, qty: 1, unitPrice: hit.unitPrice, discount: 0, additions: [] }]);
    };
    const set = (index: number, change: Partial<Line>) => onChange(lines.map((l, i) => (i === index ? { ...l, ...change } : l)));
    const typed = (text: string) => (text === '' ? '' : Math.max(0, Number(text)));
    return (
        <div className="space-y-3">
            <Finder currency={currency} onPick={add} />
            {!lines.length && <p className="rounded-lg border border-dashed border-carbon-200 px-4 py-6 text-center text-body-sm text-carbon-500">{tr('No items yet. Search for a product or a service above.', 'لا توجد بنود بعد. ابحث عن منتج أو خدمة بالأعلى.')}</p>}
            <ul className="space-y-2">
                {lines.map((l, i) => {
                    const over = l.available !== null && Number(l.qty) > l.available;
                    const problem = failed?.index === i ? failed.text : over ? tr(`Only ${num(l.available!)} available.`, `المتاح ${num(l.available!)} فقط.`) : '';
                    const box = 'block min-w-0 flex-1 basis-20 text-xs text-carbon-500';
                    return (
                        <li key={l.key} className={cn('flex flex-wrap items-end gap-2 rounded-lg p-3', problem ? 'bg-error-bg' : 'bg-carbon-50')}>
                            <div className="flex w-full items-start justify-between gap-2">
                                <span className="min-w-0"><span dir="auto" className="block text-body-sm font-medium text-carbon-900 [overflow-wrap:anywhere]">{l.name}</span>{l.sku && <Code>{l.sku}</Code>}</span>
                                <Button type="button" variant="ghost" size="sm" className="shrink-0 px-2" aria-label={`${tr('Remove', 'حذف')} ${l.name}`} onClick={() => onChange(lines.filter((_, n) => n !== i))}><Trash2 size={15} /></Button>
                            </div>
                            <label className={box}>{tr('Quantity', 'الكمية')}<input required type="number" min={1} step={1} aria-invalid={Boolean(problem) || undefined} value={l.qty} onChange={(e) => set(i, { qty: typed(e.target.value) })} className={cn(inputClass, 'mt-1 h-9')} /></label>
                            <label className={box}>{tr('Unit price', 'سعر الوحدة')}<input required type="number" min={0} step="0.01" value={l.unitPrice} onChange={(e) => set(i, { unitPrice: typed(e.target.value) })} className={cn(inputClass, 'mt-1 h-9')} /></label>
                            <label className={box}>{tr('Discount', 'الخصم')}<input type="number" min={0} step="0.01" value={l.discount} onChange={(e) => set(i, { discount: typed(e.target.value) })} className={cn(inputClass, 'mt-1 h-9')} /></label>
                            <span className="min-w-24 flex-1 pb-2 text-end text-body-sm font-medium tabular-nums text-carbon-900">{money(Math.max(0, cents(Number(l.qty) * Number(l.unitPrice) - Number(l.discount))), currency)}</span>
                            <Extras line={l} currency={currency} onChange={(additions) => set(i, { additions })} />
                            {problem && <p role="alert" className="w-full text-xs text-red-800 dark:text-red-300">{problem}</p>}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

export function Totals({ lines, rate, currency }: { lines: Line[]; rate: number; currency: string }) {
    const { tr, money, num } = useWords();
    const rows = lines.flatMap((l) => [{ qty: Number(l.qty), price: Number(l.unitPrice), off: Number(l.discount) }, ...l.additions.map((a) => ({ qty: a.qty * (a.scales ? Math.max(1, Number(l.qty)) : 1), price: a.unitPrice, off: 0 }))]);
    const nets = rows.map((r) => Math.max(0, cents(cents(r.qty * r.price) - r.off)));
    const net = cents(nets.reduce((s, n) => s + n, 0));
    const tax = cents(nets.reduce((s, n) => s + cents((n * rate) / 100), 0));
    return (
        <dl role="status" aria-live="polite" className="ms-auto grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1 text-body-sm tabular-nums">
            <dt className="text-carbon-500">{tr('Subtotal', 'المجموع')}</dt><dd className="text-end">{money(net, currency)}</dd>
            <dt className="text-carbon-500">{tr('Tax', 'الضريبة')} {num(rate, 3)}%</dt><dd className="text-end">{money(tax, currency)}</dd>
            <dt className="pt-1 font-semibold text-carbon-900">{tr('Total', 'الإجمالي')}</dt><dd className="pt-1 text-end text-body font-bold text-carbon-900">{money(cents(net + tax), currency)}</dd>
        </dl>
    );
}
