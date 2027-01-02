import { LINE } from '@components/Scene';
import { useTranslation } from '@hooks/useTranslation';

const CHANNELS = ['Facebook', 'Instagram', 'LinkedIn', 'TikTok', 'X', 'YouTube', 'Threads', 'Pinterest', 'Reddit', 'WhatsApp'];

/** The channels that can be connected. */
export default function ChannelStrip() {
    const { t } = useTranslation();
    return (
        <section id="channels" className="mx-auto w-full max-w-site px-5 pb-16 lg:px-8">
            <h2 className="text-balance font-display text-2xl font-semibold text-carbon-900">{t('kha.channels.title')}</h2>
            <ul className="mt-6 flex flex-wrap gap-2.5">{CHANNELS.map((name, i) => (
                <li key={name} dir="ltr" className="inline-flex min-h-11 items-center gap-2.5 rounded-full border border-carbon-200 bg-card px-4 text-body-sm font-medium text-carbon-700"><span aria-hidden className="size-2 rounded-full" style={{ background: LINE[i % 4] }} />{name}</li>
            ))}</ul>
        </section>
    );
}
