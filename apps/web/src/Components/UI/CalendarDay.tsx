import dayjs from 'dayjs';
import { useCalendarStore } from '@stores/useCalendarStore';
import { useTranslation } from '@hooks/useTranslation';
import { formatDate } from '@/i18n/dates';
import PostChip from './PostChip';

const HOURS = Array.from({ length: 24 }, (_, i) => i);

export default function CalendarDay() {
    const { currentDate, posts } = useCalendarStore();
    const { lang } = useTranslation();
    const now = dayjs();
    const today = currentDate.isSame(now, 'day');

    const postsAtHour = (h: number) =>
        posts.filter(p =>
            p.published_at
            && dayjs(p.published_at).isSame(currentDate, 'day')
            && dayjs(p.published_at).hour() === h,
        );

    return (
        <div className="flex-1 overflow-auto">
            {HOURS.map(h => {
                const slot = postsAtHour(h);
                return (
                    <div key={h} className="relative flex border-b last:border-b-0 border-carbon-200 min-h-[60px]">
                        {today && now.hour() === h && <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-pulse-500" style={{ top: `${(now.minute() / 60) * 100}%` }}><span dir="ltr" className="absolute start-0 top-0 rounded-b-md bg-pulse-600 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-white">{now.format('HH:mm')}</span></div>}
                        <div className="w-[80px] shrink-0 p-2 text-end font-mono text-[11px] text-carbon-500 border-e border-carbon-200 tabular-nums">
                            {formatDate(dayjs().hour(h).minute(0), lang, 'h A', 'HH:mm')}
                        </div>
                        <div className="flex-1 p-2 flex flex-col gap-1">
                            {slot.length === 0 ? null : slot.map(p => <PostChip key={p.id} post={p} />)}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
