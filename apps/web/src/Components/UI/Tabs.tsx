import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';

/**
 * Horizontal sub-tab bar used across the app (Settings, Integrations, Marketing…).
 * Design-system segmented style: a carbon-100 track with the active tab raised as a card.
 * It scrolls horizontally when the tabs don't fit, with MayaOS overflow affordances: an
 * edge fade + round arrow button on each side that still has hidden tabs (logical sides,
 * so they mirror in RTL), the mouse wheel scrolls sideways, the active tab is kept in
 * view, and Left/Right arrow keys move between tabs (WAI-ARIA tablist pattern).
 */
export interface TabItem<K extends string = string> {
    key:   K;
    label: ReactNode;
    icon?: ReactNode;
    count?: number;
}

interface Props<K extends string> {
    tabs:      readonly TabItem<K>[];
    active:    K;
    onChange:  (key: K) => void;
    className?: string;
    ariaLabel?: string;
    /** Stands beside the page on a wide screen, as a menu of its parts. */
    side?: boolean;
}

export default function Tabs<K extends string>({ tabs, active, onChange, className, ariaLabel, side }: Props<K>) {
    const { t, isRtl } = useTranslation();
    const scrollRef = useRef<HTMLDivElement>(null);
    const activeRef = useRef<HTMLButtonElement>(null);
    // `start`/`end` are logical: in RTL the start edge is on the right.
    const [overflow, setOverflow] = useState({ start: false, end: false });

    const measure = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        // RTL scrollLeft runs 0 → negative in current browsers, so use its magnitude.
        const offset = Math.abs(el.scrollLeft);
        const next = { start: offset > 4, end: offset + el.clientWidth < el.scrollWidth - 4 };
        setOverflow(prev => (prev.start === next.start && prev.end === next.end ? prev : next));
    }, []);

    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        measure();
        el.addEventListener('scroll', measure, { passive: true });
        window.addEventListener('resize', measure);
        // Labels change width with language, counts and fonts loading — watch the tabs too.
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
        if (ro) { ro.observe(el); Array.from(el.children).forEach(c => ro.observe(c)); }
        return () => {
            el.removeEventListener('scroll', measure);
            window.removeEventListener('resize', measure);
            ro?.disconnect();
        };
    }, [measure, tabs.length, isRtl]);

    useEffect(() => { activeRef.current?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, [active]);

    // dir: -1 toward the start, 1 toward the end (physical direction flips in RTL).
    const nudge = (dir: -1 | 1) => scrollRef.current?.scrollBy({ left: dir * (isRtl ? -220 : 220), behavior: 'smooth' });

    const onKeyDown = (e: React.KeyboardEvent, index: number) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', ...(side ? ['ArrowUp', 'ArrowDown'] : [])].includes(e.key)) return;
        e.preventDefault();
        const forward = e.key === 'ArrowDown' || (e.key !== 'ArrowUp' && (e.key === 'ArrowRight') !== isRtl);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (index + (forward ? 1 : -1) + tabs.length) % tabs.length;
        onChange(tabs[next].key);
        (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
    };

    const arrowBtn = 'absolute top-1/2 z-20 flex size-7 -translate-y-1/2 items-center justify-center rounded-full border border-carbon-200 bg-card text-carbon-500 shadow-sm transition-colors hover:text-carbon-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30';

    return (
        <div className={cn('relative mb-6 w-full', className)}>
            {overflow.start && (
                <>
                    <div className="pointer-events-none absolute inset-y-0 start-0 z-10 w-10 rounded-s-xl bg-gradient-to-r from-carbon-100 to-transparent rtl:bg-gradient-to-l" />
                    <button type="button" aria-label={t('ui.tabs.scrollBack')} onClick={() => nudge(-1)} className={cn(arrowBtn, 'start-0')}>
                        <ChevronLeft size={16} className="rtl:-scale-x-100" />
                    </button>
                </>
            )}
            {overflow.end && (
                <>
                    <div className="pointer-events-none absolute inset-y-0 end-0 z-10 w-10 rounded-e-xl bg-gradient-to-l from-carbon-100 to-transparent rtl:bg-gradient-to-r" />
                    <button type="button" aria-label={t('ui.tabs.scrollMore')} onClick={() => nudge(1)} className={cn(arrowBtn, 'end-0')}>
                        <ChevronRight size={16} className="rtl:-scale-x-100" />
                    </button>
                </>
            )}
            <div
                ref={scrollRef}
                role="tablist"
                aria-label={ariaLabel}
                className={cn('scrollbar-none flex w-full gap-1 overflow-x-auto rounded-xl bg-carbon-100 p-1', side && 'lg:flex-col lg:overflow-visible lg:rounded-2xl')}
                onWheel={(e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) scrollRef.current?.scrollBy({ left: isRtl ? -e.deltaY : e.deltaY }); }}
            >
                {tabs.map((tab, index) => {
                    const isActive = active === tab.key;
                    return (
                        <button
                            key={tab.key}
                            ref={isActive ? activeRef : undefined}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            tabIndex={isActive ? 0 : -1}
                            onKeyDown={(e) => onKeyDown(e, index)}
                            onClick={() => onChange(tab.key)}
                            className={cn(
                                'flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm transition-colors',
                                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                                isActive
                                    ? 'bg-card font-semibold text-carbon-900 shadow-[0_1px_3px_rgba(0,0,0,.08)]'
                                    : 'text-carbon-500 hover:text-carbon-800',
                            )}
                        >
                            {tab.icon && <span className={cn('flex shrink-0', isActive ? 'text-carbon-900' : 'text-carbon-400')}>{tab.icon}</span>}
                            {tab.label}
                            {tab.count !== undefined && tab.count > 0 && (
                                <span className={cn('rounded-full px-1.5 py-0.5 text-xs font-semibold tabular-nums', isActive ? 'bg-carbon-900 text-carbon-0' : 'bg-carbon-200 text-carbon-600')}>
                                    {tab.count}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
