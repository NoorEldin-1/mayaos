'use client';

/** Being found and being rated: the review page, competitors, posts and business data for Google. */
import { askFirst } from '@components/UI/Ask';
import axios from 'axios';
import { Copy, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { DAYS } from './booking';
import { Form, Loading, Option, post, Records, Row, ShareLink, useIsAdmin, useRun, useWords, Words } from './kit';
import { useSettings } from './shared';

const LINKS: [string, Words][] = [['google', ['Google', 'جوجل']], ['facebook', ['Facebook', 'فيسبوك']], ['tripadvisor', ['Tripadvisor', 'تريب أدفايزر']], ['trustpilot', ['Trustpilot', 'تراست بايلوت']]];

export function AskForReviews() {
    const { tr } = useWords();
    const admin = useIsAdmin();
    const { settings, reload } = useSettings();
    const { busy, run, notice } = useRun();
    if (!settings) return <Loading />;
    const on = settings.review_enabled;
    const message = tr('Thank you for choosing us. Would you tell us how it was? ', 'شكرًا لاختيارك لنا. هل تخبرنا كيف كانت تجربتك؟ ');
    const link = typeof window === 'undefined' ? '' : `${window.location.origin}/review/${settings.slug}`;
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <Panel title={tr('Page to ask for reviews', 'صفحة طلب التقييم')} sub={tr('Send the link after a sale. It shows the same links to everyone, as Google asks, and a way to tell you directly.', 'أرسل الرابط بعد البيع. يعرض نفس روابط التقييم للجميع كما تشترط جوجل، مع طريقة ليخبروك مباشرة.')} bodyClassName="space-y-4 p-5">
                {on && <><ShareLink path={`/review/${settings.slug}`} /><Button size="sm" variant="secondary" onClick={() => void run('copy', () => navigator.clipboard.writeText(message + link), tr('Copied.', 'تم النسخ.'))}><Copy size={14} />{tr('Copy a message with the link', 'نسخ رسالة بها الرابط')}</Button></>}
                {admin && <Button variant={on ? 'secondary' : 'primary'} loading={busy === 'set'} onClick={() => void (on ? askFirst({ title: tr('Close the review page?', 'إغلاق صفحة التقييم؟'), text: tr('Whoever opens the link finds it closed until you open it again. Reviews you already have stay.', 'من يفتح الرابط سيجد الصفحة مغلقة حتى تفتحها من جديد، وتبقى الآراء الموجودة.'), action: tr('Close the page', 'إغلاق الصفحة') }) : Promise.resolve(true)).then((yes) => (yes ? run('set', () => axios.put('/api/business-settings', { review_enabled: !on })).then(reload) : undefined))}>{on ? tr('Close the page', 'إغلاق الصفحة') : tr('Open the page', 'فتح الصفحة')}</Button>}
                <p className="text-pretty text-xs text-carbon-500">{tr('What people write to you there appears in Reviews. One or two stars, or a wish for an answer, opens a support ticket.', 'ما يكتبه الناس لك هناك يظهر في الآراء، والنجمة أو النجمتان أو طلب الرد يفتح تذكرة دعم.')}</p>
            </Panel>
            {admin && <Panel title={tr('Where people can rate you', 'أين يمكن تقييمك')}><Form initial={settings.review_links ?? {}} keepEmpty fields={LINKS.map(([name, label]) => ({ name, label, type: 'url' as const }))} save={(body) => axios.put('/api/business-settings', { review_links: body })} onDone={() => { reload(); notice(tr('Saved.', 'تم الحفظ.')); }} /></Panel>}
        </div>
    );
}

