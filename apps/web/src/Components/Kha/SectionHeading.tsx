import { ReactNode } from 'react';
import { Eyebrow } from '@components/Marketing/primitives';
import { cn } from '@/lib/utils';

interface Props {
    eyebrow?:   string;
    title:      ReactNode;
    subtitle?:  ReactNode;
    align?:     'start' | 'center';
    className?: string;
}

/** Section title block: mono eyebrow + display heading + lead paragraph. */
export default function SectionHeading({ eyebrow, title, subtitle, align = 'center', className }: Props) {
    return (
        <div className={cn(align === 'center' ? 'mx-auto max-w-2xl text-center' : 'max-w-2xl text-start', className)}>
            {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
            <h2 className="mt-3 text-balance font-display text-3xl font-bold leading-[1.12] tracking-[-1px] text-carbon-900 sm:text-[2.5rem]">
                {title}
            </h2>
            {subtitle && <p className="mt-4 text-body-lg leading-relaxed text-carbon-500">{subtitle}</p>}
        </div>
    );
}
