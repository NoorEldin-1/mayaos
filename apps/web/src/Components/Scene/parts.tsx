'use client';

import { ArrowUpRight, Check, CircleAlert, Clock, Info, type LucideIcon } from 'lucide-react';
import { ReactNode, RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';

export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';

/** One thing in a scene. What is written on it, and what the panel tells when it is picked. */
export interface Item {
    id: string;
    title: string;
    value?: string;
    status?: string;
    tone?: Tone;
    owner?: string;
    when?: string;
    /** A sentence for the panel. */
    note?: ReactNode;
    /** More lines for the panel: what it is, and its value. */
    facts?: readonly (readonly [string, ReactNode])[];
    image?: string | null;
    onOpen?: () => void;
    href?: string;
    /** What the button that opens it says. */
    open?: string;
    /** Buttons for the panel. */
    actions?: ReactNode;
}

/** The colours of the lines, from the brand: amber speaks of what waits, the others only tell things apart. */
export const LINE = ['#FF6424', '#F72278', '#B51C68', '#FFB42D'] as const;
export const lineOf = (item: { tone?: Tone }, i: number): string => (item.tone === 'warn' ? LINE[3] : item.tone === 'bad' ? LINE[0] : LINE[i % 3]);

const TONE: Record<Tone, string> = { neutral: 'text-carbon-500', good: 'text-success', warn: 'text-warning', bad: 'text-error', info: 'text-info' };
const MARK: Partial<Record<Tone, LucideIcon>> = { good: Check, warn: Clock, bad: CircleAlert, info: Info };

/** A state in words, with a mark, so that the colour is never alone. */
export function State({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
    const Mark = MARK[tone];
    return <span className={cn('inline-flex min-w-0 items-center gap-1', TONE[tone])}>{Mark && <Mark size={12} aria-hidden className="shrink-0" />}<span className="truncate">{children}</span></span>;
}

/** The second line of a thing: its state, who has it, when. */
export function Under({ item, className }: { item: Item; className?: string }) {
    const rest = [item.owner, item.when].filter(Boolean).join(' · ');
    return (
        <span className={cn('flex min-w-0 items-center gap-1 text-xs text-carbon-500', className)}>
            {item.status && <State tone={item.tone}>{item.status}</State>}
            {item.status && rest && <span aria-hidden>·</span>}
            {rest && <span dir="auto" className="min-w-0 truncate">{rest}</span>}
        </span>
    );
}

/** What a screen reader says for a thing in a scene: all that is written on it, in one breath. */
export const spoken = (item: Item): string => [item.title, item.value, item.status, item.owner, item.when].filter(Boolean).join(', ');

/** The size of a box as it is now. */
export function useSize(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
    const [size, setSize] = useState({ w: 0, h: 0 });
    const [el, setEl] = useState<HTMLElement | null>(null);
    // The box may come later than the one who asks: the page first waits for its data.
    useLayoutEffect(() => setEl(ref.current));
    useLayoutEffect(() => {
        if (!el) return;
        const read = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
        read();
        const watch = new ResizeObserver(read);
        watch.observe(el);
        return () => watch.disconnect();
    }, [el]);
    return size;
}

/** Keeps something picked: what was picked while it is still there, otherwise what needs somebody first. */
export function usePicked<T extends { id: string; tone?: Tone }>(items: readonly T[]): [T | undefined, (item: { id: string }) => void] {
    const [id, setId] = useState<string | null>(null);
    return [items.find((i) => i.id === id) ?? items.find((i) => i.tone === 'bad') ?? items.find((i) => i.tone === 'warn') ?? items[0], (i) => setId(i.id)];
}

/** One line of a scene, drawn once when it appears. */
export function Line({ d, color, width = 1.4, faint }: { d: string; color: string; width?: number; faint?: boolean }) {
    const path = useRef<SVGPathElement>(null);
    useEffect(() => {
        const el = path.current;
        if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const long = el.getTotalLength();
        el.animate([{ strokeDasharray: `${long}`, strokeDashoffset: long }, { strokeDasharray: `${long}`, strokeDashoffset: 0 }], { duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }, []);
    return <path ref={path} d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeOpacity={faint ? 0.3 : width > 6 ? 0.55 : 0.85} />;
}

/** The panel for one thing: everything known of it, and the way to it. */
export function Details({ item, eyebrow, children }: { item?: Item; eyebrow?: string; children?: ReactNode }) {
    const { lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    if (!item) return <>{children}</>;
    const lines = ([[tr('Value', 'القيمة'), item.value], [tr('Owner', 'المسؤول'), item.owner], [tr('When', 'الموعد'), item.when]] as [string, ReactNode][]).filter(([, v]) => v).concat((item.facts ?? []).filter(([, v]) => v !== undefined && v !== null && v !== '') as [string, ReactNode][]);
    return (
        <>
            <div className="min-w-0">
                {eyebrow && <p className="mb-1 text-xs text-carbon-500">{eyebrow}</p>}
                <p dir="auto" className="break-words font-display text-lg font-semibold leading-snug text-carbon-900">{item.title}</p>
                {item.status && <p className="mt-1 text-body-sm"><State tone={item.tone}>{item.status}</State></p>}
            </div>
            {item.image && <img src={item.image} alt="" className="max-h-44 w-full rounded-xl object-cover" />}
            {item.note && <div dir="auto" className="line-clamp-6 whitespace-pre-line break-words text-pretty text-body-sm text-carbon-600">{item.note}</div>}
            {lines.length > 0 && (
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-2xl border border-carbon-200 bg-carbon-50/60 p-3.5 text-body-sm">
                    {lines.map(([k, v]) => <div key={k} className="contents"><dt className="text-carbon-500">{k}</dt><dd dir="auto" className="min-w-0 break-words text-end font-medium tabular-nums text-carbon-900">{v}</dd></div>)}
                </dl>
            )}
            {(item.actions || item.onOpen || item.href) && (
                <div className="flex flex-wrap gap-2">
                    {item.actions}
                    {item.onOpen && <Button size="sm" variant="secondary" onClick={item.onOpen}>{item.open ?? tr('Open the details', 'فتح التفاصيل')}</Button>}
                    {item.href && <Link href={item.href} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-carbon-200 bg-card px-3 text-xs font-semibold text-carbon-900 hover:border-carbon-300 hover:bg-carbon-50">{item.open ?? tr('Open it', 'فتح')}<ArrowUpRight size={13} aria-hidden className="rtl:-scale-x-100" /></Link>}
                </div>
            )}
            {children}
        </>
    );
}

/** A box inside the panel. */
export const Card = ({ title, children }: { title?: string; children: ReactNode }) => <div className="rounded-2xl border border-carbon-200 bg-carbon-50/60 p-3.5">{title && <p className="mb-2 text-xs font-semibold text-carbon-900">{title}</p>}{children}</div>;
