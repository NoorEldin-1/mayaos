'use client';

/** The table, the menu of a row and the pages that every list of the catalog shares. */
import { Check, Select } from '@components/Controls';
import { ChevronLeft, ChevronRight, MoreHorizontal } from 'lucide-react';
import { KeyboardEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { Badge, inputClass, Row, Tone, useWords } from '../kit';
import { useFieldWords } from './words';

export interface Item { label: string; act: () => void; danger?: boolean; off?: boolean }

/** Drawn over the page, because a table that scrolls sideways would cut it. */
export function Menu({ label, items, children }: { label: string; items: Item[]; children?: ReactNode }) {
    const { isRtl } = useWords();
    const button = useRef<HTMLButtonElement>(null);
    const list = useRef<HTMLDivElement>(null);
    const [at, setAt] = useState<React.CSSProperties | null>(null);
    const close = (back = true) => { setAt(null); if (back) button.current?.focus(); };
    const open = () => {
        const r = button.current!.getBoundingClientRect();
        const height = items.length * 36 + 12;
        const below = r.bottom + height + 8 < window.innerHeight;
        setAt({ position: 'fixed', ...(below ? { top: r.bottom + 4 } : { bottom: window.innerHeight - r.top + 4 }), ...(isRtl ? { left: Math.max(8, r.left) } : { right: Math.max(8, window.innerWidth - r.right) }) });
    };
    useEffect(() => {
        if (!at) return;
        list.current?.querySelector('button')?.focus();
        const away = (e: Event) => { if (!(e.target instanceof Node && (list.current?.contains(e.target) || button.current?.contains(e.target)))) setAt(null); };
        const gone = () => setAt(null);
        // The page may still be settling from the scroll that brought the button here: only a button that moves closes its menu.
        const top = button.current?.getBoundingClientRect().top;
        const scrolled = (e: Event) => { if (button.current?.getBoundingClientRect().top !== top) away(e); };
        document.addEventListener('pointerdown', away);
        window.addEventListener('scroll', scrolled, true);
        window.addEventListener('resize', gone);
        return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('scroll', scrolled, true); window.removeEventListener('resize', gone); };
    }, [at]);
    const onKey = (e: KeyboardEvent) => {
        const all = [...(list.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
        const here = all.indexOf(document.activeElement as HTMLButtonElement);
        const to = { ArrowDown: here + 1, ArrowUp: here - 1 + all.length, Home: 0, End: all.length - 1 }[e.key];
        if (to !== undefined) { e.preventDefault(); all[to % all.length]?.focus(); }
        if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); }
    };
    return (
        <>
            <button ref={button} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={Boolean(at)} onClick={() => (at ? close() : open())} className="inline-flex h-8 items-center justify-center gap-2 rounded-lg px-2 text-carbon-600 transition-colors hover:bg-carbon-100 hover:text-carbon-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">{children ?? <MoreHorizontal size={16} />}</button>
            {at && createPortal(
                <div ref={list} role="menu" aria-label={label} style={at} onKeyDown={onKey} className="z-40 min-w-44 max-w-[calc(100vw-16px)] rounded-xl border border-carbon-200 bg-card p-1.5 shadow-modal">
                    {items.map((i) => <button key={i.label} type="button" role="menuitem" disabled={i.off} onClick={() => { close(); i.act(); }} className={cn('block h-9 w-full rounded-md px-3 text-start text-sm hover:bg-carbon-50 focus:bg-carbon-100 focus:outline-none disabled:opacity-40', i.danger ? 'text-error' : 'text-carbon-800')}>{i.label}</button>)}
                </div>, document.body)}
        </>
    );
}

export interface Col { key: string; label: string; end?: boolean; cell: (row: Row) => ReactNode }

