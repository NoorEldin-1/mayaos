import { useThemeStore } from '@stores/useThemeStore';
import { t as translate } from '@/i18n/translations';

export function useTranslation() {
    const lang = useThemeStore(s => s.lang);
    return {
        t:      (key: string): string => translate(key, lang),
        lang,
        isRtl:  lang === 'ar',
    };
}
