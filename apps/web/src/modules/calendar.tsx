'use client';

/** A calendar for anything with a date: a month, a week, a day or a list. The page says what is on it. */
import type { LucideIcon } from 'lucide-react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ReactNode } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { Badge, Empty, Tone, useWords } from './kit';

export interface CalItem {
    id: string;
    /** 2027-01-31, where the workspace is. */
    day: string;
    /** 09:30, when it has an hour. */
    time?: string | null;
    end?: string | null;
    title: string;
    kind: string;
    icon: LucideIcon;
    /** The edge that tells the kinds apart, for example "border-s-carbon-800". */
    edge: string;
    /** Smaller numbers first on a day. */
    rank?: number;
    badges?: { text: string; tone?: Tone }[];
    place?: string | null;
    onOpen?: () => void;
}
export type View = 'month' | 'week' | 'day' | 'agenda';

/* Days are plain text, counted in UTC, so that no clock change can lose or repeat one. */
export const addDay = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();
const firstOf = (day: string): string => `${day.slice(0, 7)}-01`;
const shiftMonth = (day: string, n: number): string => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 10);
/** Six weeks, so that the page does not jump from one month to the next. */
export const monthDays = (day: string): string[] => {
    const start = addDay(firstOf(day), -weekday(firstOf(day)));
    return Array.from({ length: 42 }, (_, i) => addDay(start, i));
};
const weekDays = (day: string): string[] => Array.from({ length: 7 }, (_, i) => addDay(day, i - weekday(day)));

/** A moment as a day and an hour on the clocks of a place. */
export function dayAndTime(iso: string, timeZone: string): [day: string, time: string] {
    const [day, time] = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)).split(' ');
    return [day, time];
}

const span = (i: CalItem): string => (i.time ? (i.end ? `${i.time} – ${i.end}` : i.time) : '');
const byHour = (a: CalItem, b: CalItem): number => (a.time ?? '').localeCompare(b.time ?? '') || (a.rank ?? 0) - (b.rank ?? 0) || a.title.localeCompare(b.title);

