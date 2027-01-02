import { ExternalLink } from 'lucide-react';
import { Section } from '@components/Marketing/primitives';
import { useWords, type Words } from '@/modules/kit';
import { GOOGLE_SCOPES } from '@shared/google-scopes';
import SectionHeading from './SectionHeading';
import { Day, Inbox, Owed, SketchBox, Stages, Ticket, Week } from './Sketch';

const WHAT: readonly [Words, Words][] = [
    [['One inbox for every customer', 'صندوق وارد واحد لكل عميل'], ['WhatsApp, Instagram, Messenger, email and SMS arrive in one place, so anyone on the team can pick a conversation up where it was left.', 'تصل رسائل واتساب وإنستجرام وماسنجر والبريد والرسائل القصيرة إلى مكان واحد، فيكمل أي شخص في الفريق المحادثة من حيث توقفت.']],
    [['Sales and quotes', 'المبيعات وعروض الأسعار'], ['Follow leads and deals through their stages, write proposals, and see a forecast made from the deals you really have.', 'تابع العملاء المحتملين والصفقات عبر مراحلها، واكتب العروض، وشاهد توقعًا مبنيًا على صفقاتك الفعلية.']],
    [['Invoices and what is still owed', 'الفواتير والمستحقات'], ['Send invoices, see what is not paid yet, and remind customers on a schedule instead of one by one.', 'أرسل الفواتير، واعرف ما لم يُدفع بعد، وذكّر العملاء وفق جدول بدلًا من متابعتهم واحدًا واحدًا.']],
    [['Customer support', 'دعم العملاء'], ['Requests become tickets that reach the right person, with suggested answers taken from your own documents.', 'تتحول الطلبات إلى تذاكر تصل إلى الشخص المناسب، مع إجابات مقترحة من مستنداتك.']],
    [['Meetings, tasks and approvals', 'الاجتماعات والمهام والموافقات'], ['One calendar for the work of the team, with a written summary and tasks after a recorded meeting.', 'تقويم واحد لعمل الفريق، مع ملخص مكتوب ومهام بعد كل اجتماع مسجل.']],
    [['Content you can schedule', 'محتوى يمكنك جدولته'], ['Plan, write and schedule posts and email campaigns, then see what each one brought.', 'خطط المنشورات وحملات البريد واكتبها وجدولها، ثم اعرف نتيجة كل منها.']],
];

/** A small picture for each of them, and how wide it stands. */
const SKETCHES = [[Inbox, 'lg:col-span-4'], [Stages, 'lg:col-span-2'], [Owed, 'lg:col-span-2'], [Ticket, 'lg:col-span-4'], [Day, 'lg:col-span-3'], [Week, 'lg:col-span-3']] as const;

/** Every line describes something the program does or a rule Google asks us to keep. Do not add one that is not true. */
const PROMISES: readonly Words[] = [
    ['We never sell Google user data, and never share it with data brokers or advertising networks.', 'لا نبيع بيانات مستخدمي جوجل أبدًا، ولا نشاركها مع سماسرة البيانات أو شبكات الإعلان.'],
    ['We never use Google user data for advertising, for profiling or for anything you did not ask for.', 'لا نستخدم بيانات مستخدمي جوجل للإعلان أو لبناء ملفات عن الأشخاص أو لأي غرض لم تطلبه.'],
    ['We do not use Google user data to develop, improve or train generalised AI models. Text goes to our AI provider only to write the draft or summary you asked for.', 'لا نستخدم بيانات مستخدمي جوجل لتطوير نماذج ذكاء اصطناعي عامة أو تحسينها أو تدريبها. ولا يُرسل النص إلى مزود الذكاء الاصطناعي إلا لكتابة المسودة أو الملخص الذي طلبته.'],
    ['Our staff do not read your Google data, except with your permission, where security needs it, or where the law requires it.', 'لا يقرأ موظفونا بياناتك من جوجل، إلا بإذنك، أو عندما يتطلب الأمان ذلك، أو عندما يلزمنا القانون.'],
    ['Disconnecting Google in MayaOS deletes the keys we stored. You can also remove our access from your Google Account at any time.', 'فصل جوجل في MayaOS يحذف المفاتيح التي حفظناها. ويمكنك أيضًا إزالة وصولنا من حسابك على جوجل في أي وقت.'],
];

const card = 'rounded-2xl border border-carbon-200 bg-card text-start';

