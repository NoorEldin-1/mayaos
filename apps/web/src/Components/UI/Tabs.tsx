import { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LayoutGrid } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';
import { Pop } from '@components/Controls/Pop';
import { iconsFor } from './tabIcons';

/**
 * The parts of a page, standing on one thread. The thread dips under the open part and carries
 * it, as the threads of the scenes do, and runs to the next one when another is pressed.
 * When the parts do not fit, the row scrolls (edge arrows, mouse wheel, touch) and one button
 * shows all of them at once. Left/Right/Home/End move between them (WAI-ARIA tablist pattern).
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

/** Longer than any row of tabs: the ends of the thread are always out of sight. */
const FAR = 9999;
const DIP = 'C-20 0 -20 9 0 9S20 0 34 0';

/** Drawn once around the middle of the open tab and only moved from there. */
function Thread({ at, down }: { at: number; down: boolean }) {
    const { isRtl } = useTranslation();
    return (
        <svg aria-hidden className={cn('pointer-events-none absolute overflow-hidden', down ? 'inset-y-0 start-0 h-full w-3' : 'inset-x-0 bottom-0 h-3 w-full')}>
            <g className="transition-transform duration-200 ease-out motion-reduce:transition-none" style={{ transform: down ? `translate(${isRtl ? 11 : 1}px, ${at}px)` : `translate(${at}px, 1px)` }}>
                <g fill="none" strokeWidth={1.5} transform={down ? `${isRtl ? 'scale(-1 1) ' : ''}matrix(0 1 1 0 0 0)` : undefined}>
                    <path d={`M${-FAR} 0H-34M34 0H${FAR}`} className="stroke-carbon-200" />
                    <path d={`M-34 0${DIP}`} strokeWidth={2} className="stroke-info" />
                    <circle cy={2.5} r={2.75} stroke="none" className="fill-blaze-500" />
                </g>
            </g>
        </svg>
    );
}

