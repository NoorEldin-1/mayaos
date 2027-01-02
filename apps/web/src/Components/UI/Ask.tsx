'use client';

import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import Loops from '@components/Brand/Loops';
import Button from '@components/UI/Button';
import { SHADE, SURFACE, useWindow } from '@components/UI/Window';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';

interface Question {
    title: string;
    text: string;
    /** The button says what happens, never just "OK". */
    action: string;
    /** What can be taken back again gets a calm button; the rest the one of a danger. */
    calm?: boolean;
}
const useAsk = create<{ now: (Question & { answer: (yes: boolean) => void }) | null }>(() => ({ now: null }));

/** Asks before something that matters: what cannot be taken back, leaves the workspace or reaches a customer. Opens above any window. */
export const askFirst = (question: Question): Promise<boolean> => new Promise((resolve) => {
    useAsk.getState().now?.answer(false);
    useAsk.setState({ now: { ...question, answer: (yes) => { useAsk.setState({ now: null }); resolve(yes); } } });
});

function Asking({ title, text, action, calm, answer }: Question & { answer: (yes: boolean) => void }) {
    const { lang } = useTranslation();
    const box = useRef<HTMLDivElement>(null);
    useWindow(box, { onLeave: () => answer(false), onGone: () => answer(false) });
    return createPortal(
        <div className={cn(SHADE, 'z-[130]')}>
            <div ref={box} role="alertdialog" aria-modal="true" aria-labelledby="ask-title" aria-describedby="ask-text" tabIndex={-1} className={cn(SURFACE, 'max-w-md')}>
                <div className="flex min-h-0 gap-4 overflow-y-auto p-6">
                    <Loops size={40} className="mt-0.5 shrink-0" />
                    <div className="min-w-0">
                        <h2 id="ask-title" dir="auto" className="break-words font-display text-lg font-bold text-carbon-900">{title}</h2>
                        <p id="ask-text" dir="auto" className="mt-1.5 whitespace-pre-line break-words text-pretty text-body-sm text-carbon-600">{text}</p>
                    </div>
                </div>
                <div className="flex shrink-0 justify-end gap-2 border-t border-carbon-100 px-6 py-4">
                    <Button type="button" variant="ghost" autoFocus onClick={() => answer(false)}>{lang === 'ar' ? 'إلغاء' : 'Cancel'}</Button>
                    <Button type="button" variant={calm ? 'primary' : 'danger'} onClick={() => answer(true)}>{action}</Button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

/** Once, in the root layout. */
export function AskHost() {
    const now = useAsk((s) => s.now);
    return now ? <Asking key={now.title + now.text} {...now} /> : null;
}
