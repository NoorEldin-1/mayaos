'use client';

import { CalendarClock, Link2, Sparkles, type LucideIcon } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container, SiteCard } from '@components/Landing/ui';
import SectionHeading from '@components/Kha/SectionHeading';
import CtaBand from '@components/Kha/CtaBand';
import { IconTile, StatBand } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';
import { BRAND } from '@/lib/brand';

const STEPS: LucideIcon[] = [Link2, Sparkles, CalendarClock];

export default function About() {
    const { t } = useTranslation();
    const stats = [1, 2, 3, 4].map(i => ({ value: t(`kha.stats.${i}.value`), label: t(`kha.stats.${i}.label`) }));

    return (
        <MarketingLayout title={`${t('site.nav.about')} · ${BRAND}`} description={t('kha.footer.tagline')}>
            <MarketingHero eyebrow={t('site.nav.about')} title={t('site.about.title')} accent={BRAND} subtitle={t('kha.footer.tagline')} />

            <Container className="max-w-5xl py-16">
                <div className="grid items-start gap-10 lg:grid-cols-[1fr_1.2fr]">
                    <SectionHeading align="start" eyebrow={t('site.about.what')} title={`${t('kha.hero.title.1')} ${t('kha.hero.title.2')}`} subtitle={t('kha.hero.subtitle')} />
                    <div className="flex flex-col gap-4">
                        {STEPS.map((Icon, i) => (
                            <SiteCard key={i} className="flex gap-4 p-5 text-start">
                                <IconTile icon={Icon} accent={i === 1 ? 'mixed' : 'pulse'} size="sm" />
                                <div>
                                    <h3 className="font-semibold text-carbon-900">{t(`kha.how.${i + 1}.title`)}</h3>
                                    <p className="mt-1 text-body-sm leading-relaxed text-carbon-500">{t(`kha.how.${i + 1}.body`)}</p>
                                </div>
                            </SiteCard>
                        ))}
                    </div>
                </div>
            </Container>

            <StatBand stats={stats} />

            <Container size="sm" className="py-20 text-center">
                <SectionHeading eyebrow={t('site.about.who')} title={t('site.about.whoBody')} />
            </Container>

            <CtaBand secondary={{ label: t('site.about.careers'), href: '/hiring' }} />
        </MarketingLayout>
    );
}
