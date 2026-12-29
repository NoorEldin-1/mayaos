'use client';

import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { DocCard, DocSection } from '@components/Landing/ui';
import { useWords, Words } from '@/modules/kit';

/** Every line here describes something the program does. Do not add a certificate or a promise it does not keep. */
const SECTIONS: [Words, readonly Words[]][] = [
    [['Your account', 'حسابك'], [
        ['Passwords are stored only as a bcrypt hash. Nobody, including us, can read them.', 'تُحفظ كلمات المرور كبصمة bcrypt فقط، ولا يمكن لأحد قراءتها، ولا حتى نحن.'],
        ['After several wrong sign-ins, trying again is blocked for a while.', 'بعد عدة محاولات دخول خاطئة تتوقف المحاولة لفترة.'],
        ['The sign-in cookie cannot be read by scripts in the page.', 'لا يمكن للبرامج داخل الصفحة قراءة ملف تعريف الدخول.'],
    ]],
    [['Your connected pages', 'صفحاتك المتصلة'], [
        ['The keys of your social accounts are encrypted with AES-256 before they are saved.', 'تُشفَّر مفاتيح حساباتك بطريقة AES-256 قبل حفظها.'],
        ['They are never sent to your browser, and they are deleted when you disconnect the account.', 'لا تُرسل إلى متصفحك، وتُحذف عند فصل الحساب.'],
        ['We ask each network only for the permissions you approve on its own page.', 'نطلب من كل شبكة الصلاحيات التي توافق عليها في صفحتها فقط.'],
    ]],
    [['Your workspace', 'مساحة عملك'], [
        ['Every record belongs to one workspace, and every request is checked against the workspace of the person who asks.', 'كل سجل يخص مساحة عمل واحدة، وكل طلب يُراجع مع مساحة عمل صاحبه.'],
        ['Money, salaries, settings and people can be reached only by admins of the workspace.', 'الأموال والرواتب والإعدادات والأشخاص متاحة لمديري مساحة العمل فقط.'],
        ['Pages you share with customers have long random addresses that cannot be guessed.', 'الصفحات التي تشاركها مع عملائك لها عناوين عشوائية طويلة لا يمكن تخمينها.'],
    ]],
    [['Artificial intelligence', 'الذكاء الاصطناعي'], [
        ['Only the text a feature needs is sent to the AI provider, and only when that feature is used.', 'يُرسل إلى مزود الذكاء الاصطناعي النص الذي تحتاجه الميزة فقط، وعند استخدامها فقط.'],
        ['The assistant asks for your confirmation before it changes anything in your workspace.', 'يطلب المساعد تأكيدك قبل تغيير أي شيء في مساحة عملك.'],
        ['The inbox agent is off until an admin switches it on, and passes a conversation to a person when it is not sure.', 'وكيل صندوق الوارد متوقف حتى يشغله مدير، ويحوّل المحادثة إلى موظف عندما لا يكون متأكدًا.'],
    ]],
    [['How we work', 'طريقة عملنا'], [
        ['Data travels between you and MayaOS over HTTPS.', 'تنتقل البيانات بينك وبين MayaOS عبر HTTPS.'],
        ['Every change to the program passes automatic tests before it is released.', 'يمر كل تعديل على البرنامج باختبارات آلية قبل إطلاقه.'],
        ['What platform administrators do in the administration is written to a log.', 'يُسجَّل ما يفعله مديرو المنصة في لوحة الإدارة.'],
    ]],
];

export default function Security() {
    const { tr, say, t } = useWords();
    const title = t('site.nav.security');
    const link = 'font-medium text-carbon-900 underline underline-offset-4';
    return (
        <MarketingLayout title={title} description={tr('How MayaOS protects your account and your data.', 'كيف تحمي MayaOS حسابك وبياناتك.')}>
            <MarketingHero eyebrow={title} title={tr('How we protect your data', 'كيف نحمي بياناتك')} subtitle={tr('What the program does today, in plain words.', 'ما يفعله البرنامج اليوم، بكلمات واضحة.')} />
            <DocCard>
                {SECTIONS.map(([name, lines]) => <DocSection key={name[0]} title={say(name)}><ul className="list-disc space-y-2 ps-5">{lines.map((l) => <li key={l[0]}>{say(l)}</li>)}</ul></DocSection>)}
                <DocSection title={tr('Found a weakness?', 'وجدت ثغرة؟')}>
                    <p>{tr('Write to us before you tell anyone else, with the steps to see it, and do not open data of other people. We will answer you and tell you when it is fixed.', 'راسلنا قبل إخبار أي شخص آخر، واذكر خطوات ظهورها، ولا تفتح بيانات الآخرين. سنرد عليك ونخبرك عند إصلاحها.')} <a href="/contact" className={link}>{t('kha.footer.contact')}</a></p>
                    <p className="mt-4 flex flex-wrap gap-x-5 gap-y-2"><a href="/privacy-policy" className={link}>{t('site.nav.privacy')}</a><a href="/dpa" className={link}>{t('site.nav.dpa')}</a><a href="/status" className={link}>{t('site.nav.status')}</a></p>
                </DocSection>
            </DocCard>
        </MarketingLayout>
    );
}
