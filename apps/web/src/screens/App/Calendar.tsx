'use client';

import { Head } from '@/lib/inertia';
import AppLayout from '@components/Layout/AppLayout';
import CalendarPanel from '@components/Calendar/CalendarPanel';
import PageHeader from '@components/UI/PageHeader';
import { useTranslation } from '@hooks/useTranslation';

export default function Calendar() {
    const { t } = useTranslation();
    return (
        <AppLayout>
            <Head title={t('app.calendar')} />
            <PageHeader eyebrow={t('page.eyebrow.content')} title={t('app.calendar')} />
            <CalendarPanel />
        </AppLayout>
    );
}
