import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useModalStore } from '@stores/useModalStore';

export default function Modal() {
    const { isOpen, title, content, close } = useModalStore();
    const backdropRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') close();
        };
        if (!isOpen) return;
        document.addEventListener('keydown', handleKey);
        // The browser's back button leaves the page this window belongs to.
        window.addEventListener('popstate', close);
        return () => {
            document.removeEventListener('keydown', handleKey);
            window.removeEventListener('popstate', close);
        };
    }, [isOpen, close]);

    // Whoever leaves the page leaves its window too.
    useEffect(() => close, [close]);

    if (!isOpen) return null;

    return createPortal(
        <div
            ref={backdropRef}
            className="fixed inset-0 z-50 flex items-center justify-center bg-carbon-950/40 backdrop-blur-[2px] animate-in fade-in-0 duration-150"
            // A slip of the mouse beside a form must not throw away what was typed,
            // and the second half of a double click must not close what the first one opened.
            onClick={(e) => e.target === backdropRef.current && e.detail < 2 && !backdropRef.current.querySelector('form') && close()}
        >
            <div
                // Height is capped to the viewport; the body scrolls, so tall content never overflows.
                className="relative mx-4 flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-carbon-200 bg-card shadow-modal animate-in fade-in-0 zoom-in-95 duration-150"
                role="dialog"
                aria-modal="true"
            >
                {/* Header (stays put while the body scrolls) */}
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-carbon-100 px-6 py-4">
                    <h2 dir="auto" className="min-w-0 break-words font-display text-lg font-bold text-carbon-900">{title}</h2>
                    <button
                        onClick={close}
                        className="flex size-8 items-center justify-center rounded-lg text-carbon-500 hover:bg-carbon-100 hover:text-carbon-900"
                        aria-label="Close"
                    >
                        <X size={18} />
                    </button>
                </div>

                <div className="overflow-y-auto break-words px-6 py-5">{content}</div>
            </div>
        </div>,
        document.body,
    );
}
