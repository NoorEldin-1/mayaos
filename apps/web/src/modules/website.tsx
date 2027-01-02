'use client';

import { askFirst } from '@components/UI/Ask';
import { Check, TextArea } from '@components/Controls';
import { Check as Tick, Copy, ExternalLink, Globe, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { SiteScene } from '@/scenes/growth';
import { Track } from '@components/Scene';
import { PageExtras, PageStats, Watch } from './watch';
import Build from './website/build';
import { Domains, Visitors } from './website/domains';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Back, Badge, Empty, inputClass, Loading, patch, post, Records, Row, Section, ShareLink, useApi, useDialogs, useIsAdmin, useRun, useWords, Words } from './kit';

/** What each check means and how to fix it. */
export const CHECKS: Record<string, { name: Words; fix: Words }> = {
    answers: { name: ['The page opens without an error', 'الصفحة تفتح دون خطأ'], fix: ['Visitors get an error here. Fix this before anything else.', 'يظهر خطأ للزوار هنا. أصلحه قبل أي شيء آخر.'] },
    https: { name: ['Secure address (https)', 'عنوان آمن (https)'], fix: ['Turn on an SSL certificate at your host.', 'فعّل شهادة SSL عند مزود الاستضافة.'] },
    title: { name: ['Page title of 10–65 letters', 'عنوان الصفحة من 10 إلى 65 حرفًا'], fix: ['Write a title that says what you do and where.', 'اكتب عنوانًا يوضح ما تقدمه وأين.'] },
    description: { name: ['Description of 50–170 letters', 'وصف من 50 إلى 170 حرفًا'], fix: ['Add a meta description; Google shows it under your title.', 'أضف وصف meta، فهو يظهر تحت عنوانك في جوجل.'] },
    h1: { name: ['One main heading', 'عنوان رئيسي واحد'], fix: ['Keep exactly one H1 on the page.', 'اجعل في الصفحة عنوان H1 واحدًا فقط.'] },
    mobile: { name: ['Fits phones', 'مناسبة للهواتف'], fix: ['Add the viewport tag and a layout for phones.', 'أضف وسم viewport وتصميمًا للهاتف.'] },
    indexable: { name: ['Google may show it', 'مسموح بظهورها في جوجل'], fix: ['Remove the noindex tag.', 'احذف وسم noindex.'] },
    speed: { name: ['Answers within 1.5 seconds', 'تستجيب خلال 1.5 ثانية'], fix: ['Use caching or a faster host.', 'استخدم التخزين المؤقت أو استضافة أسرع.'] },
    sharing: { name: ['Title and picture when shared', 'عنوان وصورة عند المشاركة'], fix: ['Add og:title and og:image.', 'أضف og:title وog:image.'] },
    alt: { name: ['Pictures have descriptions', 'الصور لها وصف'], fix: ['Give every picture an alt text.', 'أضف نص alt لكل صورة.'] },
    content: { name: ['Enough text', 'نص كافٍ'], fix: ['Say more about what you offer.', 'اكتب أكثر عما تقدمه.'] },
    robots: { name: ['robots.txt file', 'ملف robots.txt'], fix: ['Add a robots.txt file.', 'أضف ملف robots.txt.'] },
    sitemap: { name: ['sitemap.xml file', 'ملف sitemap.xml'], fix: ['Add a sitemap and send it to Search Console.', 'أضف خريطة للموقع وأرسلها إلى Search Console.'] },
    phone: { name: ['Phone number', 'رقم هاتف'], fix: ['Show a phone number people can tap.', 'أظهر رقم هاتف قابلًا للضغط.'] },
    address: { name: ['Address', 'العنوان'], fix: ['Write your full address.', 'اكتب عنوانك كاملًا.'] },
    map: { name: ['Google map', 'خريطة جوجل'], fix: ['Link or embed your place on Google Maps.', 'أضف مكانك على خرائط جوجل.'] },
    schema: { name: ['Business data for Google (schema)', 'بيانات النشاط لجوجل (schema)'], fix: ['Add LocalBusiness structured data.', 'أضف بيانات LocalBusiness المنظمة.'] },
    social: { name: ['Social pages', 'صفحات التواصل'], fix: ['Link your social pages.', 'أضف روابط صفحاتك.'] },
    contact: { name: ['A way to write to you', 'وسيلة للتواصل معك'], fix: ['Add a contact page, WhatsApp or email link.', 'أضف صفحة تواصل أو رابط واتساب أو بريد.'] },
};

