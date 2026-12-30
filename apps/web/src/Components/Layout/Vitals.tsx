'use client';

import { useEffect } from 'react';
import { useReportWebVitals } from 'next/web-vitals';

interface Sample {
    name: string;
    value: number;
    rating?: string;
    /** Where it was measured: by the time it is sent, another page may be open. */
    path: string;
}
const KNOWN = ['CLS', 'FCP', 'INP', 'LCP', 'TTFB'];
let waiting: Sample[] = [];

/** One function for the whole visit: a new one would start the measuring again. */
function keep(metric: { name: string; value: number; rating?: string }): void {
    if (KNOWN.includes(metric.name)) waiting.push({ name: metric.name, value: metric.value, rating: metric.rating, path: window.location.pathname });
}

function send(): void {
    const metrics = waiting.splice(0, 10);
    waiting = [];
    if (!metrics.length) return;
    try {
        const conn = (navigator as unknown as { connection?: { effectiveType?: string } }).connection?.effectiveType;
        const nav = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type;
        navigator.sendBeacon('/api/rum', new Blob([JSON.stringify({ nav, conn, metrics })], { type: 'application/json' }));
    } catch {
        // Measuring is never worth an error on the page.
    }
}

/** How fast the page was for the person in front of it, sent once when they leave it. */
export default function Vitals() {
    useReportWebVitals(keep);
    useEffect(() => {
        const hidden = () => document.visibilityState === 'hidden' && send();
        document.addEventListener('visibilitychange', hidden);
        window.addEventListener('pagehide', send);
        return () => {
            document.removeEventListener('visibilitychange', hidden);
            window.removeEventListener('pagehide', send);
        };
    }, []);
    return null;
}
