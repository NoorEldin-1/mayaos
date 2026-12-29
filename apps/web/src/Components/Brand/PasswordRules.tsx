import { Check, Circle } from 'lucide-react';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';

/** The same rules the API checks (auth/password.ts). */
const RULES: [test: (v: string) => boolean, en: string, ar: string][] = [
    [(v) => v.length >= 12, '12 characters or more', '12 حرفًا أو أكثر'],
    [(v) => /\p{Ll}/u.test(v) && /\p{Lu}/u.test(v), 'Capital and small letters (Aa)', 'حروف إنجليزية كبيرة وصغيرة (Aa)'],
    [(v) => /\p{N}/u.test(v), 'A number', 'رقم'],
    [(v) => /[\p{Z}\p{S}\p{P}]/u.test(v), 'A symbol, such as ! or -', 'رمز مثل ! أو -'],
];

/** What a new password still needs, while it is written. */
export default function PasswordRules({ value }: { value: string }) {
    const { lang } = useTranslation();
    return (
        <ul className="grid grid-cols-1 gap-1.5 text-caption sm:grid-cols-2" aria-label={lang === 'ar' ? 'شروط كلمة المرور' : 'Password rules'}>
            {RULES.map(([test, en, ar]) => {
                const done = test(value);
                return (
                    <li key={en} data-done={done} className={cn('flex items-center gap-2', done ? 'text-success' : 'text-carbon-500')}>
                        {done ? <Check size={13} strokeWidth={3} aria-hidden /> : <Circle size={9} className="mx-0.5" aria-hidden />}
                        {lang === 'ar' ? ar : en}
                    </li>
                );
            })}
        </ul>
    );
}
