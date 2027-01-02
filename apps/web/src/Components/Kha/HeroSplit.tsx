import { ArrowDown, BadgeCheck, Bot, Megaphone, MessagesSquare, ReceiptText, TrendingUp, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { MarketingButton } from '@components/Marketing/primitives';
import { Details, type Item, type Tone, Tree, usePicked } from '@components/Scene';
import { useWords, type Words } from '@/modules/kit';
import { Example } from './Sketch';

type Leaf = { id: string; title: Words; status: Words; tone?: Tone; value?: string; by?: Words; note: Words };

/** Made up, to show how the product looks. The page says so beside it. */
const PARTS: { id: string; icon: LucideIcon; title: Words; leaves: Leaf[] }[] = [
    { id: 'talks', icon: MessagesSquare, title: ['Conversations', 'المحادثات'], leaves: [
        { id: 't1', title: ['Where is my order?', 'أين طلبي؟'], status: ['Waits for an answer', 'بانتظار الرد'], tone: 'warn', by: ['WhatsApp', 'واتساب'], note: ['The order and its delivery stand beside the message, and a draft of the answer is ready to read.', 'الطلب وموعد توصيله بجوار الرسالة، ومسودة الرد جاهزة للقراءة.'] },
        { id: 't2', title: ['Do you have this in blue?', 'هل يتوفر باللون الأزرق؟'], status: ['Answered', 'تم الرد'], tone: 'good', by: ['Instagram', 'إنستجرام'], note: ['The answer came from the product list.', 'جاء الرد من قائمة المنتجات.'] },
        { id: 't3', title: ['Asks to change a booking', 'يطلب تغيير موعد'], status: ['With a colleague', 'مع أحد الزملاء'], tone: 'info', by: ['Phone call', 'مكالمة'], note: ['The call was written down, and a person took it over.', 'كُتبت المكالمة، وتولاها أحد أفراد الفريق.'] },
    ] },
    { id: 'managers', icon: Bot, title: ['AI managers', 'مديرو الذكاء الاصطناعي'], leaves: [
        { id: 'm1', title: ['Support: three drafts', 'الدعم: ثلاث مسودات'], status: ['To read', 'للقراءة'], tone: 'warn', note: ['A manager writes the draft. You read it, change it or send it.', 'يكتب المدير المسودة، وتقرؤها أنت أو تعدلها أو ترسلها.'] },
        { id: 'm2', title: ['Sales: who to call today', 'المبيعات: بمن تتصل اليوم'], status: ['Ready', 'جاهز'], tone: 'good', note: ['A short list, each name with the reason it is on it.', 'قائمة قصيرة، مع سبب وجود كل اسم فيها.'] },
    ] },
    { id: 'sales', icon: TrendingUp, title: ['Sales', 'المبيعات'], leaves: [
        { id: 's1', title: ['Office furniture', 'أثاث مكتبي'], value: '$4,200', status: ['Quote sent', 'أُرسل العرض'], tone: 'info', note: ['The customer opens the quote from a link and accepts it there.', 'يفتح العميل العرض من رابط ويوافق عليه من هناك.'] },
        { id: 's2', title: ['Yearly maintenance', 'صيانة سنوية'], value: '$1,150', status: ['No contact for a week', 'بلا تواصل منذ أسبوع'], tone: 'warn', note: ['Deals that went quiet stand out, so nobody has to remember them.', 'الصفقات التي توقف التواصل فيها تظهر بوضوح، فلا يحتاج أحد إلى تذكرها.'] },
    ] },
    { id: 'money', icon: ReceiptText, title: ['Finance', 'المالية'], leaves: [
        { id: 'f1', title: ['Invoice 1042', 'الفاتورة 1042'], value: '$860', status: ['Late', 'متأخرة'], tone: 'bad', note: ['A reminder goes out on the days you choose.', 'يُرسل التذكير في الأيام التي تختارها.'] },
        { id: 'f2', title: ['Invoice 1043', 'الفاتورة 1043'], value: '$320', status: ['Paid', 'مدفوعة'], tone: 'good', note: ['Paid invoices leave the list of what is owed.', 'الفواتير المدفوعة تخرج من قائمة المستحقات.'] },
    ] },
    { id: 'marketing', icon: Megaphone, title: ['Marketing', 'التسويق'], leaves: [
        { id: 'k1', title: ['New collection post', 'منشور المجموعة الجديدة'], status: ['Scheduled', 'مجدول'], tone: 'info', by: ['Instagram', 'إنستجرام'], note: ['It is published at its time, and its result comes back to the same place.', 'يُنشر في موعده، وتعود نتيجته إلى المكان نفسه.'] },
        { id: 'k2', title: ['Monthly email', 'بريد الشهر'], status: ['Draft', 'مسودة'], note: ['Written, tested and sent from the same workspace.', 'يُكتب ويُجرب ويُرسل من مساحة العمل نفسها.'] },
    ] },
    { id: 'approvals', icon: BadgeCheck, title: ['Approvals', 'الموافقات'], leaves: [
        { id: 'a1', title: ['Refund of an order', 'استرداد قيمة طلب'], value: '$45', status: ['Waits for you', 'بانتظارك'], tone: 'warn', note: ['You see who asks, for what and why, then approve or reject.', 'ترى من يطلب وماذا ولماذا، ثم توافق أو ترفض.'] },
    ] },
];

/** The top of the home page: what MayaOS is, and the product itself with an example in it. */
export default function HeroSplit() {
    const { t, tr, say } = useWords();
    const [part, setPart] = useState(PARTS[0].id);
    const now = PARTS.find((p) => p.id === part)!;
    const leaves: Item[] = now.leaves.map((l) => ({ id: l.id, title: say(l.title), status: say(l.status), tone: l.tone, value: l.value, facts: l.by && [[tr('Came by', 'وصل عبر'), say(l.by)]], note: say(l.note) }));
    const [item, pick] = usePicked(leaves);
    return (
        <section className="mx-auto w-full max-w-site px-5 pb-20 pt-12 sm:pt-16 lg:px-8">
            <div className="grid items-end gap-6 lg:grid-cols-[1.35fr_1fr] lg:gap-14">
                <div>
                    <p className="text-body-sm font-semibold text-brand">{t('kha.hero.eyebrow')}</p>
                    <h1 className="mt-3 text-balance font-display text-[2.625rem] font-semibold leading-[1.05] tracking-[-1.5px] text-carbon-900 rtl:leading-[1.25] rtl:tracking-normal sm:text-6xl lg:text-[4.25rem]">
                        {t('kha.hero.title.1')} {t('kha.hero.title.2')}
                    </h1>
                </div>
                <div className="lg:pb-2">
                    <p className="text-pretty text-body-lg leading-relaxed text-carbon-600">{t('kha.hero.subtitle')}</p>
                    <div className="mt-6 flex flex-wrap items-center gap-3">
                        <MarketingButton href="/register" size="lg">{t('kha.hero.cta')}</MarketingButton>
                        <MarketingButton href="#how" size="lg" variant="outline" icon={<ArrowDown size={16} />}>{t('kha.hero.secondary')}</MarketingButton>
                    </div>
                </div>
            </div>

            <section id="preview" aria-label={tr('An example of the workspace', 'مثال على مساحة العمل')} className="mt-12 scroll-mt-20">
                <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-carbon-500"><Example /><span>{tr('Pick a part, then something in it.', 'اختر قسمًا، ثم شيئًا منه.')}</span></div>
                <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18.75rem]">
                    <div className="min-w-0 rounded-3xl border border-carbon-200 bg-card p-4 sm:p-5">
                        <Tree
                            core={{ value: String(PARTS.reduce((n, p) => n + p.leaves.length, 0)), label: tr('things today', 'عنصرًا اليوم') }}
                            branches={PARTS.map((p) => ({ id: p.id, title: say(p.title), icon: p.icon, value: String(p.leaves.length) }))}
                            active={part} onBranch={setPart} leaves={leaves} picked={item?.id} onLeaf={pick} none=""
                        />
                    </div>
                    <div aria-live="polite" className="space-y-4 rounded-3xl border border-carbon-200 bg-card p-5"><Details item={item} eyebrow={say(now.title)} /></div>
                </div>
            </section>
        </section>
    );
}