export function Checks({ checks }: { checks: Row[] }) {
    const { tr, say } = useWords();
    const sorted = [...checks].sort((a, b) => Number(a.ok) - Number(b.ok) || b.weight - a.weight);
    return (
        <ul className="divide-y divide-carbon-100">
            {sorted.map((c) => (
                <li key={c.key} className="flex items-start gap-3 py-3 text-body-sm first:pt-0 last:pb-0">
                    <span className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full', c.ok ? 'bg-success-bg text-success' : 'bg-error-bg text-error')}>{c.ok ? <Tick size={12} aria-label={tr('Passed', 'سليم')} /> : <X size={12} aria-label={tr('To fix', 'يحتاج إصلاحًا')} />}</span>
                    <div className="min-w-0"><p className="font-medium text-carbon-900">{CHECKS[c.key] ? say(CHECKS[c.key].name) : c.key}</p>{!c.ok && CHECKS[c.key] && <p className="text-carbon-600">{say(CHECKS[c.key].fix)}</p>}{c.value && <p dir="auto" className="truncate text-xs text-carbon-500">{c.value}</p>}</div>
                </li>
            ))}
        </ul>
    );
}

export function UrlForm({ initial = '', submit, busy, onSubmit }: { initial?: string; submit: string; busy: boolean; onSubmit: (url: string) => void }) {
    const { tr } = useWords();
    const [url, setUrl] = useState(initial);
    return (
        <form className="flex flex-wrap gap-2" onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(url.trim()); }}>
            <input required dir="ltr" inputMode="url" autoComplete="url" value={url} onChange={(e) => setUrl(e.target.value)} aria-label={tr('Website address', 'عنوان الموقع')} placeholder="example.com" className={cn(inputClass, 'h-10 flex-1 basis-56 rtl:text-right')} />
            <Button type="submit" loading={busy}>{submit}</Button>
        </form>
    );
}

function Audit() {
    const { tr, moment, lang } = useWords();
    const { data, error, reload } = useApi<Row>('/api/website/audits');
    const { busy, run } = useRun();
    const [picked, setPicked] = useState<string | null>(null);
    const audits: Row[] = data?.audits ?? [];
    const audit = audits.find((a) => a.id === picked) ?? audits[0];
    return (
        <div className="space-y-5">
            <Panel title={tr('Check a website', 'افحص موقعًا')} sub={tr('Reads the page the way a search engine does.', 'يقرأ الصفحة كما يقرؤها محرك البحث.')}>
                <UrlForm submit={tr('Check', 'افحص')} busy={busy === 'audit'} onSubmit={(url) => void run('audit', () => post('/api/website/audit', { url, language: lang })).then((r) => { if (r) { setPicked(r.id); reload(); } })} />
            </Panel>
            {!data ? <Loading error={error} reload={reload} /> : !audit ? <Empty icon={<Globe size={20} />} text={tr('Write your website address above to get its score and what to fix first.', 'اكتب عنوان موقعك بالأعلى لتعرف درجته وما يجب إصلاحه أولًا.')} /> : (
                <SiteScene key={audit.id} audit={audit} texts={CHECKS}>
                <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                    <Panel className="lg:col-span-2" title={tr('What we found', 'نتيجة الفحص')} sub={<span dir="ltr">{audit.url}</span>}><Checks checks={audit.checks} /></Panel>
                    <div className="space-y-5">
                        <Panel title={tr('Score', 'الدرجة')}>
                            <p className="font-display text-4xl font-bold tabular-nums">{audit.score}<span className="text-body font-medium text-carbon-500"> / 100</span></p>
                            <p className="mt-2 text-body-sm text-carbon-600">{tr('Search', 'محركات البحث')} <b className="tabular-nums">{audit.seo_score}</b> · {tr('Local', 'البحث المحلي')} <b className="tabular-nums">{audit.local_score}</b></p>
                        </Panel>
                        {audit.profile && (
                            <Panel title={tr('The business', 'النشاط')} bodyClassName="space-y-3 p-5 text-body-sm">
                                <p dir="auto">{audit.profile.business}</p>
                                {audit.profile.category && <Badge>{audit.profile.category}</Badge>}
                                {audit.profile.improvements.length > 0 && <div><h3 className="font-semibold">{tr('Improve next', 'حسّن بعد ذلك')}</h3><ol dir="auto" className="mt-1 list-decimal space-y-1 ps-5 text-carbon-700">{audit.profile.improvements.map((s: string, i: number) => <li key={i}>{s}</li>)}</ol></div>}
                            </Panel>
                        )}
                        {audits.length > 1 && (
                            <Panel title={tr('Earlier checks', 'فحوصات سابقة')}>
                                <ul className="space-y-1">{audits.map((a) => <li key={a.id}><button type="button" onClick={() => setPicked(a.id)} className={cn('flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-start text-body-sm hover:bg-carbon-50', a.id === audit.id && 'bg-carbon-100')}><span className="min-w-0"><span dir="ltr" className="block truncate">{new URL(a.url).host}</span><span className="text-xs text-carbon-500">{moment(a.created_at)}</span></span><b className="tabular-nums">{a.score}</b></button></li>)}</ul>
                            </Panel>
                        )}
                    </div>
                </div>
                </SiteScene>
            )}
        </div>
    );
}

