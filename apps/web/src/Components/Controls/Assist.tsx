'use client';

import { CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@hooks/useTranslation';
import { useBeside } from './Pop';

type Asked = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Why a field is refused, in our words and the reader's language. */
function reason(el: Asked, ar: boolean): string {
    const v = el.validity;
    const input = el as HTMLInputElement;
    if (v.customError) return el.validationMessage;
    if (v.valueMissing) {
        if (input.type === 'file') return ar ? 'اختر ملفًا أولًا.' : 'Choose a file first.';
        if (input.type === 'checkbox') return ar ? 'حدد هذا المربع للمتابعة.' : 'Tick this box to go on.';
        if (input.type === 'radio' || el.closest('[role="combobox"]')) return ar ? 'اختر واحدًا.' : 'Choose one.';
        return ar ? 'هذه الخانة مطلوبة.' : 'This field is required.';
    }
    if (v.typeMismatch) return input.type === 'email' ? (ar ? 'اكتب بريدًا صحيحًا، مثل name@example.com.' : 'Write a full email, such as name@example.com.') : (ar ? 'اكتب رابطًا كاملًا يبدأ بـ https://' : 'Write a full link that starts with https://');
    if (v.tooShort) return ar ? `اكتب ${input.minLength} أحرف على الأقل.` : `Write at least ${input.minLength} characters.`;
    if (v.tooLong) return ar ? `الحد الأقصى ${input.maxLength} حرفًا.` : `No more than ${input.maxLength} characters.`;
    if (v.patternMismatch) return el.title || el.dataset.tip || (ar ? 'الشكل المكتوب غير صحيح.' : 'This is not in the right form.');
    return ar ? 'راجع هذه الخانة.' : 'Check this field.';
}
/** What a person sees as the field: some are made of several parts. */
const face = (el: Element): HTMLElement => el.closest<HTMLElement>('[role="combobox"], [role="checkbox"], [role="radio"], [role="switch"], [data-control]') ?? (el as HTMLElement);

/** One for the whole app: notes of forms and the small explanations of buttons, in place of the browser's own. */
export function Assist() {
    const { lang } = useTranslation();
    const [note, setNote] = useState<{ el: Asked; text: string } | null>(null);
    const [tip, setTip] = useState<{ el: HTMLElement; text: string } | null>(null);
    const at = useRef<HTMLElement | null>(null);
    const over = useRef<HTMLElement | null>(null);
    const noteBox = useRef<HTMLDivElement>(null);
    const tipBox = useRef<HTMLDivElement>(null);
    at.current = note ? face(note.el) : null;
    over.current = tip?.el ?? null;
    useBeside(at, noteBox, Boolean(note), { turn: note });
    useBeside(over, tipBox, Boolean(tip), { turn: tip });

    useEffect(() => {
        let held = false;
        const refused = (e: Event) => {
            e.preventDefault();
            const el = e.target as Asked;
            const shown = face(el);
            shown.setAttribute('aria-invalid', 'true');
            // The browser names every wrong field in order; only the first is talked about.
            if (held) return;
            held = true;
            setTimeout(() => { held = false; }, 0);
            const focus = shown.matches('button, input, textarea') ? shown : el;
            focus.focus({ preventScroll: true });
            shown.scrollIntoView({ block: 'nearest' });
            setNote({ el, text: reason(el, document.documentElement.lang === 'ar') });
        };
        const better = (e: Event) => {
            const shown = face(e.target as Element);
            if (shown.getAttribute('aria-invalid') === 'true') shown.removeAttribute('aria-invalid');
            setNote((n) => (n && face(n.el) === shown ? null : n));
        };
        document.addEventListener('invalid', refused, true);
        document.addEventListener('input', better, true);
        document.addEventListener('control:changed', better, true);
        return () => { document.removeEventListener('invalid', refused, true); document.removeEventListener('input', better, true); document.removeEventListener('control:changed', better, true); };
    }, []);

    // A note goes when its field goes, or when the person turns to something else.
    useEffect(() => {
        if (!note) return;
        const away = (e: Event) => { if (!face(note.el).contains(e.target as Node)) setNote(null); };
        const wait = setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
        const gone = setInterval(() => { if (!note.el.isConnected || !face(note.el).getClientRects().length) setNote(null); }, 300);
        return () => { clearTimeout(wait); clearInterval(gone); document.removeEventListener('pointerdown', away, true); };
    }, [note]);

    useEffect(() => {
        let wait: ReturnType<typeof setTimeout> | undefined;
        let on: HTMLElement | null = null;
        const hide = () => { clearTimeout(wait); on = null; setTip(null); };
        const show = (target: EventTarget | null, delay: number) => {
            const el = (target as Element | null)?.closest?.<HTMLElement>('[title], [data-tip]') ?? null;
            if (!el || el.tagName === 'IFRAME') { if (on) hide(); return; }
            const title = el.getAttribute('title');
            if (title) {
                // The words stay on the element, where the browser does not draw them by itself.
                el.dataset.tip = title;
                el.removeAttribute('title');
                if (!el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')) { if (el.textContent?.trim()) el.setAttribute('aria-description', title); else el.setAttribute('aria-label', title); }
            }
            if (el === on || !el.dataset.tip) return;
            hide();
            on = el;
            wait = setTimeout(() => { if (on === el && el.isConnected) setTip({ el, text: el.dataset.tip! }); }, delay);
        };
        const move = (e: PointerEvent) => { if (e.pointerType !== 'touch') show(e.target, 400); };
        const focus = (e: FocusEvent) => { if ((e.target as Element).matches?.(':focus-visible')) show(e.target, 400); };
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
        document.addEventListener('pointerover', move, true);
        document.addEventListener('pointerdown', hide, true);
        document.addEventListener('focusin', focus);
        document.addEventListener('focusout', hide);
        document.addEventListener('keydown', key, true);
        return () => { clearTimeout(wait); document.removeEventListener('pointerover', move, true); document.removeEventListener('pointerdown', hide, true); document.removeEventListener('focusin', focus); document.removeEventListener('focusout', hide); document.removeEventListener('keydown', key, true); };
    }, []);

    return (
        <>
            {note && (
                <div ref={noteBox} popover="manual" role="alert" lang={lang} style={{ inset: 'auto' }} className="pointer-events-none fixed z-[95] m-0 max-w-[min(20rem,calc(100vw-16px))] overflow-hidden rounded-lg border border-error-border bg-error-bg px-3 py-2 text-xs font-medium text-error shadow-card-hover">
                    <span className="flex items-start gap-1.5"><CircleAlert size={14} aria-hidden className="mt-px shrink-0" />{note.text}</span>
                </div>
            )}
            {tip && <div ref={tipBox} popover="manual" role="tooltip" style={{ inset: 'auto' }} className="pointer-events-none fixed z-[95] m-0 max-w-[min(18rem,calc(100vw-16px))] overflow-hidden rounded-lg border border-carbon-300 bg-carbon-100 px-2.5 py-1.5 text-xs font-medium text-carbon-900 shadow-card-hover animate-in fade-in-0 duration-150">{tip.text}</div>}
        </>
    );
}
