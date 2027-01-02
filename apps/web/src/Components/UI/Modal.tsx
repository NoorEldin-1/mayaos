import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import Loops from '@components/Brand/Loops';
import Button from '@components/UI/Button';
import { SHADE, SURFACE, useWindow } from '@components/UI/Window';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';
import { useModalStore } from '@stores/useModalStore';
import { useToastStore } from '@stores/useToastStore';

export default function Modal() {
    const { isOpen, title, content, look, close, leave, stay, asking } = useModalStore();
    const { lang } = useTranslation();
    const backdropRef = useRef<HTMLDivElement>(null);
    const box = useRef<HTMLDivElement>(null);
    // The browser's back button leaves the page this window belongs to.
    useWindow(box, { on: isOpen, onLeave: leave, onGone: close });
    useEffect(() => { if (isOpen) useToastStore.getState().settle(); }, [isOpen]);

    // Whoever leaves the page leaves its window too.
    useEffect(() => close, [close]);

    if (!isOpen) return null;
    const ask = look === 'ask';
    const side = look === 'side';

    return createPortal(
        <div
            ref={backdropRef}
            className={cn(SHADE, side && 'items-stretch justify-end sm:items-stretch sm:p-0')}
            // A slip of the mouse beside a form must not throw away what was typed,
            // and the second half of a double click must not close what the first one opened.
            onClick={(e) => e.target === backdropRef.current && e.detail < 2 && !backdropRef.current.querySelector('form') && leave()}
        >
            <div
                ref={box}
                tabIndex={-1}
                aria-labelledby="window-title"
                aria-describedby={ask ? 'window-body' : undefined}
                // Height is capped to the viewport; the body scrolls, so tall content never overflows.
                className={cn(SURFACE, side ? 'h-full max-h-none max-w-xl rounded-none border-y-0 border-e-0 slide-in-from-bottom-0 sm:max-h-none sm:rounded-none sm:rounded-s-3xl' : look === 'wide' ? 'max-w-3xl' : ask ? 'max-w-md' : 'max-w-lg')}
                role={ask ? 'alertdialog' : 'dialog'}
                aria-modal="true"
            >
                {/* Header (stays put while the body scrolls) */}
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-carbon-100 px-6 py-4">
                    {ask && <Loops size={28} />}
                    <h2 id="window-title" dir="auto" className="min-w-0 flex-1 break-words font-display text-lg font-bold text-carbon-900">{title}</h2>
                    <button
                        onClick={leave}
                        className="flex size-8 items-center justify-center rounded-lg text-carbon-500 hover:bg-carbon-100 hover:text-carbon-900"
                        aria-label="Close"
                    >
                        <X size={18} />
                    </button>
                </div>

                <div id="window-body" className="min-h-0 overflow-y-auto break-words px-6 py-5">{content}</div>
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
