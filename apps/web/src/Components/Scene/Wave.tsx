'use client';

import { cn } from '@/lib/utils';
import { LINE } from './parts';

export interface Bar { id: string; label: string; value: number; /** Said for a screen reader, and written above the bar. */ text: string; now?: boolean }

/** Bars around one line, as a sound looks: every one is a real amount with its name under it. */
export function Wave({ bars, picked, onPick, label }: { bars: readonly Bar[]; picked?: string; onPick?: (bar: Bar) => void; label: string }) {
    const most = Math.max(...bars.map((b) => b.value), 1);
    const every = Math.ceil(bars.length / 12);
    return (
        <div role="group" aria-label={label} className="rounded-3xl border border-carbon-200 bg-glass px-3 py-4 sm:px-5">
            <div className="flex h-56 items-stretch gap-[2px] sm:gap-1">
                {bars.map((b, i) => {
                    const on = b.id === picked;
                    return (
                        <button key={b.id} type="button" disabled={!onPick} aria-pressed={on} aria-label={`${b.label}: ${b.text}`} title={`${b.label}: ${b.text}`} onClick={() => onPick?.(b)} className="group relative flex min-w-0 flex-1 flex-col items-center justify-center rounded-lg hover:bg-carbon-100">
                            {b.value > 0 && <span className={cn('mb-1 text-xs font-semibold tabular-nums max-sm:hidden', on ? 'text-warning' : 'text-carbon-600')}>{b.value}</span>}
                            <span aria-hidden className="w-[62%] max-w-4 rounded-full transition-[height]" style={{ height: `${b.value ? 10 + (b.value / most) * 62 : 3}%`, background: on || b.now ? LINE[3] : b.value ? LINE[1 + (i % 2)] : 'rgb(var(--carbon-300))' }} />
                        </button>
                    );
                })}
            </div>
            <div aria-hidden className="mt-2 flex gap-[2px] sm:gap-1">{bars.map((b, i) => <span key={b.id} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center text-xs tabular-nums text-carbon-500">{i % every === 0 ? b.label : ''}</span>)}</div>
        </div>
    );
}
