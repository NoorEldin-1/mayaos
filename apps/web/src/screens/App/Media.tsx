'use client';

import { Head } from '@/lib/inertia';
import AppLayout from '@components/Layout/AppLayout';
import MediaLibrary from '@components/Media/MediaLibrary';
import { useTranslation } from '@hooks/useTranslation';

export default function MediaPage() {
    const { t } = useTranslation();
    return (
        <AppLayout>
            <Head title={t('media.title')} />
            <MediaLibrary />
        </AppLayout>
    );
}
