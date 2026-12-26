import { ArrowRight, Sparkles } from 'lucide-react';
import { MarketingButton } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';

interface Props {
    title?:    string;
    subtitle?: string;
    primary?:  { label: string; href: string };
    secondary?: { label: string; href: string };
}

/** Full-width brand-gradient call to action at the foot of public pages. */
export default function CtaBand({ title, subtitle, primary, secondary }: Props) {
    const { t } = useTranslation();
    const main = primary ?? { label: t('kha.cta.button'), href: '/register' };

    return (
        <section className="px-5 pb-24 lg:px-8">
            <div className="relative mx-auto w-full max-w-6xl overflow-hidden rounded-3xl bg-brand-gradient px-6 py-16 text-center shadow-cta sm:py-20">
                <div aria-hidden className="pointer-events-none absolute -top-24 start-1/2 size-[420px] -translate-x-1/2 rounded-full bg-white opacity-15 blur-3xl rtl:translate-x-1/2" />
                <div className="relative">
                    <h2 className="mx-auto max-w-2xl text-balance font-display text-3xl font-bold leading-tight tracking-[-1px] text-white sm:text-[40px]">
                        {title ?? t('kha.cta.title')}
                    </h2>
                    <p className="mx-auto mt-4 max-w-xl text-body-lg text-white/85">{subtitle ?? t('kha.cta.subtitle')}</p>
                    <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                        <MarketingButton
                            href={main.href}
                            size="lg"
                            variant="outline"
                            icon={<Sparkles size={18} />}
                            trailingIcon={<ArrowRight size={16} className="rtl:-scale-x-100" />}
                            className="border-transparent bg-white text-[#111113] hover:bg-white/90 hover:border-transparent"
                        >
                            {main.label}
                        </MarketingButton>
                        {secondary && (
                            <MarketingButton
                                href={secondary.href}
                                size="lg"
                                variant="outline"
                                className="border-white/40 bg-white/10 text-white hover:border-white/60 hover:bg-white/20"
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