export function Competitors({ mine }: { mine: Row | undefined }) {
    const { tr, num, day } = useWords();
    const { busy, run } = useRun();
    return (
        <div className="space-y-4">
            {mine && <p className="rounded-2xl border border-carbon-200 bg-card p-4 text-body-sm">{tr('You:', 'أنت:')} <b className="tabular-nums">{mine.parts.reviews.average ?? '—'}</b> {tr('stars', 'نجوم')} · <b className="tabular-nums">{num(mine.parts.reviews.count)}</b> {tr('reviews', 'تقييم')} · {tr('website, local part', 'الموقع، الجزء المحلي')} <b className="tabular-nums">{mine.parts.local.score}</b></p>}
            <Records
                resource="competitors" add={['Add a competitor', 'إضافة منافس']}
                empty={['No competitors yet. Write their stars and number of reviews from Google Maps; their website is checked for you.', 'لا يوجد منافسون بعد. اكتب نجومهم وعدد تقييماتهم من خرائط جوجل، ونفحص موقعهم نيابة عنك.']}
                fields={[{ name: 'name', label: ['Name', 'الاسم'], required: true }, { name: 'website', label: ['Website', 'الموقع'], type: 'url', hint: ['For example https://example.com', 'مثل https://example.com'] }, { name: 'rating', label: ['Stars on Google', 'النجوم على جوجل'], type: 'number', step: '0.1', half: true }, { name: 'reviews', label: ['Number of reviews', 'عدد التقييمات'], type: 'number', step: '1', half: true }]}
                columns={[
                    { key: 'name', label: ['Name', 'الاسم'] }, { key: 'rating', label: ['Stars', 'النجوم'], end: true, render: (r) => (r.rating ? num(Number(r.rating), 1) : '—') }, { key: 'reviews', label: ['Reviews', 'التقييمات'], end: true, render: (r) => (r.reviews === null ? '—' : num(r.reviews)) },
                    { key: 'site_score', label: ['Website', 'الموقع'], end: true, render: (r) => (r.site_score === null ? '—' : `${r.site_score}/100`) }, { key: 'local_score', label: ['Local', 'المحلي'], end: true, render: (r) => r.local_score ?? '—' }, { key: 'checked_at', label: ['Checked', 'الفحص'], render: (r) => day(r.checked_at) },
                ]}
                actions={(r, reload) => r.website && <Button size="sm" variant="secondary" loading={busy === r.id} aria-label={`${tr('Check the website of', 'فحص موقع')} ${r.name}`} onClick={() => void run(r.id, () => post(`/api/google/competitors/${r.id}/check`)).then(reload)}><RefreshCw size={14} />{tr('Check', 'فحص')}</Button>}
            />
        </div>
    );
}

export function GooglePosts() {
    const { tr, lang } = useWords();
    const { busy, run } = useRun();
    const [posts, setPosts] = useState<string[]>([]);
    return (
        <Panel title={tr('Posts for your Google profile', 'منشورات لملفك على جوجل')} sub={tr('A post every week keeps the profile alive. Copy one and publish it there.', 'منشور كل أسبوع يبقي الملف نشطًا. انسخ واحدًا وانشره هناك.')} bodyClassName="space-y-4 p-5">
            <Form submit={posts.length ? tr('Write others', 'اكتب غيرها') : tr('Write three posts', 'اكتب ثلاثة منشورات')} fields={[{ name: 'topic', label: ['About (you may leave it empty)', 'الموضوع (يمكن تركه فارغًا)'], hint: ['For example: a new product, or holiday hours.', 'مثل: منتج جديد أو مواعيد الإجازة.'] }]} save={(body) => post<Row>('/api/google/posts', { ...body, language: lang })} onDone={(r: Row) => setPosts(r.posts)} />
            {posts.length > 0 && <ol className="space-y-3">{posts.map((p, i) => <li key={i} className="rounded-xl bg-carbon-50 p-4 text-body-sm"><p dir="auto" className="whitespace-pre-wrap leading-relaxed">{p}</p><Button size="sm" variant="secondary" className="mt-3" loading={busy === `c${i}`} onClick={() => void run(`c${i}`, () => navigator.clipboard.writeText(p), tr('Copied.', 'تم النسخ.'))}><Copy size={14} />{tr('Copy post', 'نسخ المنشور')} {i + 1}</Button></li>)}</ol>}
        </Panel>
    );
}

