'use client';

/** Calls as a wave: how many came in each hour, and the one that is on the line now. */
import { useState } from 'react';
import { type Item, State, Wave } from '@components/Scene';
import { cn } from '@/lib/utils';
import { Row, useWords } from '@/modules/kit';

const DAY = 86_400_000;
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

export function CallWave({ items, rows, picked, onPick }: { items: Item[]; rows: Row[]; picked?: string; onPick: (item: { id: string }) => void }) {
    const { tr, num, lang } = useWords();
    const [bar, setBar] = useState<string | null>(null);
    const today = new Date();
    const at = rows.map((r) => new Date(r.started_at ?? r.created_at));
    // By hour when somebody called today, otherwise by day over the last two weeks.
    const hourly = at.some((d) => sameDay(d, today));
    const clock = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { hour: 'numeric', hour12: lang === 'ar' });
    const date = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short' });
    const bars = hourly
        ? Array.from({ length: 24 }, (_, h) => ({ id: `h${h}`, when: clock.format(new Date(today.getFullYear(), today.getMonth(), today.getDate(), h)), now: h === today.getHours(), has: (d: Date) => sameDay(d, today) && d.getHours() === h }))
        : Array.from({ length: 14 }, (_, i) => { const day = new Date(today.getTime() - (13 - i) * DAY); return { id: `d${i}`, when: date.format(day), now: i === 13, has: (d: Date) => sameDay(d, day) }; });
    const inside = (b: (typeof bars)[number]) => at.map((d, i) => (b.has(d) ? i : -1)).filter((i) => i >= 0);
    const chosen = bars.find((b) => b.id === bar);
    const live = rows.map((r, i) => (r.status === 'active' ? i : -1)).filter((i) => i >= 0);
    const shown = (chosen ? inside(chosen) : rows.map((_, i) => i)).slice(0, 8);
    const card = (i: number) => (
        <button key={items[i].id} type="button" aria-label={[items[i].title, items[i].status, items[i].value, items[i].when].filter(Boolean).join(', ')} aria-pressed={items[i].id === picked} onClick={() => onPick(items[i])} className={cn('min-h-11 min-w-0 rounded-2xl border px-3 py-2.5 text-start transition-colors', items[i].id === picked ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-card hover:border-carbon-300')}>
            <span className="flex items-baseline justify-between gap-2 text-body-sm"><span dir="auto" className="min-w-0 truncate font-semibold text-carbon-900">{items[i].title}</span>{items[i].value && <span className="shrink-0 tabular-nums text-carbon-700">{items[i].value}</span>}</span>
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-carbon-500">{items[i].status && <State tone={items[i].tone}>{items[i].status}</State>}{items[i].when && <span className="truncate">{items[i].when}</span>}</span>
        </button>
    );
    return (
        <div className="space-y-4">
            {live.length > 0 && <div className="rounded-3xl border border-blaze-400 bg-glass p-3"><p className="mb-2 px-1 text-xs font-semibold text-carbon-900">{tr('On the line now', 'جارية الآن')}</p><div className="grid gap-2 sm:grid-cols-2">{live.slice(0, 4).map(card)}</div></div>}
            <Wave
                label={hourly ? tr('Calls today, by hour', 'مكالمات اليوم حسب الساعة') : tr('Calls of the last 14 days', 'مكالمات آخر 14 يومًا')} picked={bar ?? undefined} onPick={(b) => setBar(b.id === bar ? null : b.id)}
                bars={bars.map((b) => { const n = inside(b).length; return { id: b.id, label: b.when, value: n, text: tr(`${num(n)} calls`, `${num(n)} مكالمة`), now: b.now }; })}
            />
            <p className="text-xs text-carbon-500">{hourly ? tr('Calls today, by hour.', 'مكالمات اليوم حسب الساعة.') : tr('Calls of the last 14 days.', 'مكالمات آخر 14 يومًا.')} {chosen ? tr(`Below: ${chosen.when}.`, `بالأسفل: ${chosen.when}.`) : tr('Press a bar to see its calls.', 'اضغط على عمود لترى مكالماته.')}</p>
            {shown.length ? <div className="grid gap-2 sm:grid-cols-2">{shown.map(card)}</div> : <p className="text-body-sm text-carbon-500">{tr('No calls at that time.', 'لا مكالمات في هذا الوقت.')}</p>}
        </div>
    );
}