export function Calendar({ items, total, today, day, onDay, view, onView, filters }: { items: CalItem[]; /** How many there are without the filters. */ total: number; today: string; day: string; onDay: (day: string) => void; view: View; onView: (view: View) => void; filters?: ReactNode }) {
    const { tr, num, lang } = useWords();
    const format = (options: Intl.DateTimeFormatOptions) => (d: string) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { ...options, timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
    const long = format({ weekday: 'long', day: 'numeric', month: 'long' });
    const short = format({ day: 'numeric', month: 'short' });
    const name = format({ weekday: 'short' });
    const on = (d: string): CalItem[] => items.filter((i) => i.day === d).sort(byHour);
    const month = monthDays(day);
    const week = weekDays(day);
    const label = view === 'week' ? `${short(week[0])} – ${short(week[6])}` : view === 'day' ? long(day) : format({ month: 'long', year: 'numeric' })(day);
    const move = (n: number) => onDay(view === 'week' ? addDay(day, 7 * n) : view === 'day' ? addDay(day, n) : shiftMonth(day, n));
    const views: [View, string][] = [['month', tr('Month', 'شهر')], ['week', tr('Week', 'أسبوع')], ['day', tr('Day', 'يوم')], ['agenda', tr('List', 'قائمة')]];
    const listed = [...new Set(items.filter((i) => i.day.slice(0, 7) === day.slice(0, 7)).map((i) => i.day))].sort();
    const mark = (d: string, inside = true) => <span className={cn('flex size-6 items-center justify-center rounded-full text-xs font-semibold tabular-nums', d === today ? 'bg-carbon-900 text-carbon-0' : inside ? 'text-carbon-800' : 'text-carbon-500')}>{Number(d.slice(8))}</span>;

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" className="px-3" aria-label={tr('Earlier', 'السابق')} onClick={() => move(-1)}><ChevronLeft size={16} className="rtl:-scale-x-100" /></Button>
                <h2 aria-live="polite" className="min-w-36 text-center text-body font-bold text-carbon-900">{label}</h2>
                <Button variant="secondary" className="px-3" aria-label={tr('Later', 'التالي')} onClick={() => move(1)}><ChevronRight size={16} className="rtl:-scale-x-100" /></Button>
                <Button variant="ghost" onClick={() => onDay(today)}>{tr('Today', 'اليوم')}</Button>
                <div role="group" aria-label={tr('View', 'العرض')} className="flex rounded-lg border border-carbon-200 p-0.5 sm:ms-auto">
                    {views.map(([key, text]) => <button key={key} type="button" aria-pressed={view === key} onClick={() => onView(key)} className={cn('h-8 rounded-md px-3 text-sm font-medium', view === key ? 'bg-carbon-900 text-carbon-0' : 'text-carbon-600')}>{text}</button>)}
                </div>
            </div>
            {filters}
            <p role="status" className="text-xs tabular-nums text-carbon-500">{items.length === total ? tr(`${num(total)} items`, `العناصر: ${num(total)}`) : tr(`${num(items.length)} of ${num(total)} shown`, `يظهر ${num(items.length)} من ${num(total)}`)}</p>

            {view === 'month' && (
                <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
                    <div className="overflow-hidden rounded-2xl border border-carbon-200 bg-card lg:col-span-2">
                        <div className="grid grid-cols-7 border-b border-carbon-100 text-center text-xs font-medium text-carbon-500" aria-hidden>{month.slice(0, 7).map((d) => <span key={d} className="truncate px-1 py-2">{name(d)}</span>)}</div>
                        <div className="grid grid-cols-7">
                            {month.map((d) => {
                                const own = on(d);
                                return (
                                    <button key={d} type="button" aria-pressed={d === day} aria-label={`${long(d)}, ${tr(`${own.length} items`, `العناصر: ${own.length}`)}`} onClick={() => onDay(d)} className={cn('flex min-h-14 min-w-0 flex-col gap-1 border-b border-e border-carbon-100 p-1 text-start sm:min-h-24 sm:p-1.5 [&:nth-child(7n)]:border-e-0', d === day ? 'bg-carbon-100' : 'hover:bg-carbon-50')}>
                                        {mark(d, d.slice(0, 7) === day.slice(0, 7))}
                                        {own.length > 0 && <span className="text-xs font-semibold tabular-nums text-carbon-600 sm:hidden">{num(own.length)}</span>}
                                        <span className="hidden w-full flex-col gap-1 sm:flex">
                                            {own.slice(0, 3).map((i) => <span key={i.id} dir="auto" className={cn('truncate border-s-2 ps-1.5 text-xs leading-5 text-carbon-700', i.edge)}>{i.title}</span>)}
                                            {own.length > 3 && <span className="ps-1.5 text-xs text-carbon-500">{tr(`${num(own.length - 3)} more`, `و${num(own.length - 3)} أخرى`)}</span>}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    <section className="space-y-3 rounded-2xl border border-carbon-200 bg-card p-4">
                        <h3 className="text-body-sm font-bold text-carbon-900">{long(day)}</h3>
                        <Lines items={on(day)} empty={tr('Nothing on this day.', 'لا شيء في هذا اليوم.')} />
                    </section>
                </div>
            )}
            {(view === 'week' || view === 'day') && <Hours days={view === 'week' ? week : [day]} on={on} head={(d) => <><span className="text-xs text-carbon-500">{name(d)}</span>{mark(d)}</>} onDay={view === 'week' ? (d) => { onDay(d); onView('day'); } : undefined} title={long} />}
            {view === 'agenda' && (!listed.length ? <Empty text={tr('Nothing in this month, or the filters hide it.', 'لا شيء في هذا الشهر، أو أن التصفية تخفيه.')} /> : (
                <div className="space-y-6">{listed.map((d) => <section key={d} className="space-y-2.5"><h3 className="flex items-center gap-2 text-body-sm font-bold text-carbon-900">{long(d)}{d === today && <Badge>{tr('Today', 'اليوم')}</Badge>}</h3><Lines items={on(d)} empty="" /></section>)}</div>
            ))}
        </div>
    );
}

export function Lines({ items, empty }: { items: CalItem[]; empty: string }) {
    if (!items.length) return <p className="py-4 text-body-sm text-carbon-500">{empty}</p>;
    return (
        <ul className="space-y-2">
            {items.map((i) => {
                const Icon = i.icon;
                return (
                    <li key={i.id} className={cn('rounded-lg border border-s-4 border-carbon-200 bg-card px-3 py-2.5', i.edge)}>
                        <p className="flex flex-wrap items-center gap-x-2 text-xs text-carbon-500"><Icon size={13} aria-hidden />{i.kind}{i.time && <span dir="ltr" className="tabular-nums">{span(i)}</span>}</p>
                        {i.onOpen
                            ? <button type="button" dir="auto" onClick={i.onOpen} className="mt-0.5 max-w-full rounded text-start text-body-sm font-medium text-carbon-900 underline-offset-4 [overflow-wrap:anywhere] hover:underline">{i.title}</button>
                            : <p dir="auto" className="mt-0.5 text-body-sm font-medium text-carbon-900 [overflow-wrap:anywhere]">{i.title}</p>}
                        {i.place && <p dir="auto" className="text-xs text-carbon-500 [overflow-wrap:anywhere]">{i.place}</p>}
                        {i.badges && i.badges.length > 0 && <p className="mt-1.5 flex flex-wrap gap-1.5">{i.badges.map((b) => <Badge key={b.text} tone={b.tone}><span dir="auto">{b.text}</span></Badge>)}</p>}
                    </li>
                );
            })}
        </ul>
    );
}

/** One row for each hour. What has no hour stands above them. */
function Hours({ days, on, head, title, onDay }: { days: string[]; on: (day: string) => CalItem[]; head: (day: string) => ReactNode; title: (day: string) => string; onDay?: (day: string) => void }) {
    const { tr } = useWords();
    const timed = days.flatMap(on).filter((i) => i.time);
    const from = Math.min(8, ...timed.map((i) => Number(i.time!.slice(0, 2))));
    const to = Math.max(18, ...timed.map((i) => Number(i.time!.slice(0, 2)) + 1));
    const chip = (i: CalItem) => {
        const text = <>{i.time && <span dir="ltr" className="block tabular-nums text-carbon-500">{span(i)}</span>}<span dir="auto" className="block [overflow-wrap:anywhere]">{i.title}</span></>;
        const look = cn('block w-full rounded-md border-s-2 bg-carbon-50 px-1.5 py-1 text-start text-xs font-medium text-carbon-800', i.edge);
        return i.onOpen ? <button key={i.id} type="button" onClick={i.onOpen} className={cn(look, 'hover:bg-carbon-100')}>{text}</button> : <div key={i.id} className={look}>{text}</div>;
    };
    const cell = 'space-y-1 border-s border-carbon-100 p-1 align-top';
    return (
        <div className="relative overflow-x-auto rounded-2xl border border-carbon-200 bg-card">
            <table className={cn('w-full table-fixed', days.length > 1 && 'min-w-[720px]')}>
                <thead><tr className="border-b border-carbon-100"><td className="w-14" />{days.map((d) => <th key={d} scope="col" className="border-s border-carbon-100 py-2 font-normal">{onDay ? <button type="button" aria-label={title(d)} onClick={() => onDay(d)} className="mx-auto flex flex-col items-center gap-0.5 rounded-md px-2 hover:bg-carbon-50">{head(d)}</button> : <span className="flex flex-col items-center gap-0.5">{head(d)}</span>}</th>)}</tr></thead>
                <tbody>
                    <tr className="border-b border-carbon-100"><th scope="row" className="px-1 py-2 text-xs font-normal text-carbon-500">{tr('No hour', 'بلا ساعة')}</th>{days.map((d) => <td key={d} className={cell}>{on(d).filter((i) => !i.time).map(chip)}</td>)}</tr>
                    {Array.from({ length: to - from }, (_, n) => String(from + n).padStart(2, '0')).map((hour) => (
                        <tr key={hour} className="border-b border-carbon-100 last:border-0"><th scope="row" className="h-11 px-1 py-2 align-top text-xs font-normal tabular-nums text-carbon-500"><span dir="ltr">{hour}:00</span></th>{days.map((d) => <td key={d} className={cell}>{on(d).filter((i) => i.time?.slice(0, 2) === hour).map(chip)}</td>)}</tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
