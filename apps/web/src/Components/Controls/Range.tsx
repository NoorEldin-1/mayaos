'use client';

import { ComponentPropsWithoutRef, KeyboardEvent, PointerEvent, useRef } from 'react';
import { cn } from '@/lib/utils';
import { Changed, changed } from './events';

export type RangeProps = Omit<ComponentPropsWithoutRef<'button'>, 'onChange' | 'value' | 'type'> & { value: string | number; min?: string | number; max?: string | number; step?: string | number; onChange?: (e: Changed<HTMLButtonElement>) => void };

/** A value between two ends: dragged, pressed on, or moved with the arrows. */
export function Range({ value, min = 0, max = 100, step = 1, onChange, disabled, className, name, ...rest }: RangeProps) {
    const button = useRef<HTMLButtonElement>(null);
    const [lo, hi, by, now] = [Number(min), Number(max), Number(step) || 1, Number(value)];
    const share = ((Math.min(hi, Math.max(lo, now)) - lo) / (hi - lo || 1)) * 100;
    const say = (n: number) => {
        const next = Number(Math.min(hi, Math.max(lo, lo + Math.round((n - lo) / by) * by)).toFixed(6));
        if (next !== now && !disabled) onChange?.(changed(String(next), { name, type: 'range', from: button.current }));
    };
    const drag = (e: PointerEvent) => {
        const at = button.current!.getBoundingClientRect();
        const part = (e.clientX - at.left) / at.width;
        say(lo + (document.documentElement.dir === 'rtl' ? 1 - part : part) * (hi - lo));
    };
    const keys = (e: KeyboardEvent) => {
        const side = document.documentElement.dir === 'rtl' ? -1 : 1;
        const to: Record<string, number> = { ArrowRight: now + by * side, ArrowLeft: now - by * side, ArrowUp: now + by, ArrowDown: now - by, PageUp: now + by * 10, PageDown: now - by * 10, Home: lo, End: hi };
        if (to[e.key] === undefined) return;
        e.preventDefault();
        say(to[e.key]);
    };
    return (
        <button
            {...rest} ref={button} type="button" role="slider" aria-valuemin={lo} aria-valuemax={hi} aria-valuenow={now} data-value={now} disabled={disabled} onKeyDown={keys}
            onPointerDown={(e) => { if (disabled) return; e.currentTarget.setPointerCapture(e.pointerId); drag(e); }} onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && drag(e)}
            className={cn('relative block h-6 w-full cursor-pointer touch-none rounded-full focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-50', className)}
        >
            <span aria-hidden className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-carbon-200"><span className="block h-full rounded-full bg-pulse-600" style={{ width: `${share}%` }} /></span>
            <span aria-hidden className="absolute top-1/2 size-[18px] -translate-y-1/2 rounded-full border-2 border-pulse-600 bg-white shadow-card" style={{ insetInlineStart: `calc(${share}% - ${(share / 100) * 18}px)` }} />
        </button>
    );
}
