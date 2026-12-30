'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/** A site in a frame without an origin: whatever is written in it cannot reach this page. */
export function Shown({ html, title, width, className }: { html: string; title: string; /** Drawn at this width and made smaller to fit. */ width: number; className?: string }) {
    const box = useRef<HTMLDivElement>(null);
    const [size, setSize] = useState({ scale: 0, height: 0 });
    useEffect(() => {
        const el = box.current;
        if (!el) return;
        const watch = new ResizeObserver(() => setSize({ scale: el.clientWidth / width, height: el.clientHeight }));
        watch.observe(el);
        return () => watch.disconnect();
    }, [width]);
    return (
        <div ref={box} dir="ltr" className={cn('relative overflow-hidden bg-white', className)}>
            {size.scale > 0 && <iframe title={title} sandbox="" srcDoc={html} tabIndex={-1} loading="lazy" style={{ width, height: size.height / size.scale, transform: `scale(${size.scale})` }} className="pointer-events-none absolute left-0 top-0 origin-top-left border-0" />}
        </div>
    );
}

export const DEVICES = { desktop: null, tablet: 834, phone: 390 } as const;
export type Device = keyof typeof DEVICES;

/** The site being built. A click on a part of it chooses that part. */
export function Preview({ html, title, device, picked, page, onPick }: { html: string; title: string; device: Device; picked: string | null; page: string | null; onPick: (id: string) => void }) {
    const frame = useRef<HTMLIFrameElement>(null);
    const [ready, setReady] = useState(0);
    const choose = useRef(onPick);
    choose.current = onPick;
    const tell = (message: object) => frame.current?.contentWindow?.postMessage(message, '*');

    useEffect(() => {
        const hear = (e: MessageEvent) => {
            if (e.source !== frame.current?.contentWindow || e.data?.source !== 'maya-preview' || typeof e.data.id !== 'string') return;
            choose.current(e.data.id);
        };
        window.addEventListener('message', hear);
        return () => window.removeEventListener('message', hear);
    }, []);
    // Every change draws the site again, so it is brought back to where the person was.
    useEffect(() => { if (ready && !picked && page) tell({ type: 'scroll', page }); }, [ready, page]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { if (ready) tell({ type: 'highlight', id: picked }); }, [ready, picked]);

    return (
        <div className="overflow-x-auto rounded-xl border border-carbon-200 bg-carbon-100">
            <iframe ref={frame} title={title} sandbox="allow-scripts" srcDoc={html} onLoad={() => setReady((n) => n + 1)} style={{ width: DEVICES[device] ?? '100%' }} className="mx-auto block h-[70vh] min-h-[480px] border-0 bg-white" />
        </div>
    );
}
