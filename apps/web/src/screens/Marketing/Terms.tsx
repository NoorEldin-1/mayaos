'use client';

import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { DocCard, DocSection } from '@components/Landing/ui';
import { useTranslation } from '@hooks/useTranslation';

const SECTION_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

export default function Terms() {
    const { t } = useTranslation();
    return (
        <MarketingLayout title={t('terms.head.title')} description={t('terms.head.description')}>
            <MarketingHero
                eyebrow={t('terms.hero.eyebrow')}
                title={t('terms.hero.title')}
                subtitle={t('terms.hero.subtitle')}
            />

            <DocCard>
                {SECTION_IDS.map(id => (
                    <DocSection key={id} title={t(`terms.s${id}.h`)}>
                        <p>{t(`terms.s${id}.p`)}</p>
                    </DocSection>
                ))}
            </DocCard>
        </MarketingLayout>
    );
}
