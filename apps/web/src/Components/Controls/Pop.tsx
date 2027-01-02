'use client';

import { ReactNode, RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

const PHONE = 640;
const GAP = 6;

/** Keeps a box of ours beside the thing it belongs to, also while anything on the page scrolls. */
export function useBeside(anchor: RefObject<HTMLElement | null>, box: RefObject<HTMLElement | null>, open: boolean, { width, most = 320, sheet, turn }: { width?: 'anchor' | number; most?: number; sheet?: boolean; /** Changes when it moves to another thing. */ turn?: unknown } = {}) {
    useLayoutEffect(() => {
        const el = box.current;
        if (!open || !el) return;
        // The top layer of the browser: nothing cuts it off and nothing lies over it.
        if (el.hasAttribute('popover') && !el.matches(':popover-open')) el.showPopover?.();
        const place = () => {
            const at = anchor.current?.getBoundingClientRect();
            if (!at || sheet) return;
            const below = window.innerHeight - at.bottom - GAP - 8;
            const above = at.top - GAP - 8;
            const up = below < Math.min(240, el.scrollHeight) && above > below;
            const wide = typeof width === 'number' ? width : Math.max(at.width, 160);
            el.style.maxHeight = `${Math.max(120, Math.min(most, up ? above : below))}px`;
            if (width === 'anchor') { el.style.minWidth = `${wide}px`; el.style.maxWidth = `${Math.min(window.innerWidth - 16, Math.max(wide, 360))}px`; } else if (width) el.style.width = `${Math.min(wide, window.innerWidth - 16)}px`;
            const mine = el.getBoundingClientRect();
            const start = document.documentElement.dir === 'rtl' ? at.right - mine.width : at.left;
            el.style.left = `${Math.max(8, Math.min(start, window.innerWidth - mine.width - 8))}px`;
            el.style.top = up ? 'auto' : `${at.bottom + GAP}px`;
            el.style.bottom = up ? `${window.innerHeight - at.top + GAP}px` : 'auto';
        };
        place();
        const watch = new ResizeObserver(place);
        watch.observe(el);
        window.addEventListener('scroll', place, true);
        window.addEventListener('resize', place);
        return () => { watch.disconnect(); window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
    }, [open, sheet, turn]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The floating layer shared by every control: beside its field, or a sheet from the bottom of a phone. */
export function Pop({ anchor, open, onClose, width = 'anchor', most, className, children }: { anchor: RefObject<HTMLElement | null>; open: boolean; onClose: () => void; width?: 'anchor' | number; most?: number; className?: string; children: ReactNode }) {
    const box = useRef<HTMLDivElement>(null);
    const [sheet, setSheet] = useState(false);
    const close = useRef(onClose);
    close.current = onClose;
    useLayoutEffect(() => { if (open) setSheet(window.innerWidth < PHONE); }, [open]);
    useBeside(anchor, box, open, { width, most, sheet });
    useEffect(() => {
        if (!open) return;
        const outside = (e: Event) => { const to = e.target as Node; if (!box.current?.contains(to) && !anchor.current?.contains(to)) close.current(); };
        // Before the window this may stand in: Escape closes one thing at a time.
        const key = (e: KeyboardEvent) => { if (e.key !== 'Escape') return; e.preventDefault(); e.stopPropagation(); close.current(); anchor.current?.focus(); };
        // Whoever closes on a press outside of itself must not count a press in here.
        const mine = (e: Event) => e.stopPropagation();
        const el = box.current;
        const turned = () => setSheet(window.innerWidth < PHONE);
        document.addEventListener('pointerdown', outside, true);
        window.addEventListener('keydown', key, true);
        window.addEventListener('resize', turned);
        el?.addEventListener('mousedown', mine);
        el?.addEventListener('pointerdown', mine);
        return () => {
            document.removeEventListener('pointerdown', outside, true);
            window.removeEventListener('keydown', key, true);
            window.removeEventListener('resize', turned);
            el?.removeEventListener('mousedown', mine);
            el?.removeEventListener('pointerdown', mine);
        };
    }, [open, anchor]);
    if (!open || typeof document === 'undefined') return null;
    // Inside a window it stays in that window, which keeps the keyboard to itself.
    const host = anchor.current?.closest('[role="dialog"], [role="alertdialog"]') ?? document.body;
    return createPortal(
        <div
            ref={box} popover="manual" onClick={(e) => e.stopPropagation()}
            style={sheet ? { inset: 'auto 0 0 0', width: '100%', maxWidth: 'none', maxHeight: '75dvh', minWidth: 0 } : { inset: 'auto' }}
            className={cn('fixed z-[90] m-0 flex flex-col overflow-hidden border border-carbon-200 bg-card p-0 text-start text-sm text-carbon-900 shadow-modal backdrop:bg-ink/50 animate-in fade-in-0 duration-150', sheet ? 'rounded-t-2xl pb-[env(safe-area-inset-bottom)] slide-in-from-bottom-4' : 'rounded-xl', className)}
        >
            {children}
        </div>,
        host,
    );
}