const TYPES: readonly Option[] = [['LocalBusiness', ['Any business', 'نشاط عام']], ['Store', ['Shop', 'متجر']], ['Restaurant', ['Restaurant', 'مطعم']], ['CafeOrCoffeeShop', ['Café', 'مقهى']], ['MedicalClinic', ['Clinic', 'عيادة']], ['Dentist', ['Dentist', 'أسنان']], ['BeautySalon', ['Beauty salon', 'صالون تجميل']], ['HealthClub', ['Gym', 'نادٍ رياضي']], ['RealEstateAgent', ['Real estate', 'عقارات']], ['LegalService', ['Legal services', 'خدمات قانونية']], ['AutoRepair', ['Car repair', 'صيانة سيارات']], ['Hotel', ['Hotel', 'فندق']], ['ProfessionalService', ['Professional services', 'خدمات مهنية']]];
const DAY_NAMES = DAYS.map(([en]) => en);

/** The code Google reads to know who the business is. Built from what is written here, nothing guessed. */
export function schemaOf(name: string, settings: Row): string {
    const i = settings.business_info ?? {};
    const links = Object.values(settings.review_links ?? {}).filter(Boolean);
    const address = { '@type': 'PostalAddress', streetAddress: i.street || undefined, addressLocality: i.city || undefined, postalCode: i.postal_code || undefined, addressCountry: settings.country || undefined };
    const data = {
        '@context': 'https://schema.org', '@type': i.type || 'LocalBusiness', name, description: settings.about || undefined, url: i.website || undefined, telephone: i.phone || undefined, image: i.image || undefined, priceRange: i.price_range || undefined, hasMap: i.map || undefined,
        address: i.street || i.city ? address : undefined, sameAs: links.length ? links : undefined,
        openingHoursSpecification: settings.call_hours ? Object.entries(settings.call_hours as Record<string, [string, string] | null>).flatMap(([d, h]) => (h ? [{ '@type': 'OpeningHoursSpecification', dayOfWeek: DAY_NAMES[Number(d)], opens: h[0], closes: h[1] }] : [])) : undefined,
    };
    // "<" could end the script it is pasted into.
    return `<script type="application/ld+json">\n${JSON.stringify(data, null, 2).replace(/</g, '\\u003c')}\n</script>`;
}

export function BusinessData({ name }: { name: string }) {
    const { tr } = useWords();
    const admin = useIsAdmin();
    const { settings, reload } = useSettings();
    const { run, notice } = useRun();
    if (!settings) return <Loading />;
    const code = schemaOf(name, settings);
    return (
        <Panel title={tr('Business data for Google (schema)', 'بيانات النشاط لجوجل (schema)')} sub={tr('Fill it in, then paste the code into the head of your website.', 'املأ البيانات، ثم ضع الكود داخل head في موقعك.')} bodyClassName="space-y-5 p-5">
            {admin && <Form
                keepEmpty initial={{ type: 'LocalBusiness', ...settings.business_info }} save={(body) => axios.put('/api/business-settings', { business_info: Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null && v !== '')) })} onDone={() => { reload(); notice(tr('Saved.', 'تم الحفظ.')); }}
                fields={[{ name: 'type', label: ['Kind of business', 'نوع النشاط'], type: 'select', options: TYPES, half: true }, { name: 'phone', label: ['Phone', 'الهاتف'], type: 'tel', half: true }, { name: 'street', label: ['Street and building', 'الشارع والمبنى'], half: true }, { name: 'city', label: ['City', 'المدينة'], half: true }, { name: 'postal_code', label: ['Postal code', 'الرمز البريدي'], half: true }, { name: 'price_range', label: ['Price level', 'مستوى الأسعار'], half: true, hint: ['$, $$ or $$$', '$ أو $$ أو $$$'] }, { name: 'website', label: ['Website', 'الموقع'], type: 'url', half: true }, { name: 'map', label: ['Google Maps link', 'رابط خرائط جوجل'], type: 'url', half: true }, { name: 'image', label: ['Link to a picture', 'رابط صورة'], type: 'url' }]}
            />}
            <pre dir="ltr" className="max-h-72 overflow-auto rounded-xl bg-carbon-50 p-4 text-xs leading-relaxed"><code>{code}</code></pre>
            <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => void run('schema', () => navigator.clipboard.writeText(code), tr('Copied.', 'تم النسخ.'))}><Copy size={14} />{tr('Copy the code', 'نسخ الكود')}</Button><a href="https://search.google.com/test/rich-results" target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center text-body-sm underline underline-offset-2">{tr('Test it at Google', 'اختبره على جوجل')}</a></div>
        </Panel>
    );
}
