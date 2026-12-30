'use client';

import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { type Row, useWords, type Words } from './kit';

const AGAIN: Words = ['The sign-in is over. Connect it again.', 'انتهى تسجيل الدخول. أعد الربط.'];

/** Every reason the server gives, in words for people. */
const WHY: Record<string, Words> = {
    token_expired: AGAIN,
    token_invalid: AGAIN,
    session_invalid: AGAIN,
    access_refused: ['The permission to use this account was taken back. Connect it again.', 'سُحب الإذن باستخدام هذا الحساب. أعد الربط.'],
    password_changed: ['The password of the account was changed. Connect it again.', 'تغيرت كلمة مرور الحساب. أعد الربط.'],
    app_removed: ['The app was removed from the account. Connect it again.', 'أُزيل التطبيق من الحساب. أعد الربط.'],
    user_checkpointed: ['Meta wants the owner of the account to confirm who they are. Open Facebook first, then connect again.', 'تطلب ميتا من صاحب الحساب تأكيد هويته. افتح فيسبوك أولًا، ثم أعد الربط.'],
    page_access_lost: ['Whoever connected this no longer manages the Page. Connect it again.', 'من ربط هذه الصفحة لم يعد يديرها. أعد الربط.'],
    key_rejected: ['The key is no longer accepted. Paste a new one.', 'لم يعد المفتاح مقبولًا. الصق مفتاحًا جديدًا.'],
    missing_permission: ['A permission is missing. Connect it again and allow everything it asks for.', 'ينقص أحد الأذونات. أعد الربط ووافق على كل ما يُطلب.'],
    rate_limited: ['Too many requests for the moment. This passes by itself.', 'الطلبات كثيرة الآن. سينتهي هذا تلقائيًا.'],
    provider_unavailable: ['The other side does not answer right now. This passes by itself.', 'الطرف الآخر لا يستجيب الآن. سينتهي هذا تلقائيًا.'],
    invalid_client: ['The keys of the app are not accepted. The administrator of the platform has to check them.', 'مفاتيح التطبيق مرفوضة. على مدير المنصة مراجعتها.'],
    app_configuration: ['The app is not set up correctly. The administrator of the platform has to check it.', 'إعداد التطبيق غير صحيح. على مدير المنصة مراجعته.'],
    webhook_missing: ['New messages of customers do not arrive here yet.', 'لا تصل رسائل العملاء الجديدة إلى هنا بعد.'],
    test_number: ['This is a test number, so it only reaches the numbers on its list.', 'هذا رقم تجريبي، لذلك لا يصل إلا إلى الأرقام المسجلة لديه.'],
    not_connected: ['This connection is switched off.', 'هذا الربط متوقف.'],
};
const OTHER: Words = ['Something is wrong with this connection. Connect it again.', 'توجد مشكلة في هذا الربط. أعد الربط.'];
export const whyOf = (code: unknown): Words => (typeof code === 'string' && Object.hasOwn(WHY, code) ? WHY[code] : OTHER);

/** What was found out about one connection a moment ago. Nothing is said when nobody could be asked. */
export function HealthLine({ health }: { health?: Row | null }) {
    const { say, tr } = useWords();
    if (!health) return null;
    const checks = health.checks as Row[];
    const bad = checks.filter((c) => c.state !== 'ok');
    if (!bad.length) {
        if (checks[0]?.code === 'unchecked') return null;
        return <p className="flex items-center gap-1.5 text-xs text-success"><CheckCircle2 size={14} className="shrink-0" aria-hidden />{checks.some((c) => c.what === 'inbound') ? tr('Working, and messages arrive', 'يعمل، والرسائل تصل') : tr('Working', 'يعمل')}</p>;
    }
    return (
        <ul className="space-y-1">
            {bad.map((c) => <li key={`${c.what}-${c.code}`} className={`flex items-start gap-1.5 text-pretty text-xs ${c.state === 'error' ? 'text-error' : 'text-warning'}`}><AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />{say(whyOf(c.code))}</li>)}
        </ul>
    );
}
