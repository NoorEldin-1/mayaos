'use client';

import { Head } from '@/lib/inertia';
import AppLayout from '@components/Layout/AppLayout';
import { useTranslation } from '@hooks/useTranslation';
import LinkedInAdsManagerPanel from '@components/Ads/LinkedInAdsManagerPanel';

export default function LinkedInAdsManager() {
    const { t } = useTranslation();
    return (
        <AppLayout>
            <Head title={t('app.linkedinAdsManager')} />
            <LinkedInAdsManagerPanel />
        </AppLayout>
    );
}
