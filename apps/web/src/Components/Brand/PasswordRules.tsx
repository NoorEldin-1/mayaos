import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';

/** The same rules the API checks (auth/password.ts). */
const RULES: [test: (v: string) => boolean, en: string, ar: string][] = [
    [(v) => v.length >= 12, '12 characters', '12 حرفًا'],
    [(v) => /\p{Ll}/u.test(v) && /\p{Lu}/u.test(v), 'capital and small letters (Aa)', 'حروف إنجليزية كبيرة وصغيرة (Aa)'],
    [(v) => /\p{N}/u.test(v), 'a number', 'رقم'],
    [(v) => /[\p{Z}\p{S}\p{P}]/u.test(v), 'a symbol such as ! or -', 'رمز مثل ! أو -'],
];
const LIT = ['bg-blaze-500', 'bg-blaze-400', 'bg-blaze-400', 'bg-carbon-900'];

/** All the rules are met. */
export const strong = (value: string) => RULES.every(([test]) => test(value));

/** What a new password still needs, in one line that changes while it is written. */
export default function PasswordRules({ value }: { value: string }) {
    const { lang } = useTranslation();
    const ar = lang === 'ar';
    const met = RULES.map(([test]) => test(value));
    const done = met.filter(Boolean).length;
    const rest = RULES.filter((_, i) => !met[i]).map(([, en, arabic]) => (ar ? arabic : en));
    return (
        <div className="space-y-1.5 text-caption">
            <ul className="grid grid-cols-4 gap-1.5" aria-label={ar ? 'شروط كلمة المرور' : 'Password rules'}>{RULES.map(([, en, arabic], i) => (
                <li key={en} data-done={met[i]} className={cn('h-1.5 rounded-full transition-colors', i < done ? LIT[done - 1] : 'bg-carbon-200')}><span className="sr-only">{ar ? arabic : en}: {met[i] ? (ar ? 'تم' : 'done') : (ar ? 'ناقص' : 'missing')}</span></li>
            ))}</ul>
            <p aria-hidden className={rest.length ? 'text-carbon-500' : 'font-semibold text-success'}>{rest.length ? `${ar ? 'ما زالت تحتاج' : 'Still needs'}: ${rest.join(ar ? '، ' : ', ')}` : ar ? 'كلمة مرور قوية' : 'A strong password'}</p>
        </div>
    );
}
