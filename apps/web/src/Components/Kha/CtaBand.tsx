import { ArrowRight } from 'lucide-react';
import Loops from '@components/Brand/Loops';
import { MarketingButton } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';

interface Props {
    title?:    string;
    subtitle?: string;
    primary?:  { label: string; href: string };
    secondary?: { label: string; href: string };
}

/** The one call at the foot of a public page. */
export default function CtaBand({ title, subtitle, primary, secondary }: Props) {
    const { t } = useTranslation();
    const main = primary ?? { label: t('kha.cta.button'), href: '/register' };

    return (
        <section className="px-5 pb-24 lg:px-8">
            <div className="relative mx-auto w-full max-w-site overflow-hidden rounded-3xl border border-carbon-200 bg-ink px-6 py-14 text-start sm:px-12 sm:py-20">
                <span aria-hidden className="pointer-events-none absolute -end-20 top-1/2 -translate-y-1/2 opacity-70 max-sm:opacity-25"><Loops size={400} thin spin /></span>
                <div className="relative">
                    <h2 className="max-w-xl text-balance font-display text-3xl font-semibold leading-tight text-cream sm:text-[2.5rem]">
                        {title ?? t('kha.cta.title')}
                    </h2>
                    <p className="mt-4 max-w-lg text-body-lg text-cream/80">{subtitle ?? t('kha.cta.subtitle')}</p>
                    <div className="mt-8 flex flex-wrap items-center gap-3">
                        <MarketingButton
                            href={main.href}
                            size="lg"
                            variant="outline"
                            trailingIcon={<ArrowRight size={16} className="rtl:-scale-x-100" />}
                            className="border-transparent !bg-cream !text-ink hover:!bg-white"
                        >
                            {main.label}
                        </MarketingButton>
                        {secondary && (
                            <MarketingButton
                                href={secondary.href}
                                size="lg"
                                variant="outline"
                                className="!border-cream/40 !bg-transparent !text-cream hover:!border-cream/70"
                            >
                                {secondary.label}
                            </MarketingButton>
                        )}
                    </div>
                </div>
            </div>
        </section>
    );
}
