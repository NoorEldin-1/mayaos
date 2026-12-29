'use client';

import axios from 'axios';
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { usePage } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Row, useWords } from '@/modules/kit';

const SEEN = 'maya.noticesSeen';
const FRESH_MS = 60_000;
// Every page builds its own layout, so the answer is kept between pages.
let kept: { at: number; notice: Row } | null = null;

const seen = (): string[] => {
    try { return JSON.parse(localStorage.getItem(SEEN) ?? '[]') as string[]; } catch { return []; }
};

/** What the platform has to tell everyone, on top of every screen. */
export default function NoticeStrip() {
    const { tr } = useWords();
    const suspended = Boolean(usePage<{ organization?: Row }>().props.organization?.suspended_at);
    const [notice, setNotice] = useState<Row | null>(kept?.notice ?? null);
    const [closed, setClosed] = useState<string[]>(seen);
    useEffect(() => {
        if (kept && Date.now() - kept.at < FRESH_MS) return;
        let live = true;
        axios.get<Row>('/api/notice').then((r) => { kept = { at: Date.now(), notice: r.data }; if (live) setNotice(r.data); }, () => undefined);
        return () => { live = false; };
    }, []);
    const close = (id: string) => {
        const next = [...closed, id].slice(-50);
        localStorage.setItem(SEEN, JSON.stringify(next));
        setClosed(next);
    };
    const line = 'flex items-start gap-3 border-b px-4 py-2 text-body-sm sm:px-6';
    const bad = 'border-warning-border bg-warning-bg text-carbon-900';
    const shown = (notice?.announcements ?? []).filter((a: Row) => !closed.includes(a.id));
    if (!suspended && !notice?.maintenance && !shown.length) return null;
    return (
        <div className="shrink-0">
            {suspended && <p role="alert" className={cn(line, bad)}>{tr('This workspace is suspended: you can read everything, but nothing can be changed or published.', 'مساحة العمل موقوفة: يمكنك قراءة كل شيء، لكن لا يمكن تعديل أو نشر أي شيء.')}{notice?.support_email && <a href={`mailto:${notice.support_email}`} className="ms-auto shrink-0 font-medium underline underline-offset-2">{tr('Contact support', 'تواصل مع الدعم')}</a>}</p>}
            {notice?.maintenance && <p role="status" className={cn(line, bad)}><span dir="auto">{notice.maintenance.message || tr('We are updating the platform. You can look around, but nothing can be saved right now.', 'نحدّث المنصة الآن. يمكنك التصفح، لكن لا يمكن حفظ أي شيء حاليًا.')}</span></p>}
            {shown.map((a: Row) => (
                <div key={a.id} role="status" className={cn(line, a.color === 'WARNING' ? bad : a.color === 'SUCCESS' ? 'border-success-border bg-success-bg' : 'border-carbon-200 bg-card')}>
                    <p dir="auto" className="min-w-0 flex-1"><b className="font-semibold">{tr(a.title, a.title_ar || a.title)}</b> {tr(a.description ?? '', a.description_ar || a.description || '')}</p>
                    <button type="button" onClick={() => close(a.id)} aria-label={tr('Hide this announcement', 'إخفاء هذا الإعلان')} className="-me-1 shrink-0 rounded-md p-1 text-carbon-500 hover:bg-carbon-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"><X size={15} /></button>
                </div>
            ))}
        </div>
    );
}
