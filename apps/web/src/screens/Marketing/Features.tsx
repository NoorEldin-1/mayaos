'use client';

import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import ChannelStrip    from '@components/Kha/ChannelStrip';
import FeatureShowcase from '@components/Kha/FeatureShowcase';
import UseCases        from '@components/Kha/UseCases';
import HowItWorks      from '@components/Kha/HowItWorks';
import CtaBand         from '@components/Kha/CtaBand';
import { useTranslation } from '@hooks/useTranslation';

export default function Features() {
    const { t } = useTranslation();
    return (
        <MarketingLayout title={t('kha.nav.features')} description={t('features.subtitle')}>
            <MarketingHero
                eyebrow={t('kha.features.eyebrow')}
                title={t('kha.features.title')}
                subtitle={t('features.subtitle')}
            />
            <div className="pt-8">
                <ChannelStrip />
            </div>
            <FeatureShowcase showHeading={false} />
            <HowItWorks />
            <UseCases />
            <div className="pt-20">
                <CtaBand secondary={{ label: t('nav.pricing'), href: '/pricing' }} />
            </div>
        </MarketingLayout>
    );
}
