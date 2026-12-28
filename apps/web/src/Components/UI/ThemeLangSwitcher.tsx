import { Languages, Moon, Sun } from 'lucide-react';
import { useThemeStore } from '@stores/useThemeStore';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';

interface Props {
    variant?: 'landing' | 'app';
    className?: string;
}

/**
 * Theme (light/dark) + language (EN/ع) switches, used in the app top bar,
 * the public site nav/footer and the auth screens.
 */
export default function ThemeLangSwitcher({ variant = 'landing', className }: Props) {
    const { theme, lang, toggleTheme, toggleLang } = useThemeStore();
    const { t } = useTranslation();
    const dark = theme === 'dark';

    const btn = cn(
        'flex h-9 items-center justify-center gap-1.5 rounded-md text-carbon-600 transition-colors hover:bg-carbon-100 hover:text-carbon-900',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
        variant === 'landing' && 'rounded-full',
    );

    return (
        <div className={cn('flex items-center gap-0.5', className)}>
            <button
                type="button"
                onClick={toggleTheme}
                aria-label={dark ? t('shell.toLight') : t('shell.toDark')}
                title={dark ? t('shell.toLight') : t('shell.toDark')}
                className={cn(btn, 'w-9')}
            >
                {dark ? <Sun size={16} className="text-carbon-400" /> : <Moon size={16} className="text-carbon-400" />}
            </button>
            <button
                type="button"
                onClick={toggleLang}
                aria-label={lang === 'ar' ? t('shell.toEnglish') : t('shell.toArabic')}
                title={lang === 'ar' ? 'English' : 'العربية'}
                className={cn(btn, 'px-2 text-body-sm font-medium')}
            >
                <Languages size={16} className="text-carbon-400" />
                <span className="tabular-nums">{lang === 'ar' ? 'EN' : 'ع'}</span>
            </button>
        </div>
    );
}
