import dayjs from 'dayjs';
import clsx from 'clsx';
import { useCalendarStore } from '@stores/useCalendarStore';
import { useTranslation } from '@hooks/useTranslation';
import { formatDate } from '@/i18n/dates';
import PostChip from './PostChip';

export default function CalendarWeek() {
    const { currentDate, posts, setSelectedDate } = useCalendarStore();
    const { t, lang } = useTranslation();

    const start = currentDate.startOf('week');
    const days  = Array.from({ length: 7 }, (_, i) => start.add(i, 'day'));
    const today = dayjs();

    const postsForDay = (d: dayjs.Dayjs) =>
        posts.filter(p => p.published_at && dayjs(p.published_at).isSame(d, 'day'));

    return (
        <div className="flex-1 overflow-auto">
            <div className="grid grid-cols-7 min-h-[520px] h-full">
                {days.map((d, i) => {
                    const isToday = d.isSame(today, 'day');
                    const dayPosts = postsForDay(d);
                    return (
                        <div
                            key={i}
                            onClick={() => setSelectedDate(d)}
                            className={clsx(
                                'flex flex-col border-e last:border-e-0 border-carbon-200 p-3 cursor-pointer',
                                'hover:bg-carbon-50 transition-colors',
                            )}
                        >
                            <div className="flex items-center gap-2 mb-3">
                                <span className="font-mono text-[11px] uppercase tracking-[1px] text-carbon-500 font-medium">
                                    {formatDate(d, lang, 'ddd')}
                                </span>
                                <span className={clsx(
                                    'inline-flex w-7 h-7 items-center justify-center rounded-full text-sm',
                                    isToday ? 'bg-pulse-600 text-white font-semibold shadow-card' : 'text-carbon-900 font-medium',
                                )}>
                                    {d.date()}
                                </span>
                            </div>
                            {isToday && <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-pulse-700 dark:text-pulse-300"><span aria-hidden className="h-0.5 flex-1 rounded-full bg-pulse-500" /><span dir="ltr" className="tabular-nums">{today.format('HH:mm')}</span></p>}
                            <div className="flex flex-col gap-1.5 flex-1">
                                {dayPosts.length === 0 ? (
                                    <span className="text-[11px] text-carbon-500 italic">{t('calendar.noPosts')}</span>
                                ) : dayPosts.map(p => <PostChip key={p.id} post={p} big />)}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
