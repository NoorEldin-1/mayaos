'use client';

import { Select } from '@components/Controls';
import { Check, ListChecks, Play, RotateCcw, ScanSearch, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Bars, inputClass, Option, post, Row, Tone, useDialogs, useRun, useWords, Words } from '../kit';

export const google = (action: string, input: object = {}): Promise<Row> => post('/api/app/google-scoring/run', { action, input }) as Promise<Row>;

export const PROFILE: Record<string, Words> = {
    business_name: ['The real name of the business', 'الاسم الحقيقي للنشاط'], address: ['Address', 'العنوان'], phone: ['Phone number', 'رقم الهاتف'], hours: ['Opening hours are correct', 'مواعيد العمل صحيحة'], categories: ['The right main category', 'الفئة الرئيسية صحيحة'],
    description: ['Business description', 'وصف النشاط'], photos: ['10 photos or more', '10 صور أو أكثر'], services: ['Products or services are listed', 'المنتجات أو الخدمات مضافة'], posts_frequency: ['A post in the last month', 'منشور خلال آخر شهر'],
    qa_responsiveness: ['Questions of customers are answered', 'تم الرد على أسئلة العملاء'], claimed: ['I own the profile on Google', 'الملف التجاري مُثبت باسمي'], website: ['Website link', 'رابط الموقع'],
    // Scores from before there were ten items.
    category: ['The right main category', 'الفئة الرئيسية صحيحة'], posts: ['A post in the last month', 'منشور خلال آخر شهر'],
};
const PILLARS: readonly Option[] = [['reviews', ['Reviews', 'التقييمات']], ['website_seo', ['Website', 'الموقع']], ['gbp', ['Business Profile', 'الملف التجاري']], ['local_seo', ['Local search', 'البحث المحلي']], ['general', ['General', 'عام']]];
export const LEVELS: readonly Option[] = [['critical', ['Urgent', 'عاجل']], ['high', ['High', 'مرتفع']], ['medium', ['Medium', 'متوسط']], ['low', ['Low', 'منخفض']]];
export const LEVEL: Record<string, Tone> = { critical: 'bad', high: 'bad', medium: 'warn', low: 'neutral' };
const EFFORTS: readonly Option[] = [['quick_win', ['Quick', 'سريعة']], ['moderate', ['Some work', 'جهد متوسط']], ['significant', ['A lot of work', 'جهد كبير']]];
const STATUSES: readonly Option[] = [['open', ['To do', 'مطلوبة']], ['completed', ['Done', 'منتهية']], ['dismissed', ['Left out', 'مستبعدة']]];
const ISSUES: Record<string, readonly [title: Words, text: Words]> = {
    low_rating: [['Low average rating', 'متوسط التقييم منخفض'], ['The average on Google is below 4 stars.', 'المتوسط على جوجل أقل من 4 نجوم.']],
    few_reviews: [['Too few reviews', 'عدد التقييمات قليل'], ['Fewer than 20 Google reviews were collected.', 'تم جمع أقل من 20 تقييمًا من جوجل.']],
    low_response: [['Few reviews are answered', 'الردود على التقييمات قليلة'], ['Less than half of the reviews have an answer.', 'أقل من نصف التقييمات عليها رد.']],
    weak_seo: [['Weak website', 'الموقع ضعيف'], ['The score of the website is below 50, or it was not measured yet.', 'درجة الموقع أقل من 50، أو لم يُقَس بعد.']],
    nap: [['Name, address or phone is missing', 'الاسم أو العنوان أو الهاتف ناقص'], ['Complete them in the business details.', 'أكملها في بيانات النشاط.']],
};

