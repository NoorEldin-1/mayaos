'use client';

import { Link } from '@/lib/inertia';
import { ArrowRight, Clock } from 'lucide-react';
import MarketingLayout from '@components/Landing/MarketingLayout';
import { Badge, IconTile, MarketingButton } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';

type Page = 'customers' | 'status' | 'security' | 'dpa';

/** Public pages that exist in the MayaOS design but have no real content yet. */
export default function SoonPage({ page }: { page: Page }) {
    const { t } = useTranslation();
    const title = t(`site.nav.${page}`);

    return (
        <MarketingLayout title={title} description={t('site.soon.body')}>
            <section className="relative overflow-hidden">
                <div aria-hidden className="pointer-events-none absolute -top-32 start-1/2 size-[560px] -translate-x-1/2 rounded-full bg-brand-gradient-tint blur-3xl rtl:translate-x-1/2" />
                <div className="relative mx-auto flex max-w-2xl flex-col items-center px-5 pb-28 pt-20 text-center sm:pt-28">
                    <IconTile icon={Clock} accent="mixed" size="lg" />
                    <Badge tone="pulse" className="mt-6">{t('soon.badge')}</Badge>
                    <h1 className="mt-4 font-display text-4xl font-bold tracking-[-1.5px] text-carbon-900 sm:text-[52px]">{title}</h1>
                    <p className="mx-auto mt-5 max-w-lg text-body-lg leading-relaxed text-carbon-500">{t('site.soon.body')}</p>
                    <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                        <MarketingButton href="/contact" variant="dark" trailingIcon={<ArrowRight size={16} className="rtl:-scale-x-100" />}>
                            {t('kha.footer.contact')}
                        </MarketingButton>
                        <MarketingButton href="/" variant="outline">{t('site.soon.home')}</MarketingButton>
                    </div>
                    {(page === 'security' || page === 'dpa') && (
                        <p className="mt-8 text-body-sm text-carbon-500">
                            <Link href="/privacy-policy" className="underline underline-offset-4 hover:text-carbon-900">{t('site.nav.privacy')}</Link>
                            {' · '}
                            <Link href="/terms-of-service" className="underline underline-offset-4 hover:text-carbon-900">{t('site.nav.terms')}</Link>
                            {' · '}
                            <Link href="/data-deletion-instructions" className="underline underline-offset-4 hover:text-carbon-900">{t('kha.footer.dataDeletion')}</Link>
                        </p>
                    )}
                </div>
            </section>
        </MarketingLayout>
    );
}
