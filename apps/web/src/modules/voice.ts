'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Language } from '@stores/useThemeStore';

/** The browser's own speech recognition; not every browser has it, and TypeScript does not know it. */
interface Recognition {
    lang: string;
    interimResults: boolean;
    onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null;
    onend: (() => void) | null;
    onerror: ((e: { error: string }) => void) | null;
    start(): void;
    abort(): void;
}

const recognizer = (): (new () => Recognition) | undefined => {
    const w = window as unknown as Record<string, new () => Recognition>;
    return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

/** Hears and speaks with what the visitor's browser offers. */
export function useVoice(lang: Language) {
    const [listening, setListening] = useState(false);
    const [denied, setDenied] = useState(false);
    const active = useRef<Recognition | null>(null);
    const code = lang === 'ar' ? 'ar-EG' : 'en-US';

    const stop = useCallback(() => {
        active.current?.abort();
        active.current = null;
        window.speechSynthesis?.cancel();
        setListening(false);
    }, []);
    useEffect(() => stop, [stop]);

    /** Resolves with what was said, or nothing when the person stayed silent. */
    const listen = useCallback(() => new Promise<string>((resolve) => {
        const Recognizer = recognizer();
        if (!Recognizer) return resolve('');
        const r = new Recognizer();
        let heard = '';
        r.lang = code;
        r.interimResults = false;
        r.onresult = (e) => { heard = Array.from(e.results).map((x) => x[0].transcript).join(' '); };
        r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setDenied(true); };
        r.onend = () => { if (active.current === r) active.current = null; setListening(false); resolve(heard.trim()); };
        active.current = r;
        setListening(true);
        r.start();
    }), [code]);

    const speak = useCallback((text: string) => new Promise<void>((resolve) => {
        if (!window.speechSynthesis) return resolve();
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        // The assistant answers in the caller's language, which may not be the page's.
        u.lang = /[\u0600-\u06ff]/.test(text) ? 'ar-EG' : /[a-z]/i.test(text) ? 'en-US' : code;
        u.onend = () => resolve();
        u.onerror = () => resolve();
        window.speechSynthesis.speak(u);
        // Some browsers never report the end.
        setTimeout(resolve, 2000 + text.length * 120);
    }), [code]);

    return { canListen: Boolean(recognizer()) && !denied, listening, denied, listen, speak, stop };
}
