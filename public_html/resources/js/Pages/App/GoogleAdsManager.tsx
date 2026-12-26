import { Head } from '@inertiajs/react';
import AppLayout from '@components/Layout/AppLayout';
import { useTranslation } from '@hooks/useTranslation';
import GoogleAdsManagerPanel from '@components/Ads/GoogleAdsManagerPanel';

export default function GoogleAdsManager() {
    const { t } = useTranslation();
    return (
        <AppLayout>
            <Head title={t('app.googleAdsManager')} />
            <GoogleAdsManagerPanel />
        </AppLayout>
    );
}
