import { useState } from 'react';
import { Mail, Plus } from 'lucide-react';
import { Section } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';
import { SUPPORT_EMAIL } from '@/lib/brand';
import { cn } from '@/lib/utils';
import SectionHeading from './SectionHeading';

const FAQ_KEYS = Array.from({ length: 10 }, (_, i) => i + 1);

export default function FaqSplit() {
    const { t } = useTranslation();
    const [open, setOpen] = useState<number | null>(1);

    return (
        <Section id="faq" className="scroll-mt-20">
            <div className="grid gap-12 lg:grid-cols-[360px_1fr]">
                <div className="self-start lg:sticky lg:top-24">
                    <SectionHeading align="start" eyebrow={t('kha.faq.eyebrow')} title={t('kha.faq.title')} subtitle={t('faq.subtitle.long')} />
                    <div className="mt-8 rounded-2xl border border-carbon-200 bg-carbon-50 p-5 text-start">
                        <p className="text-body-sm leading-relaxed text-carbon-500">{t('kha.faq.contact')}</p>
                        <a
                            href={`mailto:${SUPPORT_EMAIL}`}
                            className="mt-4 inline-flex h-9 items-center gap-2 rounded-full bg-carbon-900 px-4 text-body-sm font-semibold text-carbon-0 transition-colors hover:bg-carbon-800"
                        >
                            <Mail size={15} />
                            {t('kha.faq.email')}
                        </a>
                    </div>
                </div>

                <div className="divide-y divide-carbon-200 rounded-2xl border border-carbon-200 bg-card shadow-card">
                    {FAQ_KEYS.map(n => {
                        const isOpen = open === n;
                        return (
                            <div key={n}>
                                <button
                                    type="button"
                                    onClick={() => setOpen(isOpen ? null : n)}
                                    aria-expanded={isOpen}
                                    aria-controls={`faq-a-${n}`}
                                    className="flex w-full items-center justify-between gap-6 px-5 py-5 text-start sm:px-6"
                                >
                                    <span className="text-body font-semibold text-carbon-900">{t(`faq.q${n}`)}</span>
                                    <span
                                        className={cn(
                                            'grid size-7 shrink-0 place-items-center rounded-full border transition-all',
                                            isOpen ? 'rotate-45 border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 text-carbon-500',
                                        )}
                                    >
                                        <Plus size={14} />
                                    </span>
                                </button>
                                <div
                                    id={`faq-a-${n}`}
                                    className={cn('grid transition-all duration-200', isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}
                                >
                                    <div className="overflow-hidden">
                                        <p className="px-5 pb-5 pe-14 text-start text-body leading-relaxed text-carbon-500 sm:px-6 sm:pe-16">{t(`faq.a${n}`)}</p>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </Section>
    );
}
