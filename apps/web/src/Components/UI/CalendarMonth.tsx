import { useState } from 'react';
import dayjs from 'dayjs';
import { useCalendarStore } from '@stores/useCalendarStore';
import { useTranslation } from '@hooks/useTranslation';
import { formatDate } from '@/i18n/dates';
import PostChip from './PostChip';
import clsx from 'clsx';

// Posts shown per day before collapsing the rest behind "+N more".
const VISIBLE_POSTS = 3;

export default function CalendarMonth() {
    const { currentDate, posts, setSelectedDate } = useCalendarStore();
    const { t, lang } = useTranslation();

    // Sunday-first headers to match the grid (startOfMonth.day(), 0 = Sunday),
    // named in the UI language.
    const dayNames = Array.from({ length: 7 }, (_, i) => formatDate(dayjs().day(i), lang, 'ddd'));

    // Days whose full post list is expanded, keyed by YYYY-MM-DD.
    const [expandedDays, setExpandedDays] = useState<Set<string>>(new Set());

    const toggleDay = (key: string) =>
        setExpandedDays((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });

    const startOfMonth = currentDate.startOf('month');
    const endOfMonth   = currentDate.endOf('month');
    const startDay     = startOfMonth.day(); // 0=Sun

    // Build grid: pad with days from prev month
    const cells: (dayjs.Dayjs | null)[] = [
        ...Array(startDay).fill(null),
        ...Array.from({ length: endOfMonth.date() }, (_, i) => startOfMonth.add(i, 'day')),
    ];

    // Pad to full 6 rows
    while (cells.length % 7 !== 0) cells.push(null);

    const today = dayjs();

    const postsForDay = (date: dayjs.Dayjs) =>
        posts.filter((p) => p.published_at && dayjs(p.published_at).isSame(date, 'day'));

    return (
        // overflow-y-auto: an expanded day grows its row, so the grid may need to scroll.
        <div className="flex-1 overflow-y-auto">
            {/* Day headers */}
            <div className="grid grid-cols-7 border-b border-carbon-100 bg-carbon-50">
                {dayNames.map((d) => (
                    <div key={d} className="py-2.5 text-center font-mono text-[11px] font-medium uppercase tracking-[1px] text-carbon-500">
                        {d}
                    </div>
                ))}
            </div>

            {/* Cells */}
            {/* min-h-full, not h-full: with a fixed height, CSS grid shrinks rows
                back to the cells' 100px minimum and an overfull day spills over
                (and sits under) the row below. Rows now grow with their posts and
                still stretch to fill the screen when they're short. */}
            <div className="grid grid-cols-7 min-h-full">
                {cells.map((day, i) => {
                    const dayPosts = day ? postsForDay(day) : [];
                    const dayKey   = day?.format('YYYY-MM-DD') ?? '';
                    const expanded = expandedDays.has(dayKey);
                    const hidden   = dayPosts.length - VISIBLE_POSTS;
                    const isToday  = day?.isSame(today, 'day');
                    const isCurrent = day?.isSame(currentDate, 'month');

                    return (
                        <div
                            key={i}
                            onClick={() => day && setSelectedDate(day)}
                            className={clsx(
                                'min-h-[108px] border-b border-e border-carbon-100 p-1.5 cursor-pointer [&:nth-child(7n)]:border-e-0',
                                'hover:bg-carbon-50 transition-colors',
                                !isCurrent && 'opacity-40'
                            )}
                        >
                            {day && (
                                <>
                                    <span className={clsx(
                                        'inline-flex w-6 h-6 items-center justify-center rounded-full text-xs mb-1 tabular-nums',
                                        isToday
                                            ? 'bg-brand-gradient text-white font-semibold shadow-card'
                                            : 'text-carbon-600 font-medium'
                                    )}>
                                        {day.date()}
                                    </span>

                                    <div className="space-y-0.5">
                                        {(expanded ? dayPosts : dayPosts.slice(0, VISIBLE_POSTS)).map((p) => (
                                            <PostChip key={p.id} post={p} />
                                        ))}
                                        {hidden > 0 && (
                                            <button
                                                type="button"
                                                // The cell itself opens the composer for this day;
                                                // don't let the toggle trigger that too.
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    toggleDay(dayKey);
                                                }}
                                                aria-expanded={expanded}
                                                // A bottom border instead of text-decoration: one continuous
                                                // line under both the label and the arrow, so they can't
                                                // sit at different heights.
                                                className="mt-0.5 ms-1 inline-flex items-center gap-0.5 border-b border-current leading-tight text-[11px] font-medium text-pulse-600 cursor-pointer hover:opacity-80"
                                            >
                                                {expanded ? t('calendar.showLess') : t('calendar.more').replace('{n}', String(hidden))}
                                                <span
                                                    aria-hidden="true"
                                                    // Nudge each arrow 1px in the direction it points.
                                                    className={clsx('relative text-[9px]', expanded ? '-top-px' : 'top-px')}
                                                >
                                                    {expanded ? '▲' : '▼'}
                                                </span>
                                            </button>
                                        )}
                                    </div>
                                </>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
