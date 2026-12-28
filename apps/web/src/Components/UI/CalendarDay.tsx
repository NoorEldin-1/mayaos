import dayjs from 'dayjs';
import { useCalendarStore } from '@stores/useCalendarStore';
import { useTranslation } from '@hooks/useTranslation';
import { formatDate } from '@/i18n/dates';
import PostChip from './PostChip';

const HOURS = Array.from({ length: 24 }, (_, i) => i);

export default function CalendarDay() {
    const { currentDate, posts } = useCalendarStore();
    const { lang } = useTranslation();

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
                    <div key={h} className="flex border-b last:border-b-0 border-carbon-100 min-h-[60px]">
                        <div className="w-[80px] shrink-0 p-2 text-end font-mono text-[11px] text-carbon-500 border-e border-carbon-100 tabular-nums">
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
