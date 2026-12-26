import dayjs from 'dayjs';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useCalendarStore } from '@stores/useCalendarStore';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';
import { formatDate } from '@/i18n/dates';

type View = 'month' | 'week' | 'day' | 'list';
const views: View[] = ['month', 'week', 'day', 'list'];

export default function CalendarNav() {
    const { t, lang, isRtl } = useTranslation();
    const { view, currentDate, setView, prev, next, today, setSelectedDate } = useCalendarStore();

    const label = (() => {
        if (view === 'month') return formatDate(currentDate, lang, 'MMMM YYYY');
        if (view === 'week') {
            const start = formatDate(currentDate.startOf('week'), lang, 'MMM D', 'D MMMM');
            const end   = formatDate(currentDate.endOf('week'), lang, 'MMM D, YYYY', 'D MMMM YYYY');
            return `${start} – ${end}`;
        }
        return formatDate(currentDate, lang, 'dddd, MMMM D, YYYY', 'dddd، D MMMM YYYY');
    })();

    // Chevrons point the way time moves on screen, so they flip in RTL.
    const PrevIcon = isRtl ? ChevronRight : ChevronLeft;
    const NextIcon = isRtl ? ChevronLeft : ChevronRight;
    const iconBtn = 'grid size-8 place-items-center rounded-lg border border-carbon-200 bg-card text-carbon-600 transition-colors hover:bg-carbon-50 hover:text-carbon-900';

    return (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-carbon-100 px-4 py-3">
            {/* Date navigation */}
            <div className="flex items-center gap-2">
                <button onClick={prev} className={iconBtn} aria-label="Previous"><PrevIcon size={16} /></button>
                <button onClick={next} className={iconBtn} aria-label="Next"><NextIcon size={16} /></button>
                <button
                    onClick={today}
                    className="h-8 rounded-lg border border-carbon-200 bg-card px-3 text-xs font-semibold text-carbon-700 transition-colors hover:bg-carbon-50"
                >
                    {t('calendar.today')}
                </button>
                <span className="ms-1 font-display text-lg font-bold tracking-[-0.3px] text-carbon-900">{label}</span>
            </div>

            <div className="flex items-center gap-2">
                {/* View switcher */}
                <div role="tablist" className="flex items-center gap-0.5 rounded-lg bg-carbon-100 p-0.5 text-xs font-medium">
                    {views.map((v) => (
                        <button
                            key={v}
                            role="tab"
                            aria-selected={view === v}
                            onClick={() => setView(v)}
                            className={cn(
                                'rounded-md px-3 py-1.5 transition-all',
                                view === v
                                    ? 'bg-card font-semibold text-carbon-900 shadow-sidebar-card'
                                    : 'text-carbon-500 hover:text-carbon-900',
                            )}
                        >
                            {t(`calendar.view.${v}`)}
                        </button>
                    ))}
                </div>

                <button
                    onClick={() => setSelectedDate(dayjs())}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-carbon-900 px-3 text-xs font-semibold text-carbon-0 transition-colors hover:bg-carbon-800"
                >
                    <Plus size={14} />
                    {t('calendar.schedulePost')}
                </button>
            </div>
        </div>
    );
}
