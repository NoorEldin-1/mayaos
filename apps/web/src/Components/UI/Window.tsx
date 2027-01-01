'use client';

import { ComponentPropsWithoutRef, MutableRefObject, ReactNode, RefObject, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

/** One look for everything that opens above a page. */
export const SHADE = 'fixed inset-0 z-50 flex items-end justify-center bg-ink/60 backdrop-blur-[3px] animate-in fade-in-0 duration-200 motion-reduce:animate-none sm:items-center sm:p-4';
export const SURFACE = 'relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-carbon-200 bg-card shadow-modal outline-none animate-in fade-in-0 slide-in-from-bottom-4 duration-200 motion-reduce:animate-none sm:max-h-[90vh] sm:rounded-3xl';

const REACH = 'a[href], button, input, select, textarea, summary, [tabindex]';
/** The windows that are open now, the last one on top. */
const open: symbol[] = [];

/** What every window does: Tab stays inside, Escape leaves, and the focus goes back to where it came from. */
export function useWindow(box: RefObject<HTMLElement | null>, { on = true, onLeave, onGone }: { on?: boolean; onLeave: () => void; /** The page below was left. */ onGone?: () => void }) {
    const calls = useRef({ onLeave, onGone });
    calls.current = { onLeave, onGone };
    // Read while drawing: afterwards a field of the window may have taken the focus already.
    const before: MutableRefObject<Element | null> = useRef(null);
    const was = useRef(false);
    if (on && !was.current && typeof document !== 'undefined') before.current = document.activeElement;
    was.current = on;
    useEffect(() => {
        if (!on) return;
        const me = Symbol('window');
        open.push(me);
        const key = (e: KeyboardEvent) => {
            if (open.at(-1) !== me) return;
            if (e.key === 'Escape') { calls.current.onLeave(); return; }
            if (e.key !== 'Tab' || !box.current?.contains(document.activeElement)) return;
            const all = [...box.current.querySelectorAll<HTMLElement>(REACH)].filter((x) => x.tabIndex >= 0 && !x.matches(':disabled') && x.getClientRects().length);
            const at = all.indexOf(document.activeElement as HTMLElement);
            if (e.shiftKey ? at <= 0 : at === all.length - 1) { e.preventDefault(); all.at(e.shiftKey ? -1 : 0)?.focus(); }
        };
        const gone = () => calls.current.onGone?.();
        document.addEventListener('keydown', key);
        window.addEventListener('popstate', gone);
        if (!box.current?.contains(document.activeElement)) box.current?.focus();
        return () => {
            open.splice(open.indexOf(me), 1);
            document.removeEventListener('keydown', key);
            window.removeEventListener('popstate', gone);
            if (before.current instanceof HTMLElement && before.current.isConnected) before.current.focus();
        };
    }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
}

type Box = ComponentPropsWithoutRef<'div'> & { onLeave: () => void; /** Pressing beside it closes it too. */ soft?: boolean; children: ReactNode };

/** A window that a screen draws by itself: the same shade, surface and keys as the shared one. */
export function Window({ onLeave, soft, className, children, ...rest }: Box) {
    const box = useRef<HTMLDivElement>(null);
    useWindow(box, { onLeave });
    return createPortal(
        <div className={SHADE} onClick={(e) => { if (soft && e.target === e.currentTarget && e.detail < 2) onLeave(); }}>
            <div ref={box} role="dialog" aria-modal="true" tabIndex={-1} {...rest} className={cn(SURFACE, 'max-w-lg', className)}>{children}</div>
        </div>,
        document.body,
    );
}
