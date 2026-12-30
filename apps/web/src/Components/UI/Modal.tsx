import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';
import { useModalStore } from '@stores/useModalStore';
import { useToastStore } from '@stores/useToastStore';

export default function Modal() {
    const { isOpen, title, content, wide, close, leave, stay, asking } = useModalStore();
    const { lang } = useTranslation();
    const backdropRef = useRef<HTMLDivElement>(null);
    const box = useRef<HTMLDivElement>(null);
    // Read while drawing: afterwards a field of the window may have taken the focus already.
    const before = useRef<Element | null>(null);
    const was = useRef(false);
    if (isOpen && !was.current && typeof document !== 'undefined') before.current = document.activeElement;
    was.current = isOpen;

    useEffect(() => {
        const handleKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') leave();
            if (e.key !== 'Tab' || !box.current?.contains(document.activeElement)) return;
            // The page behind is out of reach while the window is open.
            const all = [...box.current.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex]')].filter((x) => x.tabIndex >= 0 && !x.matches(':disabled') && x.getClientRects().length);
            const at = all.indexOf(document.activeElement as HTMLElement);
            if (e.shiftKey ? at <= 0 : at === all.length - 1) { e.preventDefault(); all.at(e.shiftKey ? -1 : 0)?.focus(); }
        };
        if (!isOpen) return;
        document.addEventListener('keydown', handleKey);
        // The browser's back button leaves the page this window belongs to.
        window.addEventListener('popstate', close);
        return () => {
            document.removeEventListener('keydown', handleKey);
            window.removeEventListener('popstate', close);
        };
    }, [isOpen, close, leave]);

    useEffect(() => {
        if (!isOpen) return;
        useToastStore.getState().settle();
        if (!box.current?.contains(document.activeElement)) box.current?.focus();
        return () => { if (before.current instanceof HTMLElement && before.current.isConnected) before.current.focus(); };
    }, [isOpen]);

    // Whoever leaves the page leaves its window too.
    useEffect(() => close, [close]);

    if (!isOpen) return null;

    return createPortal(
        <div
            ref={backdropRef}
            className="fixed inset-0 z-50 flex items-center justify-center bg-carbon-950/40 backdrop-blur-[2px] animate-in fade-in-0 duration-150"
            // A slip of the mouse beside a form must not throw away what was typed,
            // and the second half of a double click must not close what the first one opened.
            onClick={(e) => e.target === backdropRef.current && e.detail < 2 && !backdropRef.current.querySelector('form') && leave()}
        >
            <div
                ref={box}
                tabIndex={-1}
                aria-labelledby="window-title"
                // Height is capped to the viewport; the body scrolls, so tall content never overflows.
                className={cn('relative mx-4 flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-carbon-200 bg-card shadow-modal outline-none animate-in fade-in-0 zoom-in-95 duration-150', wide ? 'max-w-3xl' : 'max-w-lg')}
                role="dialog"
                aria-modal="true"
            >
                {/* Header (stays put while the body scrolls) */}
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-carbon-100 px-6 py-4">
                    <h2 id="window-title" dir="auto" className="min-w-0 break-words font-display text-lg font-bold text-carbon-900">{title}</h2>
                    <button
                        onClick={leave}
                        className="flex size-8 items-center justify-center rounded-lg text-carbon-500 hover:bg-carbon-100 hover:text-carbon-900"
                        aria-label="Close"
                    >
                        <X size={18} />
                    </button>
                </div>

                <div className="overflow-y-auto break-words px-6 py-5">{content}</div>
                {asking && (
                    <div role="alertdialog" aria-label={lang === 'ar' ? 'تغييرات غير محفوظة' : 'Unsaved changes'} className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-carbon-200 bg-carbon-50 px-6 py-4">
                        <p className="text-body-sm text-carbon-700">{lang === 'ar' ? 'هل تريد الخروج دون حفظ ما كتبته؟' : 'Leave without saving what you typed?'}</p>
                        <div className="flex gap-2">
                            <Button type="button" size="sm" variant="ghost" onClick={close}>{lang === 'ar' ? 'خروج دون حفظ' : 'Discard'}</Button>
                            <Button type="button" size="sm" autoFocus onClick={stay}>{lang === 'ar' ? 'متابعة التعديل' : 'Keep editing'}</Button>
                        </div>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
}
