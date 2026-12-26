import dayjs from 'dayjs';
import { useCalendarStore } from '@stores/useCalendarStore';
import { useModalStore } from '@stores/useModalStore';
import { useTranslation } from '@hooks/useTranslation';
import { formatDate } from '@/i18n/dates';
import PostDetails from './PostDetails';
import { POST_STATE_COLORS as BADGE_COLORS } from './postState';
import { CalendarDays } from 'lucide-react';

export default function CalendarList() {
    const { currentDate, posts } = useCalendarStore();
    const openModal = useModalStore((s) => s.open);
    const { t, lang } = useTranslation();

    const monthPosts = posts
        .filter(p => p.published_at && dayjs(p.published_at).isSame(currentDate, 'month'))
        .sort((a, b) => dayjs(a.published_at).valueOf() - dayjs(b.published_at).valueOf());

    if (monthPosts.length === 0) {
        return (
            <div className="flex-1 flex flex-col items-center justify-center text-carbon-500 gap-2 py-20">
                <span className="mb-1 grid size-12 place-items-center rounded-2xl bg-carbon-100 text-carbon-400"><CalendarDays size={22} /></span>
                <p className="text-sm">{t('calendar.empty')} {formatDate(currentDate, lang, 'MMMM YYYY')}.</p>
            </div>
        );
    }

    return (
        <div className="flex-1 overflow-auto">
            <div>
                <table className="w-full text-sm">
                    <thead className="bg-carbon-50">
                        <tr className="font-mono text-[11px] uppercase tracking-[1px]">
                            <th className="text-start px-4 py-2.5 text-carbon-500 font-medium">{t('calendar.col.when')}</th>
                            <th className="text-start px-4 py-2.5 text-carbon-500 font-medium">{t('calendar.col.status')}</th>
                            <th className="text-start px-4 py-2.5 text-carbon-500 font-medium">{t('calendar.col.content')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {monthPosts.map(p => (
                            <tr
                                key={p.id}
                                onClick={() => openModal(t('post.details'), <PostDetails post={p} />)}
                                className="border-t border-carbon-100 hover:bg-carbon-50 cursor-pointer"
                            >
                                {/* customColor1 is the theme's primary text — readable in light and dark. */}
                                <td className="px-4 py-3 text-carbon-900 whitespace-nowrap tabular-nums">
                                    {formatDate(p.published_at, lang, 'MMM D · h:mm A', 'D MMMM · HH:mm')}
                                </td>
                                <td className="px-4 py-3">
                                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${BADGE_COLORS[p.state]}`}>
                                        {t(`post.state.${p.state}`)}
                                    </span>
                                </td>
                                <td dir="auto" className="px-4 py-3 text-carbon-600 truncate max-w-[480px] text-start">
                                    {p.content?.slice(0, 120) || '—'}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
