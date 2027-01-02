'use client';

import { cn } from '@/lib/utils';
import { Item, LINE, spoken, Under } from './parts';

/** Things known by their picture: large photos with the name, the amount and the state under each. */
export function Wall({ items, picked, onPick }: { items: readonly Item[]; picked?: string; onPick: (item: Item) => void }) {
    return (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]">
            {items.map((i, k) => (
                <button key={i.id} type="button" aria-label={spoken(i)} aria-pressed={i.id === picked} onClick={() => onPick(i)} className={cn('group min-w-0 overflow-hidden rounded-2xl border text-start transition-colors', i.id === picked ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-card hover:border-carbon-300')}>
                    <span className="block aspect-[4/3] overflow-hidden bg-carbon-100">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {i.image ? <img src={i.image} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" /> : (
                            <span aria-hidden className="relative grid size-full place-items-center">
                                <svg viewBox="-100 -75 200 150" className="absolute inset-0 size-full"><ellipse rx={58} ry={42} fill="none" stroke={LINE[k % 3]} strokeOpacity={0.5} transform="rotate(-18)" /><ellipse rx={58} ry={42} fill="none" stroke={LINE[(k + 1) % 3]} strokeOpacity={0.35} transform="rotate(38)" /></svg>
                                <span className="relative font-display text-2xl font-semibold uppercase text-carbon-500">{[...i.title.trim()].slice(0, 2).join('')}</span>
                            </span>
                        )}
                    </span>
                    <span className="block px-3 py-2.5">
                        <span dir="auto" className="line-clamp-2 break-words text-body-sm font-semibold text-carbon-900">{i.title}</span>
                        {i.value && <span dir="auto" className="mt-0.5 block truncate text-body-sm font-semibold tabular-nums text-carbon-700">{i.value}</span>}
                        <Under item={i} className="mt-1 flex-wrap" />
                    </span>
                </button>
            ))}
        </div>
    );
}