/** What the product is, in plain words: the first thing somebody who reviews it looks for. */
export function WhatItDoes() {
    const { tr, say } = useWords();
    return (
        <Section id="what-it-does" className="scroll-mt-20">
            <SectionHeading
                eyebrow={tr('What MayaOS is', 'ما هو MayaOS')}
                title={tr('The software your team signs into to run the day', 'البرنامج الذي يدير منه فريقك يومه')}
                subtitle={tr('MayaOS is a web-based platform for running a business. A company creates a workspace, invites its team and connects the accounts it already uses.', 'MayaOS منصة على الويب لإدارة الأعمال. تنشئ الشركة مساحة عمل، وتدعو فريقها، وتربط الحسابات التي تستخدمها بالفعل.')}
            />
            <ul className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-6">
                {WHAT.map(([name, body], i) => {
                    const [Sketch, wide] = SKETCHES[i];
                    return (
                        <li key={name[0]} className={`${card} flex min-w-0 flex-col justify-between gap-6 p-6 ${wide}`}>
                            <div><h3 className="font-display text-h4 text-carbon-900">{say(name)}</h3><p className="mt-2 text-pretty text-body leading-relaxed text-carbon-600">{say(body)}</p></div>
                            <SketchBox><Sketch /></SketchBox>
                        </li>
                    );
                })}
            </ul>
        </Section>
    );
}

/** Google wants this open on the page, never behind a click, and the paragraph of Limited Use in its own words. */
export function GoogleData() {
    const { tr, say } = useWords();
    const link = 'font-semibold text-carbon-900 underline underline-offset-4';
    return (
        <Section id="google-integration" muted className="scroll-mt-20">
            <SectionHeading
                eyebrow={tr('Google integration', 'الربط مع جوجل')}
                title={tr('What we do with your Google data', 'ماذا نفعل ببياناتك من جوجل')}
                subtitle={tr('Connecting a Google account is optional: MayaOS works without it. These are all the permissions we may ask for, and what each one is for. Each is asked only when you connect the part that needs it.', 'ربط حساب جوجل اختياري، ويعمل MayaOS بدونه. هذه كل الصلاحيات التي قد نطلبها وسبب كل منها. ولا تُطلب أي صلاحية إلا عند ربط الجزء الذي يحتاجها.')}
            />
            <ul className={`${card} mx-auto mt-12 max-w-4xl divide-y divide-carbon-200`}>
                {GOOGLE_SCOPES.map((s) => (
                    <li key={s.scope} className="p-5 sm:p-6">
                        <h3 className="text-body font-semibold text-carbon-900">{say(s.name)}</h3>
                        <p dir="ltr" className="mt-1 break-all font-mono text-caption text-carbon-500 ltr:text-start rtl:text-end">https://www.googleapis.com/auth/{s.scope}</p>
                        <p className="mt-2 text-body-sm leading-relaxed text-carbon-500">{say(s.why)}</p>
                    </li>
                ))}
            </ul>
            <div className={`${card} mx-auto mt-6 max-w-4xl p-5 sm:p-6`}>
                <h3 className="font-display text-h4 text-carbon-900">{tr('Limited Use', 'الاستخدام المحدود')}</h3>
                <p className="mt-3 text-body-sm leading-relaxed text-carbon-700">{tr(`MayaOS's use and transfer of information received from Google APIs to any other app will adhere to the Google API Services User Data Policy, including the Limited Use requirements.`, 'يلتزم استخدام MayaOS للمعلومات الواردة من واجهات جوجل ونقلها إلى أي تطبيق آخر بسياسة بيانات المستخدم لخدمات Google API، بما فيها متطلبات الاستخدام المحدود.')}</p>
                <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer" className={`${link} mt-3 inline-flex items-center gap-1.5 text-body-sm`}>{tr('Read the Google API Services User Data Policy', 'اقرأ سياسة بيانات المستخدم لخدمات Google API')}<ExternalLink size={14} /></a>
                <ul className="mt-5 list-disc space-y-2 border-t border-carbon-200 ps-5 pt-5 text-body-sm leading-relaxed text-carbon-500">{PROMISES.map((p) => <li key={p[0]}>{say(p)}</li>)}</ul>
                <p className="mt-5 text-body-sm text-carbon-500">{tr('The full details are in our', 'التفاصيل الكاملة في')} <a href="/privacy-policy" className={link}>{tr('privacy policy', 'سياسة الخصوصية')}</a>.</p>
            </div>
        </Section>
    );
}