/** A table on wide screens and cards on phones. The first column names the row. */
export function Table({ cols, rows, name, idOf = (r) => r.id, menu, picked, onPick }: { cols: Col[]; rows: Row[]; name: (row: Row) => string; idOf?: (row: Row) => string; menu?: (row: Row) => Item[]; picked?: string[]; onPick?: (ids: string[]) => void }) {
    const { tr } = useWords();
    const box = 'size-4 shrink-0 accent-pulse-600';
    const tick = (row: Row) => onPick && <Check type="checkbox" className={box} aria-label={`${tr('Select', 'تحديد')} ${name(row)}`} checked={picked!.includes(idOf(row))} onChange={() => onPick(picked!.includes(idOf(row)) ? picked!.filter((x) => x !== idOf(row)) : [...picked!, idOf(row)])} />;
    const actions = (row: Row) => { const items = menu?.(row) ?? []; return items.length > 0 && <Menu label={`${tr('Actions for', 'إجراءات')} ${name(row)}`} items={items} />; };
    const all = rows.length > 0 && rows.every((r) => picked?.includes(idOf(r)));
    const every = onPick && <Check type="checkbox" className={box} aria-label={tr('Select all on this page', 'تحديد كل الصفحة')} checked={all} onChange={() => onPick(all ? [] : rows.map(idOf))} />;
    return (
        <>
            <div className="relative hidden overflow-x-auto rounded-2xl border border-carbon-200 bg-card md:block">
                <table className="w-full text-body-sm">
                    <thead>
                        <tr className="border-b border-carbon-100 text-xs text-carbon-500">
                            {onPick && <th className="w-10 ps-4">{every}</th>}
                            {cols.map((c) => <th key={c.key} scope="col" className={cn('whitespace-nowrap px-4 py-3 font-medium', c.end ? 'text-end' : 'text-start')}>{c.label}</th>)}
                            {menu && <th scope="col" className="w-12 px-2"><span className="sr-only">{tr('Actions', 'إجراءات')}</span></th>}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => (
                            <tr key={idOf(row)} className="border-b border-carbon-100 last:border-0 hover:bg-carbon-50">
                                {onPick && <td className="ps-4">{tick(row)}</td>}
                                {cols.map((c, i) => <td key={c.key} className={cn('px-4 py-3 text-carbon-600', c.end && 'text-end tabular-nums')}><div className={cn(i === 0 ? 'min-w-44 max-w-xs' : 'max-w-56 break-words', c.end && 'ms-auto')}>{c.cell(row)}</div></td>)}
                                {menu && <td className="px-2">{actions(row)}</td>}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div className="space-y-3 md:hidden">
                {onPick && <label className="flex items-center gap-2 px-1 text-xs text-carbon-600">{every}{tr('Select all on this page', 'تحديد كل الصفحة')}</label>}
                <ul className="space-y-3">
                    {rows.map((row) => (
                        <li key={idOf(row)} className="rounded-2xl border border-carbon-200 bg-card p-4">
                            <div className="flex items-start gap-3">
                                {onPick && <span className="pt-1">{tick(row)}</span>}
                                <div className="min-w-0 flex-1">{cols[0].cell(row)}</div>
                                {actions(row)}
                            </div>
                            <dl className="mt-3 space-y-1.5 text-body-sm">
                                {cols.slice(1).map((c) => <div key={c.key} className="flex items-start justify-between gap-4"><dt className="shrink-0 text-carbon-500">{c.label}</dt><dd className="min-w-0 text-end tabular-nums text-carbon-800 [overflow-wrap:anywhere]">{c.cell(row)}</dd></div>)}
                            </dl>
                        </li>
                    ))}
                </ul>
            </div>
        </>
    );
}

export function Pager({ page, perPage, total, go, setPerPage }: { page: number; perPage: number; total: number; go: (page: number) => void; setPerPage?: (n: number) => void }) {
    const { tr, num, isRtl } = useWords();
    const last = Math.max(1, Math.ceil(total / perPage));
    if (last === 1 && !setPerPage) return null;
    const arrows = isRtl ? [ChevronRight, ChevronLeft] : [ChevronLeft, ChevronRight];
    const [Before, After] = arrows;
    return (
        <nav aria-label={tr('Pages', 'الصفحات')} className="flex flex-wrap items-center justify-between gap-3 text-body-sm tabular-nums text-carbon-600">
            <span className="text-xs">{tr(`${num((page - 1) * perPage + 1)}–${num(Math.min(page * perPage, total))} of ${num(total)}`, `${num((page - 1) * perPage + 1)}–${num(Math.min(page * perPage, total))} من ${num(total)}`)}</span>
            <span className="flex items-center gap-3">
                {setPerPage && (
                    <label className="flex items-center gap-2 text-xs">{tr('Rows', 'الصفوف')}
                        <Select value={perPage} onChange={(e) => setPerPage(Number(e.target.value))} className={cn(inputClass, 'h-8 w-auto')}>{SIZES.map((n) => <option key={n} value={n}>{n}</option>)}</Select>
                    </label>
                )}
                {last > 1 && (
                    <>
                        <Button variant="secondary" size="sm" aria-label={tr('Previous page', 'الصفحة السابقة')} disabled={page <= 1} onClick={() => go(page - 1)}><Before size={16} /></Button>
                        {page} / {last}
                        <Button variant="secondary" size="sm" aria-label={tr('Next page', 'الصفحة التالية')} disabled={page >= last} onClick={() => go(page + 1)}><After size={16} /></Button>
                    </>
                )}
            </span>
        </nav>
    );
}

const SIZES = [10, 20, 50, 100];
/** How many rows somebody likes to see, remembered in this browser. */
export function usePageSize(list: string): [number, (n: number) => void] {
    const key = `kha.rows.${list}`;
    const [size, setSize] = useState(() => { const kept = Number(localStorage.getItem(key)); return SIZES.includes(kept) ? kept : 20; });
    return [size, (n) => { localStorage.setItem(key, String(n)); setSize(n); }];
}

/* ── Small marks ──────────────────────────────────────────────────────── */

const STOCK: Record<string, Tone> = { in_stock: 'good', low_stock: 'warn', out_of_stock: 'bad', discontinued: 'neutral', quarantine: 'info' };
export function StockBadge({ value }: { value: string }) {
    const { own } = useFieldWords();
    return <Badge tone={STOCK[value] ?? 'neutral'}>{own('stockStatus', value)}</Badge>;
}
export function StateBadge({ value }: { value: string }) {
    const { own } = useFieldWords();
    return <Badge tone={value === 'active' ? 'good' : value === 'maintenance' ? 'warn' : 'neutral'}>{own('status', value)}</Badge>;
}
export const Code = ({ children }: { children: ReactNode }) => <span dir="ltr" className="min-w-0 font-mono text-xs text-carbon-600 [overflow-wrap:anywhere]">{children}</span>;
/** WH1 · R2-S9 */
export const placeOf = (warehouse?: string | null, bin?: string | null): string => [warehouse, bin].filter(Boolean).join(' · ');
