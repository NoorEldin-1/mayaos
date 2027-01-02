'use client';

import { cn } from '@/lib/utils';
import { Item, LINE, spoken, Under } from './parts';

/** A shelf or a room: how full it is, from 0 to 1. Null when that is not known. */
export interface Bay extends Item { full: number | null }

/** One block seen from a corner, filled from the floor up. */
function Block({ full, tone }: { full: number | null; tone?: Item['tone'] }) {
    const high = 34;
    const fill = (full ?? 0) * high;
    const color = tone === 'bad' ? LINE[0] : tone === 'warn' ? LINE[3] : LINE[2];
    const top = (y: number) => `M50 ${y}L92 ${y + 21}L50 ${y + 42}L8 ${y + 21}Z`;
    return (
        <svg viewBox="0 0 100 92" aria-hidden className="mx-auto h-20 w-24">
            <path d={top(high + 10)} fill="rgb(var(--carbon-200))" />
            {fill > 0 && (
                <>
                    <path d={`M8 ${31 + high - fill}V${31 + high}L50 ${52 + high}V${52 + high - fill}Z`} fill={color} fillOpacity={0.62} />
                    <path d={`M92 ${31 + high - fill}V${31 + high}L50 ${52 + high}V${52 + high - fill}Z`} fill={color} fillOpacity={0.42} />
                    <path d={top(10 + high - fill)} fill={color} fillOpacity={0.9} />
                </>
            )}
            <path d={`${top(10)}M8 31V${31 + high}L50 ${52 + high}L92 ${31 + high}V31M50 52V${52 + high}`} fill="none" stroke="rgb(var(--carbon-400))" strokeOpacity={0.6} strokeWidth={1} />
        </svg>
    );
}

/** The places of a warehouse as they stand on the floor. */
export function Floor({ rooms, picked, onPick, none }: { rooms: readonly { id: string; title: string; note?: string; bays: readonly Bay[] }[]; picked?: string; onPick: (bay: Bay) => void; none: string }) {
    return (
        <div className="space-y-4">
            {rooms.map((r) => (
                <div key={r.id} className="rounded-3xl border border-carbon-200 bg-glass p-4">
                    <p className="mb-3 flex flex-wrap items-baseline gap-x-2 text-body-sm font-semibold text-carbon-900"><span dir="auto">{r.title}</span>{r.note && <span className="text-xs font-normal text-carbon-500">{r.note}</span>}</p>
                    {!r.bays.length ? <p className="text-body-sm text-carbon-500">{none}</p> : (
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]">
                            {r.bays.slice(0, 12).map((b) => (
                                <button key={b.id} type="button" aria-label={spoken(b)} aria-pressed={b.id === picked} onClick={() => onPick(b)} className={cn('min-w-0 rounded-2xl border px-3 pb-3 pt-1 text-start transition-colors', b.id === picked ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-card hover:border-carbon-300 hover:bg-carbon-100')}>
                                    <Block full={b.full} tone={b.tone} />
                                    <span className="flex items-baseline justify-between gap-2 text-body-sm"><span dir="auto" className="min-w-0 truncate font-semibold text-carbon-900">{b.title}</span>{b.value && <span className="shrink-0 font-semibold tabular-nums">{b.value}</span>}</span>
                                    <Under item={b} className="flex-wrap" />
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
}