function Editor({ row, onBack }: { row: Row; onBack: () => void }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const [title, setTitle] = useState<string>(row.title);
    const [content, setContent] = useState<Row>(row.content);
    const [published, setPublished] = useState<boolean>(row.published);
    const set = (part: Row) => setContent((c) => ({ ...c, ...part }));
    const section = (i: number, part: Row) => set({ sections: content.sections.map((s: Row, n: number) => (n === i ? { ...s, ...part } : s)) });
    const save = (next = published) =>
        void run(next === published ? 'save' : 'publish', () => patch(`/api/records/pages/${row.id}`, {
            title, published: next,
            content: { tagline: content.tagline, cta: content.cta, form: Boolean(content.form), language: content.language, description: content.description || null, color: content.color ?? null, products: Boolean(content.products), faq: (content.faq ?? []).filter((f: Row) => f.q.trim() && f.a.trim()), sections: content.sections.map((s: Row) => ({ heading: s.heading, body: s.body, items: (s.items ?? []).filter((x: string) => x.trim()) })) },
        }), tr('Saved.', 'تم الحفظ.')).then((r) => r && setPublished(next));
    const area = cn(inputClass, 'py-2 leading-relaxed');
    return (
        <>
            <Back onClick={onBack} />
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                <Panel className="lg:col-span-2" title={tr('Page text', 'نص الصفحة')} bodyClassName="space-y-5 p-5">
                    <label className="block space-y-1.5 text-sm font-medium">{tr('Title', 'العنوان')}<input dir="auto" value={title} onChange={(e) => setTitle(e.target.value)} className={cn(inputClass, 'h-10 font-normal')} /></label>
                    <label className="block space-y-1.5 text-sm font-medium">{tr('Line under the title', 'السطر تحت العنوان')}<TextArea dir="auto" rows={3} value={content.tagline ?? ''} onChange={(e) => set({ tagline: e.target.value })} className={cn(area, 'font-normal')} /></label>
                    {content.sections.map((s: Row, i: number) => (
                        <fieldset key={i} className="space-y-2 rounded-xl bg-carbon-50 p-4">
                            <legend className="sr-only">{tr('Section', 'قسم')} {i + 1}</legend>
                            <div className="flex gap-2"><input dir="auto" aria-label={tr('Section title', 'عنوان القسم')} value={s.heading} onChange={(e) => section(i, { heading: e.target.value })} className={cn(inputClass, 'h-10 font-semibold')} /><Button variant="ghost" className="px-2.5" aria-label={tr('Remove section', 'حذف القسم')} onClick={() => set({ sections: content.sections.filter((_: Row, n: number) => n !== i) })}><Trash2 size={16} /></Button></div>
                            <TextArea dir="auto" rows={3} aria-label={tr('Section text', 'نص القسم')} value={s.body ?? ''} onChange={(e) => section(i, { body: e.target.value })} className={area} />
                            <TextArea dir="auto" rows={Math.max(2, s.items?.length ?? 0)} aria-label={tr('List, one per line', 'قائمة، عنصر في كل سطر')} placeholder={tr('List, one per line', 'قائمة، عنصر في كل سطر')} value={(s.items ?? []).join('\n')} onChange={(e) => section(i, { items: e.target.value.split('\n') })} className={area} />
                        </fieldset>
                    ))}
                    <Button variant="secondary" size="sm" onClick={() => set({ sections: [...content.sections, { heading: tr('New section', 'قسم جديد'), body: '', items: [] }] })}><Plus size={14} />{tr('Add a section', 'إضافة قسم')}</Button>
                    <PageExtras content={content} set={set} />
                    <label className="flex items-center gap-2.5 text-sm font-medium"><Check type="checkbox" checked={Boolean(content.form)} onChange={(e) => set({ form: e.target.checked })} />{tr('Contact form (answers become leads in Sales)', 'نموذج تواصل (الردود تصبح عملاء محتملين في المبيعات)')}</label>
                    {content.form && <label className="block space-y-1.5 text-sm font-medium">{tr('Button text', 'نص الزر')}<input dir="auto" value={content.cta ?? ''} onChange={(e) => set({ cta: e.target.value })} className={cn(inputClass, 'h-10 font-normal')} /></label>}
                </Panel>
                <div className="space-y-5">
                <Panel title={published ? tr('Published', 'منشورة') : tr('Not published', 'غير منشورة')} bodyClassName="space-y-3 p-5">
                    {published && <><ShareLink path={`/s/${row.slug}`} /><a href={`/s/${row.slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-body-sm font-medium underline underline-offset-2">{tr('Open the page', 'فتح الصفحة')}<ExternalLink size={14} /></a></>}
                    <Button className="w-full" loading={busy === 'save'} onClick={() => save()}>{tr('Save', 'حفظ')}</Button>
                    <Button className="w-full" variant="secondary" loading={busy === 'publish'} onClick={() => void (published ? askFirst({ title: tr('Take the page down?', 'إيقاف نشر الصفحة؟'), text: tr('Its link stops working for visitors. The text stays here, and you can publish it again.', 'سيتوقف رابطها عن العمل للزوار. يبقى النص هنا ويمكنك نشره من جديد.'), action: tr('Take it down', 'إيقاف النشر') }) : askFirst({ title: tr('Publish the page?', 'نشر الصفحة؟'), text: tr('Anybody with its link can read it, with the changes you have on screen.', 'سيتمكن كل من لديه الرابط من قراءتها بالتعديلات الظاهرة أمامك.'), action: tr('Publish', 'نشر'), calm: true })).then((yes) => (yes ? save(!published) : undefined))}>{published ? tr('Take it down', 'إيقاف النشر') : tr('Publish', 'نشر')}</Button>
                    <Button className="w-full" variant="ghost" loading={busy === 'convert'} onClick={() => void run('convert', () => post(`/api/website/pages/${row.id}/convert`)).then((r) => { if (r) window.location.assign(`/website?site=${r.id}#build`); })}>{tr('Open it in the site builder', 'افتحها في باني المواقع')}</Button>
                    <p className="text-xs text-carbon-500">{tr('The page stays as it is. Once the site is published, this address opens the site.', 'تبقى الصفحة كما هي، وبعد نشر الموقع يفتح هذا العنوان الموقع.')}</p>
                </Panel>
                <PageStats id={row.id} />
                </div>
            </div>
        </>
    );
}

function Pages() {
    const { tr, num, lang } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const [open, setOpen] = useState<Row | null>(null);
    if (open) return <Editor row={open} onBack={() => setOpen(null)} />;
    const write = () =>
        dialogs.form(tr('Create a page', 'إنشاء صفحة'), {
            fields: [{ name: 'brief', label: ['Describe the business and what the page is for', 'صف نشاطك والهدف من الصفحة'], type: 'textarea', rows: 6, required: true, hint: ['Your catalog and business description are read too. You can change every word after.', 'يُقرأ الكتالوج ووصف نشاطك أيضًا، ويمكنك تعديل كل كلمة بعد ذلك.'] }],
            submit: tr('Write the page', 'اكتب الصفحة'), save: (body) => post('/api/website/pages', { ...body, language: lang }), onDone: setOpen,
        });
    return (
        <Records
            resource="pages" fields={[]} write={admin} onOpen={admin ? setOpen : undefined}
            toolbar={() => admin && <Button onClick={write}><Sparkles size={16} />{tr('Create a page', 'إنشاء صفحة')}</Button>}
            scene={{
                id: 'pages', label: ['your pages, and what each one brought', 'صفحاتك وما جلبته كل واحدة'], eyebrow: ['Page', 'الصفحة'],
                item: (r) => ({ id: r.id, title: r.title, value: tr(`${num(r.leads)} leads`, `العملاء: ${num(r.leads)}`), status: tr(`${num(r.views)} views`, `المشاهدات: ${num(r.views)}`), tone: 'neutral', facts: [[tr('Address', 'العنوان'), <bdi key="a" dir="ltr">/s/{r.slug}</bdi>]], open: tr('Change this page', 'تعديل هذه الصفحة') }),
                draw: ({ items, rows, picked, onPick }) => <Track picked={picked} onPick={onPick} none={tr('None here.', 'لا شيء هنا.')} stops={[{ id: 'draft', title: tr('Being written', 'قيد الكتابة'), items: items.filter((_, i) => !rows[i].published) }, { id: 'live', title: tr('Open to everybody', 'متاحة للجميع'), items: items.filter((_, i) => rows[i].published) }]} />,
            }}
            empty={['No pages yet. Describe your business and get a page with a contact form; every answer becomes a lead.', 'لا توجد صفحات بعد. صف نشاطك لتحصل على صفحة بها نموذج تواصل، وكل رد يصبح عميلًا محتملًا.']}
            columns={[
                { key: 'title', label: ['Page', 'الصفحة'] },
                { key: 'published', label: ['Status', 'الحالة'], render: (r) => <Badge tone={r.published ? 'good' : 'neutral'}>{r.published ? tr('Published', 'منشورة') : tr('Draft', 'مسودة')}</Badge> },
                { key: 'views', label: ['Views', 'المشاهدات'], end: true, render: (r) => num(r.views) },
                { key: 'leads', label: ['Leads', 'العملاء'], end: true, render: (r) => num(r.leads) },
            ]}
            actions={(r, reload) => admin && <Button size="sm" variant="ghost" className="px-2" loading={busy === r.id} aria-label={`${tr('Copy', 'نسخ')} ${r.title}`} onClick={() => void run(r.id, () => post(`/api/website/pages/${r.id}/copy`), tr('A copy is ready.', 'النسخة جاهزة.')).then(reload)}><Copy size={15} /></Button>}
        />
    );
}

export default function Website() {
    return (
        <Section module="website" tabs={[{ key: 'check', label: ['Check my site', 'فحص الموقع'] }, { key: 'build', label: ['Site builder', 'باني المواقع'] }, { key: 'pages', label: ['My pages', 'صفحاتي'] }, { key: 'domains', label: ['Domains', 'الدومينات'] }, { key: 'visitors', label: ['Visitors', 'الزوار'] }, { key: 'watch', label: ['Watching', 'المراقبة'] }]}>
            {(tab) => (tab === 'build' ? <Build /> : tab === 'pages' ? <Pages /> : tab === 'domains' ? <Domains /> : tab === 'visitors' ? <Visitors /> : tab === 'watch' ? <Watch /> : <Audit />)}
        </Section>
    );
}
