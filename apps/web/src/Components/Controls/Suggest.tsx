'use client';

import { type InputHTMLAttributes, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useBeside } from './Pop';

interface Offer { value: string; label?: string }
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'list' | 'value'> & { offers: readonly Offer[]; value: string; onChange: (e: { target: { value: string } }) => void };
const MOST = 8;

/** A field for any text, with what fits it offered while typing. */
export function Suggest({ offers, value, onChange, onKeyDown, onBlur, onFocus, ...rest }: Props) {
    const id = useId();
    const field = useRef<HTMLInputElement>(null);
    const box = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [at, setAt] = useState(-1);
    const typed = value.trim().toLowerCase();
    const fits = offers.filter((o) => !typed || `${o.value} ${o.label ?? ''}`.toLowerCase().includes(typed)).slice(0, MOST);
    const shown = open && fits.length > 0 && !(fits.length === 1 && fits[0].value === value);
    useBeside(field, box, shown, { width: 'anchor', most: 280, turn: fits.length });
    useEffect(() => { if (!shown) setAt(-1); }, [shown]);
    const take = (o: Offer) => { onChange({ target: { value: o.value } }); setOpen(false); };
    const key = (e: KeyboardEvent<HTMLInputElement>) => {
        onKeyDown?.(e);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!shown) { setOpen(true); return; }
            setAt((n) => (n + (e.key === 'ArrowDown' ? 1 : n < 0 ? 0 : -1) + fits.length) % fits.length);
        } else if (shown && e.key === 'Enter' && at >= 0) { e.preventDefault(); take(fits[at]); } else if (shown && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    };
    return (
        <>
            <input
                {...rest} ref={field} value={value} role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={shown} aria-controls={shown ? id : undefined} aria-activedescendant={shown && at >= 0 ? `${id}${at}` : undefined}
                onChange={(e) => { onChange(e); setOpen(true); setAt(-1); }} onKeyDown={key} onClick={() => setOpen(true)} onFocus={onFocus} onBlur={(e) => { setOpen(false); onBlur?.(e); }}
            />
            {shown && (
                <div ref={box} id={id} popover="manual" role="listbox" aria-label={rest['aria-label']} style={{ inset: 'auto', margin: 0 }} className="fixed z-[90] overflow-y-auto rounded-xl border border-carbon-200 bg-card p-1 text-start text-carbon-900 shadow-lg">
                    {fits.map((o, i) => (
                        // The field keeps the focus, so a press must not take it away first.
                        <div key={o.value} id={`${id}${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()} onClick={() => take(o)} className={cn('cursor-pointer rounded-lg px-2.5 py-2 text-body-sm hover:bg-carbon-100', i === at && 'bg-carbon-100')}>
                            <bdi className="block truncate">{o.value}</bdi>{o.label && o.label !== o.value && <span dir="auto" className="block truncate text-xs text-carbon-500">{o.label}</span>}
                        </div>
                    ))}
                </div>
            )}
        </>
    );
}
