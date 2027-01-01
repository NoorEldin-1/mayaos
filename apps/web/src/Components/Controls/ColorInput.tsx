'use client';

import { ComponentPropsWithoutRef, useRef, useState } from 'react';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import { Changed, changed } from './events';
import { Pop } from './Pop';

// For the brands of our customers, so these are not the colours of MayaOS: every hue in three strengths, and greys. brand-ok
const READY = [0, 24, 42, 90, 145, 174, 205, 226, 262, 292, 330].flatMap((h) => [40, 52, 66].map((l) => hex(h, 72, l))).concat('#000000', '#4b5563', '#ffffff');
function hex(h: number, s: number, l: number): string {
    const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
    return `#${[0, 8, 4].map((n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }).join('')}`;
}

export type ColorInputProps = Omit<ComponentPropsWithoutRef<'button'>, 'onChange' | 'value' | 'type'> & { value: string; onChange?: (e: Changed<HTMLButtonElement>) => void };

/** A colour: one of the ready ones, or any by its code. */
export function ColorInput({ value, onChange, className, name, ...rest }: ColorInputProps) {
    const { lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const button = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const [typed, setTyped] = useState<string | null>(null);
    const say = (v: string) => onChange?.(changed(v, { name, type: 'color', from: button.current }));
    const type = (text: string) => { setTyped(text); const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(text.trim()); if (m) say(`#${(m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]).toLowerCase()}`); };
    return (
        <>
            <button {...rest} ref={button} type="button" data-kind="color" data-value={value} aria-haspopup="true" aria-expanded={open} onClick={() => { setTyped(null); setOpen(!open); }} className={cn('overflow-hidden focus-visible:ring-2 focus-visible:ring-ring/60', className)}>
                <span aria-hidden className="block size-full rounded-[inherit] border border-carbon-900/15" style={{ background: value }} />
            </button>
            <Pop anchor={button} open={open} onClose={() => setOpen(false)} width={232} most={360}>
                <div role="group" aria-label={tr('Choose a colour', 'اختر اللون')} className="overflow-y-auto p-3">
                    <div className="grid grid-cols-9 gap-1.5 max-sm:grid-cols-6 max-sm:gap-2.5">
                        {READY.map((c) => <button key={c} type="button" aria-label={c} aria-pressed={c === value.toLowerCase()} onClick={() => { say(c); setTyped(null); }} className={cn('aspect-square rounded-md border border-carbon-900/15', c === value.toLowerCase() && 'ring-2 ring-carbon-900 ring-offset-1 ring-offset-card')} style={{ background: c }} />)}
                    </div>
                    <label className="mt-3 flex items-center gap-2 text-xs text-carbon-600">{tr('Code', 'الرمز')}<input dir="ltr" value={typed ?? value} maxLength={7} spellCheck={false} onChange={(e) => type(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setOpen(false); button.current?.focus(); } }} className="h-9 w-full min-w-0 rounded-lg border border-carbon-200 bg-card px-2.5 font-mono text-sm text-carbon-900 outline-none focus:border-carbon-400" /></label>
                </div>
            </Pop>
        </>
    );
}
