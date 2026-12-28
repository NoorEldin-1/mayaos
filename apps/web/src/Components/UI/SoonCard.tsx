import type { LucideIcon } from 'lucide-react';
import { Sparkles } from 'lucide-react';
import { useTranslation } from '@hooks/useTranslation';

/** Inline "Coming soon" placeholder for a tab or section with no backend yet. */
export default function SoonCard({ icon: Icon = Sparkles, title, body }: { icon?: LucideIcon; title: string; body?: string }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-carbon-300 bg-card px-6 py-16 text-center">
            <span className="mb-5 grid size-12 place-items-center rounded-2xl bg-brand-gradient text-white shadow-card">
                <Icon size={22} />
            </span>
            <div className="mb-1.5 font-mono text-xs uppercase tracking-[1.5px] text-carbon-500">{t('soon.badge')}</div>
            <h2 dir="auto" className="font-display text-2xl font-bold tracking-[-0.4px] text-carbon-900">{title}</h2>
            {body && <p dir="auto" className="mx-auto mt-2 max-w-md text-body-sm leading-relaxed text-carbon-500">{body}</p>}
        </div>
    );
}
