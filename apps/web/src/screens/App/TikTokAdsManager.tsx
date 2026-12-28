'use client';

import { Head } from '@/lib/inertia';
import AppLayout from '@components/Layout/AppLayout';
import { useTranslation } from '@hooks/useTranslation';
import TikTokAdsManagerPanel from '@components/Ads/TikTokAdsManagerPanel';

export default function TikTokAdsManager() {
    const { t } = useTranslation();
    return (
        <AppLayout>
            <Head title={t('app.tiktokAdsManager')} />
            <TikTokAdsManagerPanel />
        </AppLayout>
    );
}
