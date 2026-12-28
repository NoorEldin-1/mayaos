'use client';

import { Head } from '@/lib/inertia';
import AppLayout from '@components/Layout/AppLayout';
import { useTranslation } from '@hooks/useTranslation';
import TwitterAdsManagerPanel from '@components/Ads/TwitterAdsManagerPanel';

export default function TwitterAdsManager() {
    const { t } = useTranslation();
    return (
        <AppLayout>
            <Head title={t('app.twitterAdsManager')} />
            <TwitterAdsManagerPanel />
        </AppLayout>
    );
}
