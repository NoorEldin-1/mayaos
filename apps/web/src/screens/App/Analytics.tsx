'use client';

import { Head, usePage } from '@/lib/inertia';
import AppLayout from '@components/Layout/AppLayout';
import AnalyticsPanel from '@components/Analytics/AnalyticsPanel';
import { useTranslation } from '@hooks/useTranslation';
import { Row, useApi } from '@/modules/kit';
import { ReachScene } from '@/scenes/marketing';

export default function Analytics() {
    const { t } = useTranslation();
    // This page stays open when the plan leaves Marketing out; its numbers do not.
    const closed = usePage().props.sections?.marketing;
    const { data } = useApi<Row>(closed && closed !== 'overflow_read_only' ? null : '/api/marketing/overview?days=30');

    return (
        <AppLayout>
            <Head title={t('analytics.title')} />
            <div className="space-y-5">
                <AnalyticsPanel />
                {data && <ReachScene data={data} />}
            </div>
        </AppLayout>
    );
}
