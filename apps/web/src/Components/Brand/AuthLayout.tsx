import { ReactNode } from 'react';
import AuthScene from './AuthScene';
import Logo from './Logo';
import Loops from './Loops';
import ThemeLangSwitcher from '@components/UI/ThemeLangSwitcher';
import { useTranslation } from '@hooks/useTranslation';
import { Link } from '@/lib/inertia';
import { BRAND } from '@/lib/brand';
import { useWords, type Words } from '@/modules/kit';

const LINKS: [string, Words][] = [['/docs', ['Guides', 'الأدلة']], ['/privacy-policy', ['Privacy', 'الخصوصية']], ['/terms-of-service', ['Terms', 'الشروط']]];

/** The pages before the app: the form, and beside it what a day inside looks like. Each step that is done lights a loop. */
export default function AuthLayout({ children, lit = 0 }: { children: ReactNode; lit?: number }) {
    const { t } = useTranslation();
    const { say } = useWords();
    return (
        <div className="site min-h-dvh bg-carbon-50 text-carbon-900 lg:grid lg:grid-cols-[minmax(0,54%)_minmax(0,46%)]">
            <main className="relative flex min-h-dvh flex-col px-5 py-6 sm:px-8 sm:py-8 lg:order-2">
                {/* The same loops, seen from far away. */}
                <span aria-hidden className="pointer-events-none absolute inset-0 hidden overflow-hidden xl:block [@media(max-height:820px)]:!hidden"><span className="absolute -bottom-80 -end-96 opacity-50"><Loops size={560} hair spin /></span></span>
                <div className="relative flex items-center justify-between gap-4">
                    <span className="lg:invisible"><Logo size="sm" /></span>
                    <ThemeLangSwitcher variant="landing" />
                </div>
                <div className="relative flex flex-1 items-start justify-center sm:items-center">
                    <div className="w-full max-w-sm py-8 animate-in fade-in-0 slide-in-from-bottom-3 duration-500 motion-reduce:animate-none sm:py-10 xl:max-w-[26rem] 2xl:max-w-md">
                        <span aria-hidden className="mb-6 block w-fit lg:hidden"><Loops size={72} thin spin lit={lit} /></span>
                        {children}
                    </div>
                </div>
                <nav aria-label={say(['About the service', 'عن الخدمة'])} className="relative flex flex-wrap justify-center gap-x-6 gap-y-2 text-caption">
                    {LINKS.map(([href, name]) => <Link key={href} href={href} className="text-carbon-500 transition-colors hover:text-carbon-900">{say(name)}</Link>)}
                </nav>
            </main>

            {/* A short screen gives its height to the scene: less air, one line for the title. */}
            <aside className="hidden overflow-hidden border-e border-carbon-200 bg-carbon-0 p-10 lg:order-1 lg:flex lg:flex-col xl:p-12 [@media(max-height:820px)]:!p-8 [@media(max-height:820px)]:[--rest:25rem]">
                <div><Logo size="md" /></div>
                <div className="flex flex-1 items-center py-8 [@media(max-height:820px)]:!py-4"><AuthScene lit={lit} /></div>
                <div>
                    <h2 className="max-w-md text-balance font-display text-3xl font-semibold leading-tight xl:text-4xl [@media(max-height:820px)]:!max-w-none [@media(max-height:820px)]:!text-2xl">{t('kha.auth.title')}</h2>
                    <p className="mt-3 max-w-md text-pretty text-body-sm text-carbon-600 [@media(max-height:820px)]:!mt-1 [@media(max-height:820px)]:!max-w-none">{t('kha.auth.subtitle')}</p>
                    <p className="mt-6 text-caption text-carbon-500 [@media(max-height:820px)]:!mt-3">© {new Date().getFullYear()} {BRAND}</p>
                </div>
            </aside>
        </div>
    );
}
