'use client';

import { Printer } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { DocCard, DocSection } from '@components/Landing/ui';
import Button from '@components/UI/Button';
import { useWords, Words } from '@/modules/kit';

/** Kept in step with the privacy policy. A lawyer has to read it before anybody signs it. */
const SECTIONS: [Words, readonly Words[]][] = [
    [['Who is who', 'الأطراف'], [['You, the customer, decide why and how the personal data in your workspace is used: you are the controller. MayaOS handles that data only to run the service for you: we are the processor. This text adds to the terms of service.', 'أنت، العميل، تحدد سبب وطريقة استخدام البيانات الشخصية في مساحة عملك، فأنت المتحكم في البيانات. وتعالج MayaOS هذه البيانات لتقديم الخدمة لك فقط، فنحن معالج البيانات. وهذا النص مكمل لشروط الخدمة.']]],
    [['What data, about whom', 'أي بيانات وعن من'], [['Data about your customers, the people who write to you, your team and job applicants: names, contact details, messages, orders, invoices, bookings, working hours and whatever else you enter or connect.', 'بيانات عن عملائك ومن يراسلك وفريقك والمتقدمين للوظائف: الأسماء وبيانات الاتصال والرسائل والطلبات والفواتير والحجوزات وساعات العمل، وكل ما تدخله أو تربطه.'], ['Please do not store health data, identity numbers or card numbers unless the law allows you to and you truly need them.', 'نرجو عدم حفظ البيانات الصحية أو أرقام الهوية أو البطاقات إلا إذا سمح القانون بذلك وكنت تحتاج إليها فعلًا.']]],
    [['What we do with it', 'ما نفعله بها'], [['We store, show, send and publish it as you ask in the app, for as long as you use the service. We do not sell it and do not use it for advertising of our own.', 'نحفظها ونعرضها ونرسلها وننشرها كما تطلب في التطبيق طوال استخدامك للخدمة. لا نبيعها ولا نستخدمها في إعلاناتنا.'], ['If we believe an instruction of yours breaks the law, we will tell you.', 'إذا رأينا أن أحد طلباتك يخالف القانون فسنخبرك.']]],
    [['People who can see it', 'من يمكنه الاطلاع عليها'], [['Only the people who need it to run or support the service, and they must keep it secret.', 'فقط من يحتاج إليها لتشغيل الخدمة أو دعمها، وهم ملزمون بالحفاظ على سريتها.']]],
    [['Companies that help us', 'شركات تساعدنا'], [['Hosting: the provider of our servers. Payments: Stripe and Paymob. Email: our sending provider. Artificial intelligence: OpenAI, only for the features you use. Networks you connect (Meta, X, TikTok, LinkedIn, Google and others) get what you publish or send through them.', 'الاستضافة: مزود خوادمنا. المدفوعات: Stripe وPaymob. البريد: مزود الإرسال. الذكاء الاصطناعي: OpenAI وللميزات التي تستخدمها فقط. والشبكات التي تربطها (Meta وX وTikTok وLinkedIn وGoogle وغيرها) تستلم ما تنشره أو ترسله من خلالها.'], ['We will tell you before we add or replace a company, and you may object.', 'سنخبرك قبل إضافة شركة أو استبدالها، ولك حق الاعتراض.']]],
    [['Protection', 'الحماية'], [['The measures are listed on the Security page. They may change, but the level of protection will not go down.', 'الإجراءات مذكورة في صفحة الأمان. قد تتغير، لكن مستوى الحماية لن يقل.']]],
    [['If something goes wrong', 'إذا حدثت مشكلة'], [['If personal data in your workspace is lost or reaches someone it should not, we will tell you without undue delay, with what we know and what we are doing about it.', 'إذا فُقدت بيانات شخصية في مساحة عملك أو وصلت إلى من لا يحق له، فسنخبرك دون تأخير غير مبرر بما نعرفه وما نفعله حياله.']]],
    [['Requests from people', 'طلبات أصحاب البيانات'], [['If someone asks to see, correct or delete their data, you can do most of it in the app. We will help with the rest, and pass on to you any request that reaches us.', 'إذا طلب شخص الاطلاع على بياناته أو تصحيحها أو حذفها، فيمكنك تنفيذ أغلب ذلك من التطبيق. وسنساعدك في الباقي ونحوّل إليك أي طلب يصلنا.']]],
    [['Data in other countries', 'البيانات في دول أخرى'], [['The companies above may work in other countries. Where the law asks for it, we rely on safeguards such as the standard contractual clauses.', 'قد تعمل الشركات المذكورة في دول أخرى. وحيث يطلب القانون ذلك نعتمد على ضمانات مثل البنود التعاقدية القياسية.']]],
    [['When you leave', 'عند المغادرة'], [['You can export your lists before you leave. After the account is deleted we remove the remaining data within 30 days, except what the law tells us to keep, such as invoices.', 'يمكنك تصدير قوائمك قبل المغادرة. وبعد حذف الحساب نزيل البيانات المتبقية خلال 30 يومًا، إلا ما يلزمنا القانون بحفظه مثل الفواتير.']]],
    [['Checking on us', 'التحقق من التزامنا'], [['Ask us once a year, or after an incident, and we will answer your questions about how we follow this text.', 'يمكنك سؤالنا مرة كل عام أو بعد أي حادث، وسنجيب عن أسئلتك حول التزامنا بهذا النص.']]],
];

export default function Dpa() {
    const { tr, say, t } = useWords();
    const title = t('site.nav.dpa');
    return (
        <MarketingLayout title={title} description={tr('How MayaOS handles personal data for its customers.', 'كيف تعالج MayaOS البيانات الشخصية نيابة عن عملائها.')}>
            <MarketingHero eyebrow={t('kha.footer.legal')} title={title} subtitle={tr('What we promise when we handle personal data for you.', 'ما نلتزم به عند معالجة البيانات الشخصية نيابة عنك.')}>
                <div className="mt-6 print:hidden"><Button variant="secondary" onClick={() => window.print()}><Printer size={16} />{tr('Print or save as PDF', 'طباعة أو حفظ PDF')}</Button></div>
            </MarketingHero>
            <DocCard>
                {SECTIONS.map(([name, texts], i) => <DocSection key={name[0]} index={i + 1} title={say(name)}><div className="space-y-3">{texts.map((x) => <p key={x[0]}>{say(x)}</p>)}</div></DocSection>)}
                <DocSection index={SECTIONS.length + 1} title={tr('A signed copy', 'نسخة موقعة')}><p>{tr('Need this agreement signed for your company? Write to us and we will prepare a copy with the details of both sides.', 'هل تحتاج شركتك إلى نسخة موقعة؟ راسلنا وسنجهز نسخة ببيانات الطرفين.')} <a href="/contact" className="font-medium text-carbon-900 underline underline-offset-4">{t('kha.footer.contact')}</a></p></DocSection>
            </DocCard>
        </MarketingLayout>
    );
}
