'use client';

import { ChevronDown, type LucideIcon } from 'lucide-react';
import { useRef } from 'react';
import Loops from '@components/Brand/Loops';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';
import { curve, fan, spread } from './geometry';
import { Item, Line, lineOf, LINE, spoken, State, Tone, Under, useSize } from './parts';

export interface Branch { id: string; title: string; note?: string; value?: string; tone?: Tone; icon?: LucideIcon }
interface Props {
    core: { value: string; label: string; /** How many of the three loops are lit. */ lit?: number };
    branches: readonly Branch[];
    active: string;
    onBranch: (id: string) => void;
    /** Null while they are on their way. */
    leaves: readonly Item[] | null;
    picked?: string;
    onLeaf: (item: Item) => void;
    /** What is said when a branch has nothing. */
    none: string;
}
const MOST = 8;

/** A core, its branches, and the things of the branch that is picked. */
export function Tree({ core, branches, active, onBranch, leaves, picked, onLeaf, none }: Props) {
    const { lang, isRtl } = useTranslation();
    const box = useRef<HTMLDivElement>(null);
    const { w } = useSize(box);
    const narrow = w > 0 && w < 760;
    const at = Math.max(0, branches.findIndex((b) => b.id === active));
    const shown = leaves?.slice(0, MOST) ?? null;
    const left = (leaves?.length ?? 0) - MOST;
    const more = left > 0 && <p className="text-xs text-carbon-500">{lang === 'ar' ? `و${left} أخرى في القائمة بالأسفل` : `${left} more in the list below`}</p>;

    const middle = (size: number) => (
        <div className="relative grid shrink-0 place-items-center text-center" style={{ width: size, height: size }}>
            <span className="absolute inset-0"><Loops size="100%" thin spin lit={core.lit} /></span>
            <span className="relative max-w-[70%]"><span className="block font-display text-3xl font-semibold tabular-nums text-carbon-900">{core.value}</span><span className="block text-xs leading-tight text-carbon-500">{core.label}</span></span>
        </div>
    );
    const node = (b: Branch, on: boolean) => {
        const Icon = b.icon;
        return (
            <>
                {Icon ? <Icon size={16} aria-hidden className={cn('shrink-0', on ? 'text-warning' : 'text-carbon-500')} /> : <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: lineOf(b, branches.indexOf(b)) }} />}
                <span className="min-w-0 flex-1"><span dir="auto" className="block truncate text-body-sm font-semibold text-carbon-900">{b.title}</span>{b.note && <span className="block text-xs text-carbon-500"><State tone={b.tone}>{b.note}</State></span>}</span>
                {b.value && <span className="shrink-0 text-body-sm font-semibold tabular-nums text-carbon-900">{b.value}</span>}
            </>
        );
    };
    const face = (on: boolean) => cn('flex items-center gap-2.5 rounded-2xl border px-3 py-2 text-start transition-colors', on ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-card hover:border-carbon-300 hover:bg-carbon-100');

    if (narrow) {
        return (
            <div ref={box} className="space-y-2">
                <div className="flex justify-center pb-2">{middle(132)}</div>
                {branches.map((b, i) => (
                    <div key={b.id}>
                        <button type="button" aria-pressed={i === at} data-branch onClick={() => onBranch(b.id)} className={cn(face(i === at), 'min-h-12 w-full')}>{node(b, i === at)}<ChevronDown size={15} aria-hidden className={cn('shrink-0 text-carbon-500 transition-transform', i === at && 'rotate-180')} /></button>
                        {i === at && (
                            <div className="ms-4 mt-1 space-y-1 border-s-2 border-blaze-400 ps-3">
                                {!shown ? <Waiting /> : !shown.length ? <p className="py-2 text-body-sm text-carbon-500">{none}</p> : shown.map((l) => (
                                    <button key={l.id} type="button" aria-label={spoken(l)} aria-pressed={l.id === picked} onClick={() => onLeaf(l)} className={cn('block min-h-11 w-full rounded-xl px-2.5 py-2 text-start', l.id === picked ? 'bg-carbon-100' : 'hover:bg-carbon-100')}>
                                        <span className="flex items-baseline justify-between gap-2 text-body-sm"><span dir="auto" className="min-w-0 truncate font-semibold text-carbon-900">{l.title}</span>{l.value && <span className="shrink-0 font-semibold tabular-nums">{l.value}</span>}</span>
                                        <Under item={l} />
                                    </button>
                                ))}
                                {more}
                            </div>
                        )}
                    </div>
                ))}
            </div>
        );
    }

    const H = Math.max(500, branches.length * 58 + 16);
    const X = (x: number) => (isRtl ? w - x : x);
    // On a wide page the whole tree opens up, so it does not stand in one half of it.
    const size = w < 900 ? 128 : Math.min(200, Math.max(148, w * 0.1));
    const NODE = Math.min(360, Math.max(196, w * 0.16));
    const rows = spread(branches.length, H, 76);
    const nodeAt = size + Math.max(44, w * 0.06);
    const from = { x: nodeAt + NODE, y: rows[at] ?? H / 2 };
    const reach = Math.min(760, Math.max(56, (w - from.x) * (w > 1300 ? 0.36 : 0.24)));
    const ends = fan(shown?.length || 4, reach, H - 28, from).map((e) => ({ ...e, y: e.y + 14 }));
    const wide = w - from.x - reach - 22;
    return (
        <div ref={box} className="relative" style={{ height: H }}>
            {w > 0 && (
                <>
                    <svg aria-hidden width={w} height={H} className="pointer-events-none absolute inset-0">
                        {rows.map((y, i) => <Line key={branches[i].id} d={curve(X(size - 4), H / 2, X(nodeAt), y)} color={i === at ? LINE[3] : 'rgb(var(--carbon-400))'} width={i === at ? 2 : 1.2} faint={i !== at} />)}
                        {ends.map((e, i) => {
                            const leaf = shown?.[i];
                            if (shown && !leaf) return null;
                            const color = leaf ? lineOf(leaf, Math.floor((i / ends.length) * 3)) : 'rgb(var(--carbon-400))';
                            const on = Boolean(leaf && leaf.id === picked);
                            return <g key={`${active}-${leaf?.id ?? i}`}><Line d={curve(X(from.x), from.y, X(e.x), e.y)} color={color} width={on ? 2.6 : leaf?.tone === 'warn' || leaf?.tone === 'bad' ? 2 : 1.3} faint={!leaf} /><circle cx={X(e.x)} cy={e.y} r={on ? 5.5 : 3.5} fill={color} /></g>;
                        })}
                    </svg>
                    <div className="absolute -translate-y-1/2" style={{ insetInlineStart: 0, top: H / 2 }}>{middle(size)}</div>
                    {branches.map((b, i) => <button key={b.id} type="button" aria-pressed={i === at} data-branch onClick={() => onBranch(b.id)} className={cn(face(i === at), 'absolute -translate-y-1/2')} style={{ insetInlineStart: nodeAt, top: rows[i], width: NODE }}>{node(b, i === at)}</button>)}
                    {!shown && ends.map((e, i) => <span key={i} aria-hidden className="absolute h-8 w-40 -translate-y-1/2 animate-pulse rounded-lg bg-carbon-100" style={{ insetInlineStart: e.x + 14, top: e.y }} />)}
                    {shown?.map((l, i) => (
                        <button
                            key={`${active}-${l.id}`} type="button" aria-label={spoken(l)} aria-pressed={l.id === picked} onClick={() => onLeaf(l)}
                            className={cn('absolute -translate-y-1/2 rounded-xl px-2 py-1 text-start transition-colors animate-in fade-in-0 duration-300 motion-reduce:animate-none', l.id === picked ? 'bg-carbon-100' : 'hover:bg-carbon-100')}
                            style={{ insetInlineStart: ends[i].x + 8, top: ends[i].y, maxWidth: wide + (from.x + reach - ends[i].x), animationDelay: `${i * 25}ms`, animationFillMode: 'backwards' }}
                        >
                            <span className="flex items-baseline gap-2.5 text-body-sm"><span dir="auto" className="min-w-0 truncate font-semibold text-carbon-900">{l.title}</span>{l.value && <span className="shrink-0 font-semibold tabular-nums text-carbon-900">{l.value}</span>}</span>
                            <Under item={l} />
                        </button>
                    ))}
                    {shown?.length === 0 && <p className="absolute max-w-56 -translate-y-1/2 text-body-sm text-carbon-500" style={{ insetInlineStart: from.x + 28, top: from.y }}>{none}</p>}
                    {more && <div className="absolute bottom-0 end-0">{more}</div>}
                </>
            )}
        </div>
    );
}

const Waiting = () => <div aria-hidden className="space-y-2 py-2">{[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded-xl bg-carbon-100" />)}</div>;
