import { Check, Clock } from 'lucide-react';
import { ReactNode, useRef } from 'react';
import Loops from '@components/Brand/Loops';
import { Dial, LINE, Rail, useSize } from '@components/Scene';
import { useWords } from '@/modules/kit';

/** Said beside everything on the public pages that is made up. */
export function Example() {
    const { tr } = useWords();
    return <span className="inline-flex shrink-0 rounded-full border border-warning-border bg-warning-bg px-2.5 py-0.5 text-caption font-semibold text-warning">{tr('Example', 'مثال')}</span>;
}

const chip = 'rounded-xl border border-carbon-200 bg-carbon-50 px-3 py-2 text-caption font-medium text-carbon-700';

/** Channels that run into one place. */
export function Inbox() {
    const { tr } = useWords();
    const from = [tr('WhatsApp', 'واتساب'), tr('Instagram', 'إنستجرام'), tr('Email', 'البريد'), tr('Calls', 'المكالمات')];
    return (
        <div className="flex h-44 items-stretch">
            <div className="flex w-28 shrink-0 flex-col justify-between">{from.map((f) => <span key={f} className={chip}>{f}</span>)}</div>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="min-w-8 flex-1 rtl:-scale-x-100">
                {[10, 36.5, 63.5, 90].map((y, i) => <path key={y} d={`M0 ${y}C50 ${y} 50 50 100 50`} fill="none" stroke={LINE[i]} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />)}
            </svg>
            <span className="self-center"><Loops size={104} thin spin /></span>
        </div>
    );
}

/** The stages of a sale on one line. */
export function Stages() {
    const { tr } = useWords();
    const box = useRef<HTMLDivElement>(null);
    const { w } = useSize(box);
    const names = [tr('New', 'جديد'), tr('Talking', 'تواصل'), tr('Offer', 'عرض'), tr('Won', 'ناجحة')];
    return (
        <div ref={box} className="relative h-44 pt-16">
            {w > 0 && <Rail w={w} full={[true, true, true, false]} />}
            <div className="grid grid-cols-4 gap-2 text-center text-caption text-carbon-600">{names.map((n, i) => (
                <div key={n} className="min-w-0 space-y-1.5"><p className="truncate font-semibold">{n}</p>{Array.from({ length: [3, 2, 1, 0][i] }, (_, k) => <span key={k} className="block h-5 rounded-md border border-carbon-200 bg-carbon-50" />)}</div>
            ))}</div>
        </div>
    );
}

/** How much of what is owed came in. */
export function Owed() {
    const { tr } = useWords();
    return <div className="grid h-44 place-items-center"><Dial value={68} text="68%" label={tr('collected', 'تم تحصيله')} size={172} /></div>;
}

/** A question, and the answer that is suggested for it. */
export function Ticket() {
    const { tr } = useWords();
    return (
        <div className="flex h-44 flex-col justify-center gap-3 text-body-sm">
            <p className="me-auto max-w-[80%] rounded-2xl rounded-ss-sm border border-carbon-200 bg-carbon-50 px-4 py-2.5 text-carbon-700">{tr('Can I return it after a week?', 'هل يمكنني إرجاعه بعد أسبوع؟')}</p>
            <div className="ms-auto max-w-[85%] rounded-2xl rounded-se-sm border border-blaze-400 bg-card px-4 py-2.5 text-carbon-900">
                <p>{tr('Yes, within 14 days with the receipt.', 'نعم، خلال 14 يومًا مع الإيصال.')}</p>
                <p className="mt-1.5 flex items-center gap-1.5 text-caption text-carbon-500"><Loops size={14} />{tr('From your document: Returns', 'من مستندك: الإرجاع')}</p>
            </div>
        </div>
    );
}

/** A day of the team. */
export function Day() {
    const { tr } = useWords();
    const rows: [string, string, boolean][] = [['10:00', tr('Weekly meeting', 'اجتماع الأسبوع'), true], ['12:30', tr('Send the offer', 'إرسال العرض'), true], ['15:00', tr('Approve the leave', 'الموافقة على الإجازة'), false]];
    return (
        <div className="flex h-44 flex-col justify-center border-s-2 border-blaze-400 ps-4">{rows.map(([time, what, done]) => (
            <p key={time} className="flex items-center gap-3 py-2.5 text-body-sm text-carbon-700"><span dir="ltr" className="w-11 shrink-0 tabular-nums text-carbon-500">{time}</span><span className="min-w-0 flex-1 truncate font-medium text-carbon-900">{what}</span>{done ? <Check size={15} className="shrink-0 text-success" /> : <Clock size={15} className="shrink-0 text-warning" />}</p>
        ))}</div>
    );
}

/** A week of posts. */
export function Week() {
    const { lang } = useWords();
    const days = lang === 'ar' ? ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return (
        <div className="grid h-44 grid-cols-7 gap-1.5">{days.map((d, i) => (
            <div key={d} className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-carbon-200 bg-carbon-50 p-1.5">
                <span className="truncate text-center text-[0.6875rem] text-carbon-500">{d}</span>
                {Array.from({ length: [1, 2, 0, 3, 1, 2, 1][i] }, (_, k) => <span key={k} className="h-5 rounded-md" style={{ background: LINE[(i + k) % 4] }} />)}
            </div>
        ))}</div>
    );
}

/** What the posts of some weeks brought. */
export function Results() {
    return (
        <div className="flex h-44 items-center justify-between gap-2">{[30, 46, 38, 60, 52, 74, 66, 92].map((h, i) => <span key={i} className="w-3 rounded-full" style={{ height: `${h}%`, background: i === 7 ? LINE[3] : LINE[i % 2] }} />)}</div>
    );
}

/** A sketch in its frame, with the word that it is made up. */
export function SketchBox({ children }: { children: ReactNode }) {
    return <div><div className="mb-3"><Example /></div><div aria-hidden>{children}</div></div>;
}
