'use client';

import { Head } from '@/lib/inertia';
import AppLayout from '@components/Layout/AppLayout';
import StrategyPanel from '@components/Strategy/StrategyPanel';
import { useTranslation } from '@hooks/useTranslation';

export default function Strategy() {
    const { t } = useTranslation();
    return (
        <AppLayout>
            <Head title={t('app.strategy')} />
            <StrategyPanel />
        </AppLayout>
    );
}
