'use client';

import { useRef } from 'react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';
import { lanes } from './geometry';
import { Item, lineOf, spoken, State, Under, useSize } from './parts';

/** Something with a time. Without an end it is a moment. */
export interface Span extends Item { from: number; to?: number }
interface Props {
    rows: readonly { id: string; title: string; note?: string; items: readonly Span[] }[];
    from: number;
    to: number;
    marks: readonly { at: number; text: string }[];
    /** Where now is, when it is on the line. */
    now?: number;
    picked?: string;
    onPick: (item: Span) => void;
    none: string;
}
const NAME = 132;
const LEAST = 138;
const TALL = 50;

/** Things on a line of time, in rows, with a mark for now. */
export function Ribbon({ rows, from, to, marks, now, picked, onPick, none }: Props) {
    const { lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const box = useRef<HTMLDivElement>(null);
    const { w } = useSize(box);
    const narrow = w > 0 && w < 700;
    const wide = Math.max(w - NAME, 1);
    const X = (t: number) => ((Math.min(Math.max(t, from), to) - from) / (to - from)) * wide;
    if (narrow) {
        return (
            <div ref={box} className="space-y-4">
                {rows.map((r) => (
                    <div key={r.id}>
                        <p className="mb-1.5 flex items-baseline gap-2 text-body-sm font-semibold text-carbon-900"><span dir="auto" className="truncate">{r.title}</span>{r.note && <span className="text-xs font-normal text-carbon-500">{r.note}</span>}</p>
                        <div className="space-y-1.5 border-s-2 border-carbon-200 ps-3">
                            {r.items.slice(0, 8).map((i) => (
                                <button key={i.id} type="button" aria-label={spoken(i)} aria-pressed={i.id === picked} onClick={() => onPick(i)} className={cn('block min-h-11 w-full rounded-xl border px-3 py-2 text-start', i.id === picked ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-card')}>
                                    <span className="flex items-baseline justify-between gap-2 text-body-sm"><span dir="auto" className="min-w-0 truncate font-semibold">{i.title}</span>{i.value && <span className="shrink-0 tabular-nums">{i.value}</span>}</span><Under item={i} />
                                </button>
                            ))}
                            {!r.items.length && <p className="py-1 text-xs text-carbon-500">{none}</p>}
                            {r.items.length > 8 && <p className="text-xs text-carbon-500">{tr(`${r.items.length - 8} more in the list below`, `و${r.items.length - 8} أخرى في القائمة بالأسفل`)}</p>}
                        </div>
                    </div>
                ))}
            </div>
        );
    }
    return (
        <div ref={box} className="relative overflow-hidden rounded-3xl border border-carbon-200 bg-glass">
            <div className="relative h-9 border-b border-carbon-200" style={{ marginInlineStart: NAME }}>
                {marks.map((m) => <span key={m.at} className="absolute top-2 truncate ps-1.5 text-xs tabular-nums text-carbon-500" style={{ insetInlineStart: X(m.at), maxWidth: wide / marks.length }}>{m.text}</span>)}
            </div>
            {rows.map((r) => {
                // A box is at least as wide as its words need, and stays inside the ribbon.
                const placed = [...r.items].sort((a, b) => a.from - b.from).slice(0, 14).map((i) => { const long = Math.max(LEAST, X(i.to ?? i.from) - X(i.from)); const at = Math.min(X(i.from), wide - long - 4); return { i, from: at, to: at + long + 4, long }; });
                const line = lanes(placed);
                const many = Math.min(4, Math.max(1, ...line.map((l) => l + 1)));
                const drawn = placed.filter((_, k) => line[k] < 4);
                const left = r.items.length - drawn.length;
                return (
                    <div key={r.id} className="relative border-b border-carbon-100 last:border-0" style={{ height: many * TALL + 14 }}>
                        <div className="absolute inset-y-0 start-0 flex flex-col justify-center border-e border-carbon-100 px-3" style={{ width: NAME }}>
                            <p dir="auto" className="truncate text-body-sm font-semibold text-carbon-900">{r.title}</p>
                            {r.note && <p className="truncate text-xs text-carbon-500">{r.note}</p>}
                            {left > 0 && <p className="truncate text-xs text-carbon-500">{tr(`${left} more below`, `و${left} بالأسفل`)}</p>}
                        </div>
                        <div className="absolute inset-y-0 end-0" style={{ insetInlineStart: NAME }}>
                            {marks.map((m) => <span key={m.at} aria-hidden className="absolute inset-y-0 border-s border-carbon-100" style={{ insetInlineStart: X(m.at) }} />)}
                            {!r.items.length && <p className="absolute inset-y-0 start-3 flex items-center text-xs text-carbon-500">{none}</p>}
                            {placed.map((p, k) => line[k] < 4 && (
                                <button
                                    key={p.i.id} type="button" aria-label={spoken(p.i)} aria-pressed={p.i.id === picked} onClick={() => onPick(p.i)}
                                    className={cn('absolute overflow-hidden rounded-xl border px-2.5 text-start transition-colors', p.i.id === picked ? 'z-10 border-blaze-400 bg-carbon-200' : 'border-carbon-200 bg-carbon-100 hover:border-carbon-400')}
                                    style={{ insetInlineStart: p.from, width: p.long, top: 8 + line[k] * TALL, height: TALL - 6 }}
                                >
                                    <span aria-hidden className="absolute inset-y-0 start-0 w-1" style={{ background: lineOf(p.i, k) }} />
                                    <span className="flex items-baseline gap-1.5 text-xs"><span dir="auto" className="min-w-0 truncate font-semibold text-carbon-900">{p.i.title}</span>{p.i.value && <span className="shrink-0 tabular-nums">{p.i.value}</span>}</span>
                                    <span className="flex min-w-0 items-center gap-1 text-xs text-carbon-500">{p.i.when && <span className="shrink-0 tabular-nums">{p.i.when}</span>}{p.i.status && <State tone={p.i.tone}>{p.i.status}</State>}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                );
            })}
            {now !== undefined && now >= from && now <= to && w > 0 && (
                <div aria-hidden className="pointer-events-none absolute inset-y-0 z-20 border-s-2 border-pulse-500" style={{ insetInlineStart: NAME + X(now) }}><span className="absolute start-0 top-1.5 rounded-e-md bg-pulse-600 px-1.5 py-0.5 text-xs font-semibold text-white">{tr('Now', 'الآن')}</span></div>
            )}
        </div>
    );
}
