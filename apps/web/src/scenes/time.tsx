'use client';

/** Time as it was spent: the round day, the week of shifts, and how full each project is. */
import { ReactNode, useState } from 'react';
import { Details, Dial, type Item, LINE, Ribbon, type Span, Stage, Track, usePicked } from '@components/Scene';
import { cn } from '@/lib/utils';
import { Row, useWords } from '@/modules/kit';

const DAY = 86_400_000;
const keyOf = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const startOf = (key: string) => new Date(`${key}T00:00`).getTime();
const point = (share: number, r: number) => { const a = (share - 0.25) * 2 * Math.PI; return `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`; };
const arc = (from: number, to: number, r: number) => `M ${point(from, r)} A ${r} ${r} 0 ${to - from > 0.5 ? 1 : 0} 1 ${point(to, r)}`;

/** One day as a round of 24 hours, with the stretches that were written down. */
export function DayScene({ entries, names, children }: { entries: Row[]; /** Several people are in the list, so each stretch says whose it is. */ names: boolean; children: ReactNode }) {
    const { tr, hours, clock, day, num } = useWords();
    const days = [...new Set(entries.map((e) => keyOf(Date.parse(e.started_at))))].sort().reverse();
    const [chosen, setChosen] = useState<string | null>(null);
    const at = chosen && days.includes(chosen) ? chosen : days[0];
    const start = at ? startOf(at) : 0;
    const now = Date.now();
    const ends: number[] = [];
    const mine = entries.filter((e) => keyOf(Date.parse(e.started_at)) === at).sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at)).map((e, i) => {
        const from = Date.parse(e.started_at);
        const to = Math.min(e.ended_at ? Date.parse(e.ended_at) : now, start + DAY);
        let lane = ends.findIndex((end) => end <= from);
        if (lane < 0) lane = ends.length;
        ends[lane] = to;
        return { e, i, lane: Math.min(lane, 2), from: Math.max(0, (from - start) / DAY), to: Math.max((from - start) / DAY + 0.004, (to - start) / DAY) };
    });
    const items: Item[] = mine.map(({ e }) => ({
        id: e.id, title: e.description || e.project || tr('Work without a name', 'عمل بلا اسم'), value: e.minutes === null ? tr('running', 'يعمل الآن') : hours(e.minutes), owner: names ? e.user_name : undefined,
        status: e.ended_at ? undefined : tr('Running now', 'يعمل الآن'), tone: e.ended_at ? 'neutral' : 'info', when: `${clock(e.started_at)}${e.ended_at ? ` – ${clock(e.ended_at)}` : ''}`,
        facts: [[tr('Project', 'المشروع'), e.project], [tr('Charged to a client', 'محسوب على عميل'), e.billable ? tr('Yes', 'نعم') : tr('No', 'لا')]],
    }));
    const [item, pick] = usePicked(items);
    const total = mine.reduce((s, { e }) => s + (e.minutes ?? Math.max(0, Math.round((now - Date.parse(e.started_at)) / 60_000))), 0);
    return (
        <Stage
            id="time" label={tr('the day, hour by hour', 'اليوم ساعة بساعة')} list={children} empty={mine.length ? undefined : <></>}
            toolbar={days.length > 1 && days.slice(0, 7).map((d) => <button key={d} type="button" aria-pressed={d === at} onClick={() => setChosen(d)} className={cn('h-8 rounded-lg border px-3 text-xs font-semibold transition-colors max-sm:h-10', d === at ? 'border-blaze-400 bg-carbon-100 text-carbon-900' : 'border-carbon-200 bg-card text-carbon-600 hover:border-carbon-300')}>{day(d)}</button>)}
            scene={(
                <div className="grid items-center gap-6 rounded-3xl border border-carbon-200 bg-glass p-4 sm:p-6 md:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
                    <div className="relative mx-auto aspect-square w-full max-w-[340px]">
                        <svg viewBox="-100 -100 200 200" aria-hidden className="absolute inset-0 size-full">
                            {Array.from({ length: 24 }, (_, h) => <line key={h} x1={h % 6 ? 84 : 80} x2={88} transform={`rotate(${(h / 24) * 360 - 90})`} stroke="rgb(var(--carbon-300))" strokeWidth={h % 6 ? 1.4 : 2.4} strokeLinecap="round" />)}
                            {[0, 6, 12, 18].map((h) => { const [x, y] = point(h / 24, 95).split(' '); return <text key={h} x={x} y={y} textAnchor="middle" dominantBaseline="central" className="fill-carbon-500 text-[8px]">{h}</text>; })}
                            {[70, 58, 46].map((r, k) => (k === 0 || mine.some((m) => m.lane === k)) && <circle key={r} r={r} fill="none" stroke="rgb(var(--carbon-200))" strokeWidth={8} />)}
                            {mine.map((m) => <path key={m.e.id} d={arc(m.from, Math.min(m.to, m.from + 0.9999), 70 - m.lane * 12)} fill="none" stroke={m.e.id === item?.id ? LINE[3] : LINE[m.i % 3]} strokeWidth={m.e.id === item?.id ? 10 : 8} className="cursor-pointer" onClick={() => pick({ id: m.e.id })} />)}
                        </svg>
                        <div className="absolute inset-0 m-auto flex size-28 flex-col items-center justify-center text-center">
                            <p className="font-display text-2xl font-semibold tabular-nums text-carbon-900">{hours(total)}</p>
                            <p className="text-xs text-carbon-500">{at && day(at)}</p>
                        </div>
                    </div>
                    <div className="min-w-0 space-y-1.5">
                        {items.slice(0, 8).map((s, k) => (
                            <button key={s.id} type="button" aria-pressed={s.id === item?.id} onClick={() => pick(s)} className={cn('flex min-h-11 w-full items-center gap-3 rounded-2xl border px-3 py-2 text-start transition-colors', s.id === item?.id ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-card hover:border-carbon-300')}>
                                <span aria-hidden className="h-8 w-1 shrink-0 rounded-full" style={{ background: s.id === item?.id ? LINE[3] : LINE[k % 3] }} />
                                <span className="min-w-0 flex-1"><span dir="auto" className="block truncate text-body-sm font-semibold text-carbon-900">{s.title}</span><span className="block truncate text-xs tabular-nums text-carbon-500">{[s.when, s.owner].filter(Boolean).join(' · ')}</span></span>
                                <span className="shrink-0 text-body-sm font-semibold tabular-nums text-carbon-900">{s.value}</span>
                            </button>
                        ))}
                        {items.length > 8 && <p className="text-xs text-carbon-500">{tr(`${num(items.length - 8)} more in the list below`, `و${num(items.length - 8)} أخرى في القائمة بالأسفل`)}</p>}
                    </div>
                </div>
            )}
            panel={<Details item={item} eyebrow={tr('Written down', 'وقت مسجل')} />}
        />
    );
}

/** Tasks by when they are due. */
export function TaskTrack({ items, rows, picked, onPick }: { items: Item[]; rows: Row[]; picked?: string; onPick: (item: { id: string }) => void }) {
    const { tr } = useWords();
    const today = startOf(keyOf(Date.now()));
    const place = (r: Row) => {
        if (['done', 'cancelled'].includes(r.status)) return 'ended';
        if (!r.due_at) return 'free';
        const due = Date.parse(r.due_at);
        return due < Date.now() ? 'late' : due < today + DAY ? 'today' : due < today + 7 * DAY ? 'week' : 'later';
    };
    const stops = ([['late', tr('Late', 'متأخرة')], ['today', tr('Today', 'اليوم')], ['week', tr('In 7 days', 'خلال 7 أيام')], ['later', tr('Later', 'لاحقًا')], ['free', tr('No date', 'بلا موعد')], ['ended', tr('Finished', 'انتهت')]] as const)
        .map(([id, title]) => ({ id, title, items: items.filter((_, i) => place(rows[i]) === id) }));
    return <Track picked={picked} onPick={onPick} none={tr('None here.', 'لا شيء هنا.')} stops={stops} />;
}

/** The week of shifts, a row for each person, with their leaves on it. */
export function ShiftScene({ data, from, onOpen, children }: { data: Row; from: string; onOpen?: (shift: Row) => void; children: ReactNode }) {
    const { tr, clock, day, lang, num } = useWords();
    const start = startOf(from);
    const end = start + 7 * DAY;
    const date = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric' });
    const rows = (data.employees as Row[]).map((e) => {
        const shifts: Span[] = data.shifts.filter((s: Row) => s.employee_id === e.id).map((s: Row) => ({
            id: s.id, title: `${clock(s.starts_at)} – ${clock(s.ends_at)}`, owner: e.name, from: Date.parse(s.starts_at), to: Date.parse(s.ends_at), tone: 'neutral', note: s.note,
            facts: [[tr('Day', 'اليوم'), day(keyOf(Date.parse(s.starts_at)))]], onOpen: onOpen && (() => onOpen(s)), open: tr('Change this shift', 'تعديل هذه الوردية'),
        }));
        const leaves: Span[] = data.leaves.filter((l: Row) => l.employee_id === e.id).map((l: Row, i: number) => ({
            id: `leave${e.id}${i}`, title: tr('Away', 'غائب'), owner: e.name, status: tr('On leave', 'في إجازة'), tone: 'warn', from: Math.max(start, startOf(l.from_date.slice(0, 10))), to: Math.min(end, startOf(l.to_date.slice(0, 10)) + DAY),
            facts: [[tr('From', 'من'), day(l.from_date)], [tr('To', 'إلى'), day(l.to_date)]],
        }));
        return { id: e.id, title: e.name, note: shifts.length ? tr(shifts.length === 1 ? '1 shift' : `${num(shifts.length)} shifts`, `الورديات: ${num(shifts.length)}`) : e.job_title, items: [...shifts, ...leaves] };
    });
    const spans = rows.flatMap((r) => r.items);
    const [item, pick] = usePicked(spans);
    return (
        <Stage
            id="shifts" label={tr('the week of each person', 'أسبوع كل موظف')} list={children} empty={spans.length ? undefined : <></>}
            scene={(
                <>
                    <Ribbon
                        rows={rows.slice(0, 12)} from={start} to={end} now={Date.now()} picked={item?.id} onPick={pick} none={tr('No shift this week', 'بلا وردية هذا الأسبوع')}
                        marks={Array.from({ length: 7 }, (_, i) => ({ at: start + i * DAY, text: date.format(start + i * DAY) }))}
                    />
                    {rows.length > 12 && <p className="mt-2 text-xs text-carbon-500">{tr(`${num(rows.length - 12)} more people in the table below`, `و${num(rows.length - 12)} آخرون في الجدول بالأسفل`)}</p>}
                </>
            )}
            panel={<Details item={item} eyebrow={item?.status ? tr('Leave', 'الإجازة') : tr('Shift', 'الوردية')} />}
        />
    );
}

/** Each project as a measure: how much of the hours agreed was used. */
export function ProjectDials({ items, shares, picked, onPick }: { items: Item[]; shares: { percent: number | null; text: string }[]; picked?: string; onPick: (item: { id: string }) => void }) {
    const { tr } = useWords();
    return (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]">
            {items.map((p, i) => {
                const { percent, text } = shares[i];
                return (
                    <button key={p.id} type="button" aria-pressed={p.id === picked} onClick={() => onPick(p)} className={cn('flex min-w-0 flex-col items-center gap-1 rounded-3xl border px-2 pb-3 pt-4 text-center transition-colors', p.id === picked ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-card hover:border-carbon-300')}>
                        <Dial size={132} value={percent} text={percent === null ? '—' : `${percent}%`} label={percent === null ? tr('no limit set', 'بلا حد') : tr('of the hours', 'من الساعات')} tone={percent !== null && percent > 100 ? 'bad' : percent !== null && percent >= 80 ? 'warn' : undefined} />
                        <span dir="auto" className="w-full truncate text-body-sm font-semibold text-carbon-900">{p.title}</span>
                        <span className="w-full truncate text-xs tabular-nums text-carbon-500">{text}</span>
                    </button>
                );
            })}
        </div>
    );
}
