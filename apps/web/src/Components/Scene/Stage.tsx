'use client';

import { List, Orbit } from 'lucide-react';
import { MouseEvent, ReactNode, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';

interface Props {
    /** Names the choice between scene and list, kept for each section. */
    id: string;
    /** What the scene shows, for a screen reader. */
    label: string;
    scene: ReactNode;
    panel: ReactNode;
    /** The strip of numbers above the scene. */
    kpis?: ReactNode;
    /** Every detail: under the scene, and alone in the list view. */
    list?: ReactNode;
    toolbar?: ReactNode;
    /** Nothing to draw yet: this stands in for scene and panel. */
    empty?: ReactNode;
    /** The scene needs the whole line, so the details stand under it until the screen is very wide. */
    broad?: boolean;
}

/** The work of a section as a picture with names and numbers on it, the details of what is picked, and the full list. */
export function Stage({ id, label, scene, panel, kpis, list, toolbar, empty, broad }: Props) {
    const { lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const key = `maya.view.${id}`;
    const beside = useRef<HTMLElement>(null);
    /** Where the details stand under the scene, picking something brings them into view. */
    const show = (e: MouseEvent) => {
        if (!(e.target as Element).closest('button[aria-pressed]:not([data-branch])')) return;
        requestAnimationFrame(() => {
            const at = beside.current?.getBoundingClientRect();
            if (at && at.top > window.innerHeight - 160) beside.current!.scrollIntoView({ block: at.height > window.innerHeight - 200 ? 'start' : 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        });
    };
    const [view, setView] = useState<'scene' | 'list'>(() => (typeof window !== 'undefined' && window.localStorage.getItem(key) === 'list' ? 'list' : 'scene'));
    const turn = (to: 'scene' | 'list') => { localStorage.setItem(key, to); setView(to); };
    const choice = (to: 'scene' | 'list', words: string, Icon: typeof List) => (
        <button type="button" aria-pressed={view === to} onClick={() => turn(to)} className={cn('inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors max-sm:h-10', view === to ? 'bg-card text-carbon-900 shadow-sm' : 'text-carbon-500 hover:text-carbon-900')}><Icon size={14} aria-hidden />{words}</button>
    );
    return (
        <div className="space-y-4">
            {kpis}
            {(list || toolbar) && !empty && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">{toolbar}</div>
                    {list && <div role="group" aria-label={tr('How to show it', 'طريقة العرض')} className="inline-flex gap-1 rounded-xl bg-carbon-100 p-1">{choice('scene', tr('Scene', 'المشهد'), Orbit)}{choice('list', tr('List', 'القائمة'), List)}</div>}
                </div>
            )}
            {empty ?? (view === 'scene' && (
                <div className={cn('grid grid-cols-1 items-start gap-4', broad ? 'min-[1640px]:grid-cols-[minmax(0,1fr)_332px]' : 'min-[1240px]:grid-cols-[minmax(0,1fr)_332px]')}>
                    <div role="region" aria-label={`${tr('Scene', 'المشهد')}: ${label}`} className="relative min-w-0" onClick={show}>{scene}</div>
                    <aside ref={beside} data-testid="scene-panel" aria-live="polite" aria-label={tr('What is picked', 'العنصر المختار')} className="flex min-w-0 flex-col gap-3 rounded-3xl border border-carbon-200 bg-glass p-4 backdrop-blur-sm">{panel}</aside>
                </div>
            ))}
            {list}
        </div>
    );
}

/** Numbers in one strip, each with what it is to be measured against. */
export function Strip({ items }: { items: readonly { label: string; value: ReactNode; note?: ReactNode; tone?: 'warn' | 'bad' | 'good' }[] }) {
    return (
        <dl className="grid grid-cols-2 overflow-hidden rounded-2xl border border-carbon-200 bg-glass [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]">
            {items.map((k) => (
                <div key={k.label} className="min-w-0 border-carbon-100 px-4 py-3 [&:not(:first-child)]:border-s">
                    <dt className="truncate text-xs text-carbon-500">{k.label}</dt>
                    <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5"><span dir="auto" className="font-display text-xl font-semibold tabular-nums text-carbon-900">{k.value}</span>{k.note && <span dir="auto" className={cn('min-w-0 text-xs', k.tone === 'warn' ? 'text-warning' : k.tone === 'bad' ? 'text-error' : k.tone === 'good' ? 'text-success' : 'text-carbon-500')}>{k.note}</span>}</dd>
                </div>
            ))}
        </dl>
    );
}
