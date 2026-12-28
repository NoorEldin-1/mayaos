'use client';

import { Head } from '@/lib/inertia';
import AppLayout from '@components/Layout/AppLayout';
import { useTranslation } from '@hooks/useTranslation';
import MetaAdsManagerPanel from '@components/Ads/MetaAdsManagerPanel';

export default function AdsManager() {
    const { t } = useTranslation();
    return (
        <AppLayout>
            <Head title={t('app.adsManager')} />
            <MetaAdsManagerPanel />
        </AppLayout>
    );
}
