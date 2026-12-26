import { create } from 'zustand';

export type Theme    = 'dark' | 'light';
export type Language = 'en' | 'ar';

const THEME_KEY = 'kha.theme';
const LANG_KEY  = 'kha.lang';

function readTheme(): Theme {
    if (typeof window === 'undefined') return 'light';
    const stored = localStorage.getItem(THEME_KEY) as Theme | null;
    if (stored === 'dark' || stored === 'light') return stored;
    return 'light';
}

function readLang(): Language {
    if (typeof window === 'undefined') return 'en';
    const stored = localStorage.getItem(LANG_KEY) as Language | null;
    if (stored === 'ar' || stored === 'en') return stored;
    return navigator.language?.startsWith('ar') ? 'ar' : 'en';
}

function applyTheme(theme: Theme): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.classList.toggle('dark',  theme === 'dark');
    root.classList.toggle('light', theme === 'light');
    root.dataset.theme = theme;
}

function applyLang(lang: Language): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.lang = lang;
    root.dir  = lang === 'ar' ? 'rtl' : 'ltr';
}

interface ThemeState {
    theme: Theme;
    lang:  Language;
    setTheme:    (t: Theme) => void;
    toggleTheme: () => void;
    setLang:     (l: Language) => void;
    toggleLang:  () => void;
}

const initialTheme = readTheme();
const initialLang  = readLang();
applyTheme(initialTheme);
applyLang(initialLang);

export const useThemeStore = create<ThemeState>((set, get) => ({
    theme: initialTheme,
    lang:  initialLang,

    setTheme: (theme) => {
        applyTheme(theme);
        localStorage.setItem(THEME_KEY, theme);
        set({ theme });
    },
    toggleTheme: () => {
        const next: Theme = get().theme === 'dark' ? 'light' : 'dark';
        applyTheme(next);
        localStorage.setItem(THEME_KEY, next);
        set({ theme: next });
    },

    setLang: (lang) => {
        applyLang(lang);
        localStorage.setItem(LANG_KEY, lang);
        set({ lang });
    },
    toggleLang: () => {
        const next: Language = get().lang === 'en' ? 'ar' : 'en';
        applyLang(next);
        localStorage.setItem(LANG_KEY, next);
        set({ lang: next });
    },
}));
