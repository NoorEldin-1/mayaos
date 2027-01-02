'use client';

import { ReactNode, useId, useRef } from 'react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';
import { Item, LINE, spoken, Under, useSize } from './parts';

export interface Stop { id: string; title: string; /** Counted and added up, in words. */ value?: string; note?: string; items: readonly Item[]; /** The true number, when only some are drawn. */ count?: number }
interface Props { stops: readonly Stop[]; picked?: string; onPick: (item: Item) => void; none: string; /** Beside a thing: for example what moves it on. */ beside?: (item: Item) => ReactNode }
const MOST = 5;

/** The line over the stages, with a light at each one that holds something. */
export function Rail({ w, full }: { w: number; full: readonly boolean[] }) {
    const { isRtl } = useTranslation();
    const id = useId();
    const col = full.length ? w / full.length : 0;
    const X = (x: number) => (isRtl ? w - x : x);
    const line = full.map((_, i) => ({ x: X(col * (i + 0.5)), y: 30 + (i % 2 ? 10 : 0) }));
    return (
        <svg aria-hidden width={w} height={60} className="pointer-events-none absolute inset-x-0 top-0">
            <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1={X(0)} x2={X(w)}><stop stopColor={LINE[3]} /><stop offset=".35" stopColor={LINE[0]} /><stop offset=".7" stopColor={LINE[1]} /><stop offset="1" stopColor={LINE[2]} /></linearGradient></defs>
            <path fill="none" stroke={`url(#${id})`} strokeWidth={2} d={line.map((p, i) => (i ? `C${(line[i - 1].x + p.x) / 2} ${line[i - 1].y} ${(line[i - 1].x + p.x) / 2} ${p.y} ${p.x} ${p.y}` : `M${p.x} ${p.y}`)).join('')} />
            {line.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={full[i] ? 7 : 5} fill={full[i] ? LINE[3] : 'rgb(var(--carbon-300))'} stroke="rgb(var(--carbon-50))" strokeWidth={3} />)}
        </svg>
    );
}

/** Work that moves from one stage to the next: the stages on a line, and what is at each of them. */
export function Track({ stops, picked, onPick, none, beside }: Props) {
    const { lang } = useTranslation();
    const box = useRef<HTMLDivElement>(null);
    const { w } = useSize(box);
    const narrow = w > 0 && w < 720;
    return (
        <div ref={box} className="relative min-w-0">
            {!narrow && w > 0 && <Rail w={w} full={stops.map((s) => s.items.length > 0)} />}
            <div className={cn(narrow ? 'space-y-4' : 'grid gap-2.5 pt-14')} style={narrow ? undefined : { gridTemplateColumns: `repeat(${stops.length}, minmax(0, 1fr))` }}>
                {stops.map((s) => {
                    const count = s.count ?? s.items.length;
                    return (
                        <div key={s.id} className="min-w-0">
                            <div className={cn('mb-2.5', !narrow && 'text-center')}>
                                <p className="truncate text-body-sm font-semibold text-carbon-900">{s.title} <span className="tabular-nums text-carbon-500">{count}</span></p>
                                {s.value && <p dir="auto" className="truncate text-xs font-medium tabular-nums text-carbon-600">{s.value}</p>}
                                {s.note && <p className="truncate text-xs text-carbon-500">{s.note}</p>}
                            </div>
                            <div className="space-y-2">
                                {s.items.slice(0, MOST).map((i) => (
                                    <div key={i.id} className={cn('rounded-2xl border transition-colors', i.id === picked ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-card hover:border-carbon-300')}>
                                        <button type="button" aria-label={spoken(i)} aria-pressed={i.id === picked} onClick={() => onPick(i)} className="block min-h-11 w-full rounded-2xl px-3 py-2.5 text-start">
                                            <span dir="auto" className="line-clamp-2 break-words text-body-sm font-semibold text-carbon-900">{i.title}</span>
                                            {i.value && <span dir="auto" className="mt-0.5 block truncate text-body-sm font-semibold tabular-nums text-carbon-700">{i.value}</span>}
                                            <Under item={i} className="mt-1 flex-wrap" />
                                        </button>
                                        {beside?.(i)}
                                    </div>
                                ))}
                                {!s.items.length && <p className="rounded-2xl border border-dashed border-carbon-200 px-3 py-4 text-center text-xs text-carbon-500">{none}</p>}
                                {count > MOST && <p className="text-center text-xs text-carbon-500">{lang === 'ar' ? `و${count - MOST} أخرى بالأسفل` : `${count - MOST} more below`}</p>}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