/** What the AI suggests, and what became of it. */
export function Boost({ tasks, reload }: { tasks: Row[]; reload: () => void }) {
    const { tr, label, lang } = useWords();
    const { busy, run, notice } = useRun();
    const [shown, setShown] = useState('open');
    const rows = tasks.filter((t) => (shown === 'open' ? t.status === 'open' || t.status === 'in_progress' : t.status === shown));
    const suggest = () =>
        void run('suggest', () => google('generate_tasks', { language: lang })).then((r) => {
            if (!r) return;
            if (r.ai_failure) notice(tr('The AI did not answer. Try again in a minute.', 'لم يرد الذكاء الاصطناعي. حاول مرة أخرى بعد دقيقة.'), false);
            else notice(r.created ? tr(`${r.created} suggestions added.`, `أُضيف ${r.created} اقتراح.`) : tr('Nothing new to suggest.', 'لا توجد اقتراحات جديدة.'));
            setShown('open');
            reload();
        });
    const move = (t: Row, status: string) => void run(t.task_id + status, () => google('update_task', { task_id: t.task_id, status }), tr('Saved.', 'تم الحفظ.')).then((r) => r && reload());
    const press = (t: Row, status: string, icon: React.ReactNode, text: string) => <Button size="sm" variant="secondary" aria-label={`${text}: ${t.title}`} loading={busy === t.task_id + status} disabled={busy !== null} onClick={() => move(t, status)}>{icon}{text}</Button>;
    return (
        <Panel title={tr('Boost your score', 'ارفع درجتك')} sub={tr('Suggestions of the AI about your weakest parts. The points are its estimate, not a promise.', 'اقتراحات الذكاء الاصطناعي لأضعف الأجزاء عندك. النقاط تقدير منه وليست وعدًا.')} action={<Button size="sm" loading={busy === 'suggest'} disabled={busy !== null} onClick={suggest}><Sparkles size={14} />{tr('Suggest tasks', 'اقترح مهام')}</Button>}>
            {tasks.length > 0 && <Select aria-label={tr('Show', 'عرض')} value={shown} onChange={(e) => setShown(e.target.value)} className={cn(inputClass, 'mb-4 h-9 w-auto')}>{STATUSES.map(([key]) => <option key={key} value={key}>{label(STATUSES, key)}</option>)}</Select>}
            {!rows.length ? <p className="text-body-sm text-carbon-500">{tasks.length ? tr('Nothing here.', 'لا يوجد شيء هنا.') : tr('No suggestions yet.', 'لا توجد اقتراحات بعد.')}</p> : (
                <ul className="divide-y divide-carbon-100">
                    {rows.map((t) => (
                        <li key={t.task_id} className="py-4 first:pt-0 last:pb-0">
                            <div className="flex flex-wrap items-center gap-2"><b dir="auto" className="min-w-0 text-body-sm [overflow-wrap:anywhere]">{t.title}</b><Badge tone={LEVEL[t.priority]}>{label(LEVELS, t.priority)}</Badge>{t.status === 'in_progress' && <Badge tone="good">{tr('Started', 'بدأت')}</Badge>}</div>
                            {t.description && <p dir="auto" className="mt-1.5 text-pretty text-body-sm text-carbon-700 [overflow-wrap:anywhere]">{t.description}</p>}
                            <p className="mt-1.5 text-xs text-carbon-500">{[label(PILLARS, t.category), t.effort && label(EFFORTS, t.effort)].filter(Boolean).join(' · ')}{t.impact_estimate && <> · <bdi dir="auto">{t.impact_estimate}</bdi></>}</p>
                            <div className="mt-3 flex flex-wrap gap-2">
                                {t.status === 'open' && press(t, 'in_progress', <Play size={14} />, tr('Start', 'ابدأ'))}
                                {shown === 'open' ? <>{press(t, 'completed', <Check size={14} />, tr('Done', 'تمت'))}{press(t, 'dismissed', <X size={14} />, tr('Leave out', 'استبعاد'))}</> : press(t, 'open', <RotateCcw size={14} />, tr('Bring back', 'إعادة'))}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    );
}

/** What is missing by fixed rules, without the AI. */
export function Gaps({ audit, reload }: { audit: Row | null; reload: () => void }) {
    const { tr, say, label, moment } = useWords();
    const { busy, run } = useRun();
    const [type, setType] = useState('full');
    return (
        <Panel title={tr('Check for gaps', 'فحص النواقص')} sub={audit ? tr(`Last check: ${moment(audit.created_at)}`, `آخر فحص: ${moment(audit.created_at)}`) : undefined}>
            <div className="flex flex-wrap gap-2">
                <Select aria-label={tr('What to check', 'ما يُفحص')} value={type} onChange={(e) => setType(e.target.value)} className={cn(inputClass, 'h-10 min-w-0 flex-1 basis-40')}>
                    <option value="full">{tr('Everything', 'كل شيء')}</option>
                    {PILLARS.slice(0, 4).map(([key]) => <option key={key} value={key}>{label(PILLARS, key)}</option>)}
                </Select>
                <Button variant="secondary" loading={busy === 'audit'} onClick={() => void run('audit', () => google('run_audit', { audit_type: type })).then((r) => r && reload())}><ScanSearch size={14} />{tr('Check now', 'افحص الآن')}</Button>
            </div>
            {audit && (audit.issues.length ? (
                <ul className="mt-4 space-y-3">
                    {audit.issues.map((i: Row) => {
                        const item = i.key.startsWith('item:') ? PROFILE[i.key.slice(5)] : null;
                        const known = ISSUES[i.key];
                        return (
                            <li key={i.key} className="text-body-sm">
                                <span className="flex flex-wrap items-center gap-2"><span className="font-medium">{item ? `${tr('Not on your profile', 'ناقص في ملفك')}: ${say(item)}` : known ? say(known[0]) : i.title}</span><Badge tone={LEVEL[i.severity]}>{label(LEVELS, i.severity)}</Badge></span>
                                {!item && <span className="mt-0.5 block text-carbon-600">{known ? say(known[1]) : i.description}</span>}
                            </li>
                        );
                    })}
                </ul>
            ) : <p className="mt-4 text-body-sm text-carbon-600">{tr('No gaps were found.', 'لم نجد نواقص.')}</p>)}
        </Panel>
    );
}

export function Stars({ stars }: { stars: Row }) {
    const { tr, num } = useWords();
    return (
        <Panel title={tr('Google reviews', 'تقييمات جوجل')} sub={stars.total_count ? tr(`${num(stars.overall_rating, 1)} stars from ${num(stars.total_count)} reviews`, `${num(stars.overall_rating, 1)} نجوم من ${num(stars.total_count)} تقييم`) : undefined}>
            <Bars empty={tr('No Google reviews were added yet.', 'لم تُضف تقييمات من جوجل بعد.')} rows={stars.total_count ? [5, 4, 3, 2, 1].map((n) => ({ name: tr(`${n} stars`, `${n} نجوم`), value: stars.distribution[n], text: num(stars.distribution[n]) })) : []} />
        </Panel>
    );
}

/** What the local part and the weights are counted from. */
export function Details({ profile, reload }: { profile: Row; reload: () => void }) {
    const { tr, num } = useWords();
    const dialogs = useDialogs();
    const { notice } = useRun();
    const { local_seo_config: local, scoring_weights: weights } = profile;
    const edit = () =>
        dialogs.form(tr('Business details', 'بيانات النشاط'), {
            fields: [
                { name: 'business_name', label: ['Name on Google', 'الاسم على جوجل'] }, { name: 'business_address', label: ['Full address', 'العنوان الكامل'] },
                { name: 'business_phone', label: ['Phone of the business', 'هاتف النشاط'], type: 'tel', half: true }, { name: 'business_category', label: ['Category', 'الفئة'], half: true },
                { name: 'google_place_id', label: ['Google place ID', 'معرّف المكان على جوجل'], hint: ['Google’s “Place ID Finder” shows it.', 'تجده في أداة Place ID Finder من جوجل.'] },
                { name: 'keywords', label: ['Words people search for', 'كلمات يبحث بها الناس'], type: 'textarea', rows: 2, hint: ['One on each line, or with commas between them.', 'كلمة في كل سطر، أو افصل بينها بفاصلة.'] },
                { name: 'citations', label: ['Other sites that list the business', 'مواقع أخرى تذكر النشاط'], type: 'number', step: '1', hint: ['How many directories and maps show it. 10 are enough.', 'عدد الأدلة والخرائط التي تعرضه. يكفي 10.'] },
                { name: 'reviews', label: ['Weight of reviews', 'وزن التقييمات'], type: 'number', half: true }, { name: 'website_seo', label: ['Weight of the website', 'وزن الموقع'], type: 'number', half: true },
                { name: 'gbp', label: ['Weight of the profile', 'وزن الملف التجاري'], type: 'number', half: true }, { name: 'local_seo', label: ['Weight of local search', 'وزن البحث المحلي'], type: 'number', half: true },
            ],
            keepEmpty: true,
            initial: { ...profile, keywords: (local?.target_keywords ?? []).join('\n'), citations: local?.citations_count ?? 0, ...weights },
            save: ({ keywords, citations, reviews, website_seo, gbp, local_seo, ...about }: Row) =>
                google('setup_profile', {
                    ...Object.fromEntries(['business_name', 'business_address', 'business_phone', 'business_category', 'google_place_id'].map((k) => [k, about[k] || null])),
                    local_seo_config: { target_keywords: String(keywords ?? '').split(/[\n,،]+/).map((k) => k.trim()).filter(Boolean), citations_count: Number(citations) || 0 },
                    scoring_weights: { reviews: Number(reviews) || 0, website_seo: Number(website_seo) || 0, gbp: Number(gbp) || 0, local_seo: Number(local_seo) || 0 },
                }),
            onDone: () => { notice(tr('Saved. Count the score again to see the difference.', 'تم الحفظ. احسب الدرجة من جديد لترى الفرق.')); reload(); },
        });
    const line = (name: string, value: string | null | undefined) => <div className="flex justify-between gap-3"><dt className="shrink-0 text-carbon-500">{name}</dt><dd dir="auto" className="min-w-0 text-end [overflow-wrap:anywhere]">{value || '—'}</dd></div>;
    return (
        <Panel title={tr('Business details', 'بيانات النشاط')} action={<Button size="sm" variant="secondary" onClick={edit}><ListChecks size={14} />{tr('Edit details', 'تعديل البيانات')}</Button>}>
            <dl className="space-y-2 text-body-sm">
                {line(tr('Name', 'الاسم'), profile.business_name)}{line(tr('Address', 'العنوان'), profile.business_address)}{line(tr('Phone', 'الهاتف'), profile.business_phone)}{line(tr('Google place', 'المكان على جوجل'), profile.google_place_id)}
                {line(tr('Search words', 'كلمات البحث'), (local?.target_keywords ?? []).join('، '))}{line(tr('Other sites', 'مواقع أخرى'), num(local?.citations_count ?? 0))}
            </dl>
        </Panel>
    );
}
