import { useTranslation } from '@hooks/useTranslation';

const CHANNELS = [
    { name: 'Facebook',  color: '#1877F2' },
    { name: 'Instagram', color: '#E1306C' },
    { name: 'LinkedIn',  color: '#0A66C2' },
    { name: 'TikTok',    color: '#25F4EE' },
    { name: 'X',         color: '#64748b' },
    { name: 'YouTube',   color: '#FF0000' },
    { name: 'Threads',   color: '#94a3b8' },
    { name: 'Pinterest', color: '#E60023' },
    { name: 'Reddit',    color: '#FF4500' },
    { name: 'WhatsApp',  color: '#25D366' },
];

/**
 * Looping channel marquee. The track holds the list twice and the keyframe
 * moves it by exactly half, so the loop has no seam. The gap lives inside
 * each group (plus a matching trailing `pe-3`) for the same reason.
 */
export default function ChannelStrip() {
    const { t } = useTranslation();
    const group = (dup: boolean) => (
        <ul key={dup ? 'dup' : 'src'} aria-hidden={dup || undefined} className="flex shrink-0 items-center gap-3 pe-3">
            {CHANNELS.map(ch => (
                <li
                    key={ch.name}
                    dir="ltr"
                    className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-carbon-200 bg-card px-4 py-1.5 text-body-sm font-medium text-carbon-600 shadow-sidebar-card"
                >
                    <span className="size-2 rounded-full" style={{ background: ch.color }} />
                    {ch.name}
                </li>
            ))}
        </ul>
    );

    return (
        <section id="channels" className="mx-auto w-full max-w-6xl px-5 pb-10 lg:px-8">
            <p className="text-center font-mono text-caption font-semibold uppercase tracking-[1.6px] text-carbon-400">
                {t('kha.channels.title')}
            </p>
            <div className="relative mt-5 overflow-hidden py-2 [mask-image:linear-gradient(90deg,transparent,#000_12%,#000_88%,transparent)]">
                <div className="flex w-max animate-marquee hover:[animation-play-state:paused] rtl:animate-marquee-rtl motion-reduce:animate-none motion-reduce:rtl:animate-none">
                    {group(false)}
                    {group(true)}
                </div>
            </div>
        </section>
    );
}
