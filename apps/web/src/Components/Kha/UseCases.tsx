import { useState } from 'react';
import { Bot, Check, Code2, Workflow, type LucideIcon } from 'lucide-react';
import { Section } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import SectionHeading from './SectionHeading';

const TABS: { key: 'agentic' | 'devs' | 'teams'; icon: LucideIcon }[] = [
    { key: 'agentic', icon: Bot },
    { key: 'devs',    icon: Code2 },
    { key: 'teams',   icon: Workflow },
];

const AI_TOOLS = ['chatgpt', 'claudeCode', 'openclaw'];

export default function UseCases() {
    const { t } = useTranslation();
    const [active, setActive] = useState<(typeof TABS)[number]['key']>('agentic');
    const Current = TABS.find(tab => tab.key === active)!.icon;

    return (
        <Section muted>
            <SectionHeading eyebrow={t('kha.use.eyebrow')} title={t('kha.use.title')} subtitle={t('personas.subtitle')} />

            <div className="mt-12 grid gap-6 lg:grid-cols-[300px_1fr]">
                <div role="tablist" aria-orientation="vertical" className="flex gap-2 overflow-x-auto lg:flex-col">
                    {TABS.map(tab => {
                        const on = tab.key === active;
                        const Icon = tab.icon;
                        return (
                            <button
                                key={tab.key}
                                type="button"
                                role="tab"
                                aria-selected={on}
                                onClick={() => setActive(tab.key)}
                                className={cn(
                                    'flex h-14 shrink-0 items-center gap-3 rounded-xl border px-4 text-start text-body font-semibold transition-all',
                                    on
                                        ? 'border-carbon-200 bg-card text-carbon-900 shadow-card'
                                        : 'border-transparent text-carbon-500 hover:bg-card/60 hover:text-carbon-900',
                                )}
                            >
                                <Icon size={18} className={on ? 'text-pulse-500' : ''} />
                                {t(`personas.${tab.key}.title`)}
                            </button>
                        );
                    })}
                </div>

                <div role="tabpanel" className="rounded-2xl border border-carbon-200 bg-card p-7 text-start shadow-card sm:p-9">
                    <span className="grid size-12 place-items-center rounded-xl bg-brand-gradient text-white shadow-sidebar-card">
                        <Current size={22} strokeWidth={1.9} />
                    </span>
                    <h3 className="mt-6 font-display text-h3 tracking-[-0.5px] text-carbon-900">{t(`personas.${active}.title`)}</h3>
                    <p className="mt-3 max-w-[620px] text-body-lg leading-relaxed text-carbon-500">{t(`personas.${active}.body`)}</p>

                    <div className="mt-8 border-t border-carbon-200 pt-7">
                        <p className="font-mono text-caption font-semibold uppercase tracking-[1.4px] text-carbon-400">{t('kha.use.ai')}</p>
                        <ul className="mt-4 grid gap-3 sm:grid-cols-3">
                            {AI_TOOLS.map(tool => (
                                <li key={tool} className="rounded-xl border border-carbon-200 bg-carbon-50 p-4">
                                    <p className="flex items-center gap-2 text-body-sm font-semibold text-carbon-900">
                                        <Check size={15} className="text-success" strokeWidth={2.4} />
                                        {t(`power.${tool}`)}
                                    </p>
                                    <p className="mt-2 text-caption leading-relaxed text-carbon-500">{t(`power.${tool}.body`)}</p>
                                </li>
                            ))}
                        </ul>
                    </div>
                </div>
            </div>
        </Section>
    );
}
