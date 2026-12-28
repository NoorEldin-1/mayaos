import dayjs, { ConfigType } from 'dayjs';
import 'dayjs/locale/ar'; // registers the locale without making it the global default
import type { Language } from '@stores/useThemeStore';

/**
 * Format a date in the UI language.
 *
 * The locale is applied per call, never globally: dayjs's Arabic locale starts
 * the week on Saturday, so a global switch would silently reshape week views
 * built with startOf('week'). Arabic formats use 24-hour time because that
 * locale's AM/PM marker labels 12:00 noon as morning.
 */
export function formatDate(date: ConfigType, lang: Language, en: string, ar?: string): string {
    const d = dayjs(date);
    return lang === 'ar' ? d.locale('ar').format(ar ?? en) : d.format(en);
}