export default function Tabs<K extends string>({ tabs, active, onChange, className, ariaLabel, side }: Props<K>) {
    const { t, isRtl } = useTranslation();
    const scrollRef = useRef<HTMLDivElement>(null);
    const activeRef = useRef<HTMLButtonElement>(null);
    const allRef = useRef<HTMLButtonElement>(null);
    // `start`/`end` are logical: in RTL the start edge is on the right.
    const [overflow, setOverflow] = useState({ start: false, end: false });
    const [spot, setSpot] = useState<{ at: number; down: boolean } | null>(null);
    const [all, setAll] = useState(false);
    const icons = iconsFor(tabs.map((tab) => tab.key));
    const iconOf = (tab: TabItem<K>, index: number) => { const Icon = icons?.[index]; return tab.icon ?? (Icon && <Icon size={16} />); };

    const measure = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        // RTL scrollLeft runs 0 → negative in current browsers, so use its magnitude.
        const offset = Math.abs(el.scrollLeft);
        const next = { start: offset > 4, end: offset + el.clientWidth < el.scrollWidth - 4 };
        setOverflow(prev => (prev.start === next.start && prev.end === next.end ? prev : next));
        const on = activeRef.current;
        if (!on) return setSpot(null);
        const down = Boolean(side) && getComputedStyle(on.parentElement!).flexDirection === 'column';
        const at = Math.round(down ? on.offsetTop + on.offsetHeight / 2 : on.offsetLeft + on.offsetWidth / 2);
        setSpot(prev => (prev?.at === at && prev.down === down ? prev : { at, down }));
    }, [side]);

    useLayoutEffect(measure, [measure, active, isRtl]);

    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        measure();
        el.addEventListener('scroll', measure, { passive: true });
        window.addEventListener('resize', measure);
        // Labels change width with language, counts and fonts loading — watch the tabs too.
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
        if (ro) { ro.observe(el); el.querySelectorAll('[role="tab"]').forEach(c => ro.observe(c)); }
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

    const more = overflow.start || overflow.end;
    const count = (n: number, isActive: boolean) => <span className={cn('rounded-full px-1.5 py-0.5 text-xs font-semibold tabular-nums', isActive ? 'bg-carbon-900 text-carbon-0' : 'bg-carbon-200 text-carbon-600')}>{n}</span>;
    const arrowBtn = 'absolute top-1/2 z-20 flex size-7 -translate-y-1/2 items-center justify-center rounded-full border border-carbon-200 bg-card text-carbon-500 shadow-sm transition-colors hover:text-carbon-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30';
    // Whatever is behind the row stays as it is: the tabs themselves fade out at an edge that hides more.
    const fade = more ? `linear-gradient(to right, ${(isRtl ? overflow.end : overflow.start) ? 'transparent, #000 56px' : '#000, #000'}, ${(isRtl ? overflow.start : overflow.end) ? '#000 calc(100% - 56px), transparent' : '#000'})` : undefined;

    return (
        <div className={cn('mb-6 flex w-full min-w-0 items-center gap-2', className)}>
            <div className="relative min-w-0 flex-1">
                {overflow.start && (
                    <button type="button" aria-label={t('ui.tabs.scrollBack')} onClick={() => nudge(-1)} className={cn(arrowBtn, 'start-0')}>
                        <ChevronLeft size={16} className="rtl:-scale-x-100" />
                    </button>
                )}
                {overflow.end && (
                    <button type="button" aria-label={t('ui.tabs.scrollMore')} onClick={() => nudge(1)} className={cn(arrowBtn, 'end-0')}>
                        <ChevronRight size={16} className="rtl:-scale-x-100" />
                    </button>
                )}
                <div
                    ref={scrollRef}
                    className="scrollbar-none w-full overflow-x-auto"
                    style={{ maskImage: fade, WebkitMaskImage: fade }}
                    onWheel={(e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) scrollRef.current?.scrollBy({ left: isRtl ? -e.deltaY : e.deltaY }); }}
                >
                    <div className={cn('relative w-max min-w-full', side && 'lg:w-full')}>
                        <div role="tablist" aria-label={ariaLabel} className={cn('flex gap-0.5 pb-3', side && 'lg:flex-col lg:pb-0 lg:ps-4')}>
                            {tabs.map((tab, index) => {
                                const isActive = active === tab.key;
                                const icon = iconOf(tab, index);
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
                                            'flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm transition-colors',
                                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60',
                                            isActive ? 'font-semibold text-carbon-900' : 'text-carbon-500 hover:bg-carbon-100 hover:text-carbon-900',
                                        )}
                                    >
                                        {icon && <span className={cn('flex shrink-0', isActive ? 'text-info' : 'text-carbon-400')}>{icon}</span>}
                                        {tab.label}
                                        {tab.count !== undefined && tab.count > 0 && count(tab.count, isActive)}
                                    </button>
                                );
                            })}
                        </div>
                        {spot ? <Thread {...spot} /> : <div aria-hidden className={cn('absolute inset-x-0 bottom-[10px] border-b border-carbon-200', side && 'lg:hidden')} />}
                    </div>
                </div>
            </div>
            {(more || all) && (
                <>
                    <button
                        ref={allRef} type="button" aria-label={t('ui.tabs.all')} aria-expanded={all} onClick={() => setAll(v => !v)}
                        className="mb-3 inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-carbon-200 bg-card px-3 text-sm font-medium text-carbon-700 transition-colors hover:border-carbon-300 hover:bg-carbon-50 hover:text-carbon-900"
                    >
                        <LayoutGrid size={16} className="text-carbon-500" /><span className="hidden sm:inline">{t('ui.tabs.all')}</span>
                    </button>
                    <Pop anchor={allRef} open={all} onClose={() => setAll(false)} width={440} most={460}>
                        <p className="border-b border-carbon-100 px-4 py-3 text-xs font-semibold text-carbon-500">{t('ui.tabs.all')}</p>
                        <ul aria-label={t('ui.tabs.all')} className="grid min-h-0 flex-1 grid-cols-2 gap-1 overflow-y-auto p-2">
                            {tabs.map((tab, index) => {
                                const isActive = active === tab.key;
                                return (
                                    <li key={tab.key}>
                                        <button
                                            type="button" autoFocus={isActive} aria-current={isActive || undefined} onClick={() => { setAll(false); onChange(tab.key); allRef.current?.focus(); }}
                                            className={cn('flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-start text-sm transition-colors', isActive ? 'bg-carbon-100 font-semibold text-carbon-900' : 'text-carbon-700 hover:bg-carbon-50 hover:text-carbon-900')}
                                        >
                                            <span className={cn('flex shrink-0', isActive ? 'text-info' : 'text-carbon-400')}>{iconOf(tab, index)}</span>
                                            <span className="min-w-0 flex-1">{tab.label}</span>
                                            {tab.count !== undefined && tab.count > 0 && count(tab.count, isActive)}
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </Pop>
                </>
            )}
        </div>
    );
}
