import { ReactNode } from 'react';
import { Bot, FileText, MessagesSquare, type LucideIcon } from 'lucide-react';
import Logo from './Logo';
import Loops from './Loops';
import { LINE } from '@components/Scene';
import ThemeLangSwitcher from '@components/UI/ThemeLangSwitcher';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import { BRAND } from '@/lib/brand';
import { useWords, type Words } from '@/modules/kit';

const BRANCHES: [LucideIcon, Words, Words][] = [
    [MessagesSquare, ['Customer conversations', 'محادثات العملاء'], ['Every channel in one inbox', 'كل القنوات في صندوق واحد']],
    [Bot, ['AI managers', 'مديرو الذكاء الاصطناعي'], ['They draft, you decide', 'يكتبون المسودات وأنت تقرر']],
    [FileText, ['The tools of your company', 'أدوات شركتك'], ['Sales, finance, support and more', 'المبيعات والمالية والدعم وغيرها']],
];
const ROWS = [60, 180, 300];

/** The pages before the app: the core and its three branches on one side, the form on the other. Each step that is done lights a loop and its branch. */
export default function AuthLayout({ children, lit = 0 }: { children: ReactNode; lit?: number }) {
    const { t } = useTranslation();
    const { say } = useWords();
    return (
        <div className="min-h-dvh bg-carbon-50 text-carbon-900 lg:grid lg:grid-cols-[46%_54%]">
            <aside className="hidden border-e border-carbon-200 bg-carbon-0 p-10 lg:flex lg:flex-col xl:p-12">
                <div><Logo size="md" /></div>
                <div className="flex flex-1 items-center py-10">
                    <div className="relative h-[360px] w-full max-w-[33.75rem]">
                        <svg aria-hidden viewBox="0 0 100 360" preserveAspectRatio="none" className="absolute inset-y-0 start-[168px] h-full w-16 rtl:-scale-x-100 xl:w-24">
                            {ROWS.map((y, i) => <path key={y} d={`M0 180C50 180 50 ${y} 100 ${y}`} fill="none" stroke={LINE[i]} strokeWidth={2} vectorEffect="non-scaling-stroke" className="transition-opacity duration-500" opacity={i < lit ? 1 : 0.3} />)}
                        </svg>
                        <span className="absolute start-0 top-1/2 -translate-y-1/2"><Loops size={172} thin spin lit={lit} /></span>
                        {BRANCHES.map(([Icon, name, note], i) => (
                            <div key={name[0]} className={cn('absolute end-0 start-[232px] flex -translate-y-1/2 items-center gap-3 rounded-2xl border bg-card px-4 py-3 transition-colors duration-500 xl:start-[264px]', i < lit ? 'border-blaze-400' : 'border-carbon-200')} style={{ top: ROWS[i] }}>
                                <Icon size={18} aria-hidden className={cn('shrink-0 transition-colors duration-500', i < lit ? 'text-warning' : 'text-carbon-500')} />
                                <span className="min-w-0"><span className="block text-body-sm font-semibold leading-snug">{say(name)}</span><span className="block text-caption text-carbon-500">{say(note)}</span></span>
                            </div>
                        ))}
                    </div>
                </div>
                <div>
                    <h2 className="max-w-md text-balance font-display text-3xl font-semibold leading-tight xl:text-4xl">{t('kha.auth.title')}</h2>
                    <p className="mt-3 max-w-md text-pretty text-body-sm text-carbon-600">{t('kha.auth.subtitle')}</p>
                    <p className="mt-6 text-caption text-carbon-500">© {new Date().getFullYear()} {BRAND}</p>
                </div>
            </aside>

            <main className="flex min-h-dvh flex-col px-5 py-6 sm:px-8 sm:py-8">
                <div className="flex items-center justify-between gap-4">
                    <span className="lg:invisible"><Logo size="sm" /></span>
                    <ThemeLangSwitcher variant="landing" />
                </div>
                <div className="flex flex-1 items-start justify-center sm:items-center">
                    <div className="w-full max-w-sm py-8 sm:py-10">{children}</div>
                </div>
            </main>
        </div>
    );
}
