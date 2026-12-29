'use client';

import { Building2, CalendarClock, Inbox, Store, UsersRound, type LucideIcon } from 'lucide-react';
import CtaBand from '@components/Kha/CtaBand';
import SectionHeading from '@components/Kha/SectionHeading';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container, SiteCard } from '@components/Landing/ui';
import { IconTile } from '@components/Marketing/primitives';
import { Row, useApi, useWords, Words } from '@/modules/kit';

/** What each kind of business does here. These describe the product and claim nothing about anybody. */
const USES: [LucideIcon, Words, Words, readonly Words[]][] = [
    [Store, ['Shops and restaurants', 'المتاجر والمطاعم'], ['One place for the products, the orders and the customers who write.', 'مكان واحد للمنتجات والطلبات ورسائل العملاء.'], [['Answer WhatsApp, Messenger and Instagram in one inbox', 'الرد على واتساب وماسنجر وإنستجرام من صندوق واحد'], ['Follow the stock and order before it runs out', 'متابعة المخزون والطلب قبل نفاده'], ['Collect opinions and reply to them', 'جمع آراء العملاء والرد عليها']]],
    [Building2, ['Agencies', 'الوكالات'], ['A workspace for every client, and a report they can open with a link.', 'مساحة عمل لكل عميل، وتقرير يفتحه برابط.'], [['Plan and publish to all channels from one calendar', 'التخطيط والنشر على كل القنوات من تقويم واحد'], ['Group posts, ads and emails in campaigns', 'تجميع المنشورات والإعلانات والرسائل في حملات'], ['Send the monthly report without writing it by hand', 'إرسال التقرير الشهري دون كتابته يدويًا']]],
    [CalendarClock, ['Clinics and services', 'العيادات والخدمات'], ['Bookings, calls and questions, also after closing time.', 'الحجوزات والمكالمات والأسئلة، حتى بعد ساعات العمل.'], [['Let customers book a free time themselves', 'حجز العميل للموعد المتاح بنفسه'], ['Answer common questions from your help articles', 'الرد على الأسئلة المتكررة من مقالات المساعدة'], ['Turn a request into a quote and an invoice', 'تحويل الطلب إلى عرض سعر ثم فاتورة']]],
    [UsersRound, ['Growing teams', 'الفرق النامية'], ['The daily work of the team beside the work with customers.', 'عمل الفريق اليومي بجوار العمل مع العملاء.'], [['Tasks, shifts, leave and payslips', 'المهام والورديات والإجازات وقسائم الرواتب'], ['Sales, invoices and expenses', 'المبيعات والفواتير والمصروفات'], ['Automations for the steps that repeat', 'أتمتة للخطوات المتكررة']]],
];

export default function Customers() {
    const { tr, say, t } = useWords();
    const stories: Row[] = useApi<Row>('/api/public/stories').data?.stories ?? [];
    const title = t('site.nav.customers');
    return (
        <MarketingLayout title={title} description={tr('How businesses work with MayaOS.', 'كيف تعمل الشركات باستخدام MayaOS.')}>
            <MarketingHero eyebrow={title} title={tr('Made for businesses that do many things at once', 'لأعمال تنجز أشياء كثيرة في وقت واحد')} subtitle={tr('See what a business like yours can do here on the first day.', 'اعرف ما يمكن لنشاط مثل نشاطك أن يفعله هنا من اليوم الأول.')} />
            {stories.length > 0 && (
                <Container className="py-14">
                    <SectionHeading title={tr('In their own words', 'بكلماتهم')} />
                    <div className="mt-10 grid gap-5 md:grid-cols-2 [&>*]:min-w-0">{stories.map((s) => (
                        <SiteCard key={s.id} className="flex flex-col p-7 text-start">
                            <blockquote dir="auto" className="flex-1 whitespace-pre-line text-body-lg leading-relaxed text-carbon-800">{tr(s.quote, s.quote_ar || s.quote)}</blockquote>
                            <footer className="mt-6 border-t border-carbon-200 pt-4 text-body-sm">
                                <p className="font-semibold text-carbon-900">{s.website ? <a href={s.website} target="_blank" rel="noreferrer nofollow" className="underline underline-offset-4">{s.company}</a> : s.company}</p>
                                <p className="text-carbon-500">{[s.person, tr(s.role ?? '', s.role_ar || s.role || ''), tr(s.sector ?? '', s.sector_ar || s.sector || '')].filter(Boolean).join(' · ')}</p>
                            </footer>
                        </SiteCard>
                    ))}</div>
                </Container>
            )}
            <Container className="py-14">
                <div className="grid gap-5 md:grid-cols-2 [&>*]:min-w-0">{USES.map(([icon, name, about, points]) => (
                    <SiteCard key={name[0]} className="p-7 text-start">
                        <IconTile icon={icon} accent="pulse" size="sm" />
                        <h2 className="mt-5 font-display text-h3 text-carbon-900">{say(name)}</h2>
                        <p className="mt-1.5 text-body text-carbon-500">{say(about)}</p>
                        <ul className="mt-5 space-y-2.5 border-t border-carbon-200 pt-5 text-body-sm text-carbon-700">{points.map((p) => <li key={p[0]} className="flex gap-2.5"><span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-carbon-400" />{say(p)}</li>)}</ul>
                    </SiteCard>
                ))}</div>
                <p className="mx-auto mt-10 flex max-w-xl flex-wrap items-center justify-center gap-2 text-center text-body-sm text-carbon-500"><Inbox size={16} aria-hidden />{tr('Already using MayaOS and want to tell your story?', 'تستخدم MayaOS وتود مشاركة قصتك؟')} <a href="/contact" className="font-medium text-carbon-900 underline underline-offset-4">{t('kha.footer.contact')}</a></p>
            </Container>
            <CtaBand />
        </MarketingLayout>
    );
}
