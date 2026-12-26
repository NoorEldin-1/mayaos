import { ReactNode } from 'react';
import { Check, Megaphone, MessageSquare, Send, Sparkles, type LucideIcon } from 'lucide-react';
import Logo from './Logo';
import ThemeLangSwitcher from '@components/UI/ThemeLangSwitcher';
import { useTranslation } from '@hooks/useTranslation';
import { BRAND } from '@/lib/brand';

interface AuthLayoutProps {
    children: ReactNode;
}

// Activity chips that float in the brand panel (illustrative, not live data).
const CARDS: { icon: LucideIcon; k: string; place: string; rot: string }[] = [
    { icon: Send,          k: 'published', place: 'me-auto',       rot: '-rotate-2' },
    { icon: Sparkles,      k: 'drafted',   place: 'ms-10 me-auto', rot: 'rotate-1' },
    { icon: Megaphone,     k: 'optimized', place: 'ms-auto',       rot: 'rotate-2' },
    { icon: MessageSquare, k: 'replied',   place: 'ms-auto me-8',  rot: '-rotate-1' },
];

/**
 * MayaOS auth layout: brand-gradient panel on one side (logo, floating
 * activity cards over a trend line, product copy), the form on the other.
 */
export default function AuthLayout({ children }: AuthLayoutProps) {
    const { t } = useTranslation();

    return (
        <div className="min-h-screen bg-card text-carbon-900 lg:grid lg:grid-cols-[46%_54%]">
            {/* ───── Brand panel ───── */}
            <aside className="relative hidden overflow-hidden bg-brand-gradient p-10 lg:flex lg:flex-col xl:p-12">
                <div aria-hidden className="pointer-events-none absolute -top-24 -start-24 size-[420px] rounded-full bg-white/15 blur-3xl" />
                <div aria-hidden className="pointer-events-none absolute -bottom-32 -end-16 size-[380px] rounded-full bg-white/10 blur-3xl" />

                {/* trend line behind the cards */}
                <svg
                    aria-hidden
                    viewBox="0 0 400 120"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-x-0 top-1/2 h-56 w-full -translate-y-1/2"
                >
                    <defs>
                        <linearGradient id="authTrendFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#fff" stopOpacity="0.16" />
                            <stop offset="100%" stopColor="#fff" stopOpacity="0" />
                        </linearGradient>
                    </defs>
                    <path
                        d="M0,95 L40,70 L80,85 L120,55 L160,68 L200,40 L240,52 L280,28 L320,38 L360,16 L400,24 L400,120 L0,120 Z"
                        fill="url(#authTrendFill)"
                    />
                    <polyline
                        points="0,95 40,70 80,85 120,55 160,68 200,40 240,52 280,28 320,38 360,16 400,24"
                        fill="none"
                        stroke="#fff"
                        strokeOpacity="0.5"
                        strokeWidth="2"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                    />
                </svg>

                <div className="relative z-10">
                    <Logo size="md" tone="white" />
                </div>

                {/* floating activity cards */}
                <div className="relative z-10 flex flex-1 items-center py-10">
                    <div className="relative w-full max-w-md space-y-4">
                        <div className="mx-auto flex w-fit items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1.5 backdrop-blur-md">
                            <span className="relative flex size-2">
                                <span className="absolute inline-flex size-full animate-ping rounded-full bg-white opacity-60" />
                                <span className="relative inline-flex size-2 rounded-full bg-white" />
                            </span>
                            <span className="text-body-sm font-medium text-white/80">{t('authPanel.live')}</span>
                        </div>

                        {CARDS.map(({ icon: Icon, k, place, rot }, i) => (
                            <div key={k} className={`w-fit ${place}`}>
                                <div className="animate-float" style={{ animationDelay: `${i * 0.9}s` }}>
                                    <div className={`flex items-center gap-3.5 rounded-2xl border border-white/20 bg-white/10 px-4 py-3.5 shadow-lg backdrop-blur-md ${rot}`}>
                                        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/15 text-white">
                                            <Icon size={20} strokeWidth={2} />
                                        </span>
                                        <div className="min-w-0">
                                            <p className="text-body font-semibold leading-tight text-white">{t(`authPanel.card.${k}`)}</p>
                                            <p className="mt-0.5 text-caption text-white/60">{t(`authPanel.card.${k}.meta`)}</p>
                                        </div>
                                        <span className="ms-2 grid size-6 shrink-0 place-items-center rounded-full bg-white/20 text-white">
                                            <Check size={14} strokeWidth={3} />
                                        </span>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* product copy */}
                <div className="relative z-10">
                    <p className="font-mono text-caption font-semibold uppercase tracking-[1.6px] text-white/70">
                        {t('authPanel.eyebrow')}
                    </p>
                    <h2 className="mt-3 max-w-md font-display text-3xl font-bold leading-tight tracking-[-1px] text-white xl:text-4xl">
                        {t('kha.auth.title')}
                    </h2>
                    <p className="mt-4 max-w-md text-body-sm text-white/75">{t('kha.auth.subtitle')}</p>
                    <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2">
                        {[1, 2, 3].map(i => (
                            <li key={i} className="flex items-center gap-2 text-body-sm font-medium text-white/90">
                                <span className="grid size-5 place-items-center rounded-full bg-white/20">
                                    <Check size={12} strokeWidth={3} />
                                </span>
                                {t(`kha.auth.point.${i}`)}
                            </li>
                        ))}
                    </ul>
                    <p className="mt-6 text-caption text-white/60">© {new Date().getFullYear()} {BRAND}</p>
                </div>
            </aside>

            {/* ───── Form panel ───── */}
            <main className="flex min-h-screen flex-col px-5 py-8 sm:px-8">
                <div className="flex items-center justify-between gap-4">
                    <span className="lg:invisible"><Logo size="sm" /></span>
                    <ThemeLangSwitcher variant="landing" />
                </div>
                <div className="flex flex-1 items-center justify-center">
                    <div className="w-full max-w-sm py-10">{children}</div>
                </div>
            </main>
        </div>
    );
}
