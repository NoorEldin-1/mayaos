import { CalendarClock, Link2, Sparkles, type LucideIcon } from 'lucide-react';
import { Section } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';
import SectionHeading from './SectionHeading';

const STEPS: LucideIcon[] = [Link2, Sparkles, CalendarClock];

export default function HowItWorks() {
    const { t } = useTranslation();
    return (
        <Section id="how" muted className="scroll-mt-20">
            <SectionHeading eyebrow={t('kha.how.eyebrow')} title={t('kha.how.title')} />

            <ol className="relative mt-14 grid grid-cols-1 gap-5 md:grid-cols-3">
                {STEPS.map((Icon, i) => (
                    <li key={i} className="relative rounded-2xl border border-carbon-200 bg-card p-6 text-start shadow-card">
                        <div className="flex items-center justify-between">
                            <span className="grid size-11 place-items-center rounded-xl bg-brand-gradient text-white shadow-sidebar-card">
                                <Icon size={20} strokeWidth={1.9} />
                            </span>
                            <span className="font-mono text-caption font-semibold text-carbon-400" dir="ltr">
                                0{i + 1}
                            </span>
                        </div>
                        <h3 className="mt-5 font-display text-h4 text-carbon-900">{t(`kha.how.${i + 1}.title`)}</h3>
                        <p className="mt-2 text-body leading-relaxed text-carbon-500">{t(`kha.how.${i + 1}.body`)}</p>
                    </li>
                ))}
            </ol>
        </Section>
    );
}
