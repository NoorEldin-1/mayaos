'use client';

import { ReactNode, useRef } from 'react';
import Loops from '@components/Brand/Loops';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';
import { curve, spread, weight } from './geometry';
import { Item, Line, lineOf, spoken, Under, useSize } from './parts';

/** Something that goes into the middle or comes out of it. Its amount gives the line its thickness. */
export interface Stream extends Item { amount?: number }
interface Props {
    /** What stands in the middle. Words and a number get the loops around them. */
    core: { value: string; label: string } | ReactNode;
    into: readonly Stream[];
    out: readonly Stream[];
    /** What the two sides are. */
    names: readonly [into: string, out: string];
    picked?: string;
    onPick: (item: Stream) => void;
}
const MOST = 7;
const isWords = (c: Props['core']): c is { value: string; label: string } => Boolean(c && typeof c === 'object' && 'label' in c && 'value' in c);

/** What comes in on one side and goes out on the other, as thick as it is large. */
export function Flow({ core, into, out, names, picked, onPick }: Props) {
    const { isRtl, lang } = useTranslation();
    const box = useRef<HTMLDivElement>(null);
    const { w } = useSize(box);
    const narrow = w > 0 && w < 700;
    const most = Math.max(...[...into, ...out].map((s) => s.amount ?? 0), 0);
    const sides = [into.slice(0, MOST), out.slice(0, MOST)] as const;
    const left = into.length + out.length - sides[0].length - sides[1].length;
    const middle = isWords(core) ? (
        <div className="relative grid size-40 place-items-center text-center">
            <span className="absolute inset-0"><Loops size="100%" thin spin /></span>
            <span className="relative max-w-[74%]"><span dir="auto" className={cn('block font-display font-semibold tabular-nums text-carbon-900', core.value.length > 13 ? 'text-sm' : core.value.length > 8 ? 'text-lg' : 'text-2xl')}>{core.value}</span><span className="block text-xs leading-tight text-carbon-500">{core.label}</span></span>
        </div>
    ) : core;
    const rest = left > 0 && <p className="text-center text-xs text-carbon-500">{lang === 'ar' ? `و${left} أخرى في القائمة بالأسفل` : `${left} more in the list below`}</p>;
    const face = (s: Stream) => (
        <>
            <span className="flex items-baseline justify-between gap-2.5 text-body-sm"><span dir="auto" className="min-w-0 truncate font-semibold text-carbon-900">{s.title}</span>{s.value && <span dir="auto" className="shrink-0 font-semibold tabular-nums text-carbon-900">{s.value}</span>}</span>
            <Under item={s} />
        </>
    );
    const look = (s: Stream) => cn('rounded-2xl border px-3 py-2 text-start transition-colors', s.id === picked ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-card hover:border-carbon-300 hover:bg-carbon-100');
    if (narrow) {
        return (
            <div ref={box} className="space-y-4">
                <div className="flex justify-center">{middle}</div>
                {sides.map((side, k) => side.length > 0 && (
                    <div key={names[k]}>
                        <p className="mb-1.5 text-xs font-semibold text-carbon-500">{names[k]}</p>
                        <div className="space-y-1.5">{side.map((s, i) => (
                            <button key={s.id} type="button" aria-label={spoken(s)} aria-pressed={s.id === picked} onClick={() => onPick(s)} className={cn(look(s), 'relative block w-full overflow-hidden')}>
                                {most > 0 && <span aria-hidden className="absolute inset-x-0 bottom-0 h-1"><span className="block h-full rounded-full" style={{ width: `${((s.amount ?? 0) / most) * 100}%`, background: lineOf(s, i) }} /></span>}
                                {face(s)}
                            </button>
                        ))}</div>
                    </div>
                ))}
                {rest}
            </div>
        );
    }
    const H = Math.max(440, Math.max(sides[0].length, sides[1].length) * 62 + 30);
    const X = (x: number) => (isRtl ? w - x : x);
    const col = Math.min(250, w * 0.29);
    const half = 74;
    return (
        <div ref={box} className="relative" style={{ height: H }}>
            {w > 0 && (
                <>
                    <svg aria-hidden width={w} height={H} className="pointer-events-none absolute inset-0">
                        {sides.map((side, k) => spread(side.length, H - 40, 70).map((y, i) => {
                            const s = side[i];
                            const pull = (i - (side.length - 1) / 2) * 7;
                            const edge = k ? w - col : col;
                            const mid = k ? w / 2 + half : w / 2 - half;
                            return <Line key={s.id} d={curve(X(edge), y + 30, X(mid), H / 2 + 8 + pull)} color={lineOf(s, i)} width={weight(s.amount ?? 0, most, 1.6, 22)} faint={picked !== undefined && picked !== s.id && most > 0} />;
                        }))}
                    </svg>
                    {names.map((n, k) => sides[k].length > 0 && <p key={n} className="absolute top-0 text-xs font-semibold text-carbon-500" style={k ? { insetInlineEnd: 0, width: col } : { insetInlineStart: 0, width: col }}>{n}</p>)}
                    <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: H / 2 + 8 }}>{middle}</div>
                    {sides.map((side, k) => spread(side.length, H - 40, 70).map((y, i) => <button key={side[i].id} type="button" aria-label={spoken(side[i])} aria-pressed={side[i].id === picked} onClick={() => onPick(side[i])} className={cn(look(side[i]), 'absolute -translate-y-1/2')} style={{ top: y + 30, width: col, ...(k ? { insetInlineEnd: 0 } : { insetInlineStart: 0 }) }}>{face(side[i])}</button>))}
                    {rest && <div className="absolute inset-x-0 bottom-0">{rest}</div>}
                </>
            )}
        </div>
    );
}
