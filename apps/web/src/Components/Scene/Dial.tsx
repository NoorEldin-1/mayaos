'use client';

import { cn } from '@/lib/utils';
import { LINE } from './parts';

const TICKS = 48;
const START = 135;
const SWEEP = 270;

/** A measure on a round scale: the marks that are reached are lit. */
export function Dial({ value, max = 100, text, label, note, size = 220, tone }: { value: number | null; max?: number; text?: string; label: string; note?: string; size?: number; tone?: 'warn' | 'bad' }) {
    const share = value === null || !max ? 0 : Math.max(0, Math.min(1, value / max));
    const lit = Math.round(share * TICKS);
    return (
        <div role="img" aria-label={`${label}: ${text ?? value ?? '—'}${note ? `. ${note}` : ''}`} className="relative grid shrink-0 place-items-center text-center" style={{ width: size, height: size }}>
            <svg viewBox="-100 -100 200 200" aria-hidden className="absolute inset-0 size-full">
                {Array.from({ length: TICKS + 1 }, (_, i) => {
                    const long = i % 6 === 0;
                    const color = tone === 'bad' ? LINE[0] : tone === 'warn' ? LINE[3] : i < TICKS * 0.33 ? LINE[3] : i < TICKS * 0.66 ? LINE[0] : LINE[1];
                    return <line key={i} x1={long ? 76 : 82} x2={94} transform={`rotate(${START + (i / TICKS) * SWEEP})`} stroke={i <= lit && value !== null && (share > 0 || i === 0) ? color : 'rgb(var(--carbon-300))'} strokeWidth={long ? 3.4 : 2.4} strokeLinecap="round" />;
                })}
            </svg>
            <div className="max-w-[62%]">
                <p dir="auto" className={cn('font-display font-semibold tabular-nums leading-none text-carbon-900', size > 180 ? 'text-4xl' : 'text-2xl')}>{text ?? value ?? '—'}</p>
                <p className="mt-1.5 text-xs leading-tight text-carbon-500">{label}</p>
                {note && <p className="mt-1 text-xs text-carbon-600">{note}</p>}
            </div>
        </div>
    );
}
