'use client';

import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { DocCard, DocSection } from '@components/Landing/ui';
import { GoogleData } from '@components/Kha/GoogleData';
import { useTranslation } from '@hooks/useTranslation';
// s13 (connected social account data) is shown third.
const SECTION_IDS = [1, 2, 13, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

export default function Privacy() {
    const { t } = useTranslation();
    return (
        <MarketingLayout title={t('privacy.head.title')} description={t('privacy.head.description')}>
            <MarketingHero
                eyebrow={t('privacy.hero.eyebrow')}
                title={t('privacy.hero.title')}
                subtitle={t('privacy.hero.subtitle')}
            />

            <DocCard>
                {SECTION_IDS.map(id => (
                    <DocSection key={id} title={t(`privacy.s${id}.h`)}>
                        <p>{t(`privacy.s${id}.p`)}</p>
                    </DocSection>
                ))}
            </DocCard>
            <GoogleData />
        </MarketingLayout>
    );
}
