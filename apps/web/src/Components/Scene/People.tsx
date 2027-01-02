'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';
import { Item, LINE, spoken, State } from './parts';

export interface Team { id: string; title: string; note?: string; people: readonly Item[]; count?: number }
const MOST = 8;
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();

/** Teams as rings, and the people of each around it. */
export function People({ teams, picked, onPick }: { teams: readonly Team[]; picked?: string; onPick: (person: Item) => void }) {
    const { lang } = useTranslation();
    // The rings stop where a name stands.
    const id = useId();
    return (
        <div className="grid grid-cols-1 justify-items-center gap-5 sm:grid-cols-2 2xl:grid-cols-[repeat(auto-fit,minmax(18rem,1fr))]">
            {teams.map((t, k) => {
                const shown = t.people.slice(0, MOST);
                const count = t.count ?? t.people.length;
                const left = count - shown.length;
                const spots = shown.map((_, i) => { const a = ((i / shown.length) * 2 - 0.5) * Math.PI; return [Math.cos(a), Math.sin(a)]; });
                return (
                    <div key={t.id} className="relative aspect-square w-full max-w-[330px]">
                        <svg viewBox="-100 -100 200 200" aria-hidden className="absolute inset-0 size-full"><mask id={`${id}-${k}`} maskUnits="userSpaceOnUse" x={-100} y={-100} width={200} height={200}><rect x={-100} y={-100} width={200} height={200} fill="#fff" />{spots.map(([x, y], i) => <rect key={shown[i].id} x={x * 72 - 25} y={y * 74 + 4} width={50} height={shown[i].status ? 20 : 13} rx={4} fill="#000" />)}</mask><g mask={`url(#${id}-${k})`}><ellipse rx={72} ry={66} fill="none" stroke={LINE[k % 3]} strokeWidth={1.3} transform="rotate(-16)" /><ellipse rx={72} ry={66} fill="none" stroke={LINE[(k + 1) % 3]} strokeWidth={0.8} strokeOpacity={0.5} transform="rotate(44)" /></g></svg>
                        <div className="absolute inset-0 m-auto flex h-20 w-32 flex-col items-center justify-center text-center">
                            <p dir="auto" className="line-clamp-2 w-full break-words text-body-sm font-semibold text-carbon-900">{t.title}</p>
                            <p className="text-xs tabular-nums text-carbon-500">{t.note ?? count}</p>
                            {left > 0 && <p className="text-xs text-carbon-500">{lang === 'ar' ? `و${left} بالأسفل` : `${left} more below`}</p>}
                        </div>
                        {shown.map((p, i) => {
                            return (
                                <button key={p.id} type="button" aria-label={spoken(p)} aria-pressed={p.id === picked} onClick={() => onPick(p)} className="group absolute flex w-[84px] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-0.5 rounded-xl p-1 text-center" style={{ left: `${50 + spots[i][0] * 36}%`, top: `${50 + spots[i][1] * 37}%` }}>
                                    <span className={cn('grid size-10 place-items-center overflow-hidden rounded-full border-2 bg-carbon-100 text-xs font-semibold text-carbon-900 transition-colors', p.id === picked ? 'border-pulse-500' : p.tone === 'warn' ? 'border-blaze-400' : p.tone === 'bad' ? 'border-blaze-500' : 'border-carbon-300 group-hover:border-carbon-500')}>{p.image ? <img src={p.image} alt="" className="size-full object-cover" /> : initials(p.title)}</span>
                                    <span dir="auto" className="block w-full truncate text-xs font-medium text-carbon-900">{p.title}</span>
                                    {p.status && p.tone && p.tone !== 'neutral' && p.tone !== 'good' && <span className="block w-full text-xs leading-none"><State tone={p.tone}>{p.status}</State></span>}
                                </button>
                            );
                        })}
                    </div>
                );
            })}
        </div>
    );
}
