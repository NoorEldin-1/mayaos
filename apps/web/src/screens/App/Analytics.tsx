'use client';

import { Head } from '@/lib/inertia';
import AppLayout from '@components/Layout/AppLayout';
import AnalyticsPanel from '@components/Analytics/AnalyticsPanel';
import { useTranslation } from '@hooks/useTranslation';

export default function Analytics() {
    const { t } = useTranslation();

    return (
        <AppLayout>
            <Head title={t('analytics.title')} />
            <AnalyticsPanel />
        </AppLayout>
    );
}
