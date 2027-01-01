import { useCallback, useEffect, useState } from 'react';
import CalendarNav from '@components/UI/CalendarNav';
import CalendarMonth from '@components/UI/CalendarMonth';
import CalendarWeek from '@components/UI/CalendarWeek';
import CalendarDay from '@components/UI/CalendarDay';
import CalendarList from '@components/UI/CalendarList';
import ComposerModal from '@components/NewLaunch/ComposerModal';
import { useCalendarStore } from '@stores/useCalendarStore';
import { useModalStore } from '@stores/useModalStore';
import { Integration } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';
import axios from 'axios';

export default function CalendarPanel() {
    const { currentDate, view, selectedDate, setSelectedDate, setPosts, setLoading } = useCalendarStore();
    const openModal  = useModalStore((s) => s.open);
    const closeModal = useModalStore((s) => s.close);
    const [integrations, setIntegrations] = useState<Integration[]>([]);
    const { t } = useTranslation();

    const fetchPosts = useCallback(() => {
        const from = currentDate.startOf('month').toISOString();
        const to   = currentDate.endOf('month').toISOString();

        setLoading(true);
        axios
            .get('/api/posts', { params: { from, to } })
            .then((res) => setPosts(res.data))
            .catch(() => setPosts([]))
            .finally(() => setLoading(false));
    }, [currentDate, setLoading, setPosts]);

    useEffect(() => { fetchPosts(); }, [fetchPosts, view]);

    useEffect(() => {
        axios.get('/api/integrations', { params: { organic: 1 } })
            .then((res) => setIntegrations((res.data as Integration[]).filter((i) => !i.disabled)))
            .catch(() => setIntegrations([]));
    }, []);

    useEffect(() => {
        if (!selectedDate) return;

        const dateStr = selectedDate.hour(9).minute(0).format('YYYY-MM-DDTHH:mm');
        setSelectedDate(null); // clear so clicking the same day again re-opens

        openModal(
            t('calendar.schedulePost'),
            <ComposerModal
                integrations={integrations}
                selectedDate={dateStr}
                onClose={closeModal}
                onSaved={fetchPosts}
            />,
        );
    }, [selectedDate, integrations, openModal, closeModal, setSelectedDate, fetchPosts, t]);

    return (
        <>
            <div className="flex min-h-[calc(100vh-14rem)] flex-col overflow-hidden rounded-3xl border border-carbon-200 bg-glass">
                <CalendarNav />

                {view === 'month' && <CalendarMonth />}
                {view === 'week'  && <CalendarWeek />}
                {view === 'day'   && <CalendarDay />}
                {view === 'list'  && <CalendarList />}
            </div>
        </>
    );
}
