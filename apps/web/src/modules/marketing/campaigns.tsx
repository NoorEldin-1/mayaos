'use client';

import { Check } from '@components/Controls';
import axios from 'axios';
import { Megaphone, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { useOnScreen } from '@stores/useOnScreen';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { Back, Badge, Empty, Field, Loading, Option, patch, post, Row, ShareLink, Tone, useApi, useDialogs, useRun, useWords } from '../kit';
import { CONTACT_STATUS } from '../shared';
import { Metrics, STATE_TONE, STATES } from './content';

const GOALS: readonly Option[] = [
    ['awareness', ['Awareness (reach)', 'انتشار (وصول)']], ['engagement', ['Engagement', 'تفاعل']], ['traffic', ['Visits to a page', 'زيارات لصفحة']], ['leads', ['New customers', 'عملاء جدد']], ['sales', ['Sales', 'مبيعات']],
];
export const STATUS: readonly Option[] = [['planned', ['Planned', 'مخطط لها']], ['active', ['Running', 'جارية']], ['done', ['Finished', 'انتهت']]];
const TONE: Record<string, Tone> = { planned: 'neutral', active: 'good', done: 'info' };
const FIELDS: Field[] = [
    { name: 'name', label: ['Name', 'الاسم'], required: true },
    { name: 'goal', label: ['Goal', 'الهدف'], type: 'select', options: GOALS, half: true },
    { name: 'target', label: ['Target number', 'الرقم المستهدف'], type: 'number', half: true, hint: ['Counted from the real results.', 'يُحسب من النتائج الفعلية.'] },
    { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: STATUS, half: true },
    { name: 'budget', label: ['Budget', 'الميزانية'], type: 'number', half: true },
    { name: 'starts_on', label: ['Starts on', 'تبدأ في'], type: 'date', half: true },
    { name: 'ends_on', label: ['Ends on', 'تنتهي في'], type: 'date', half: true },
    { name: 'landing_url', label: ['Page the campaign sends people to', 'الصفحة التي ترسل الحملة الناس إليها'], type: 'url', hint: ['You get a short link that counts visits. People who fill in the form of your MayaOS website count as customers of the campaign.', 'تحصل على رابط قصير يعد الزيارات. من يملأ نموذج موقعك على MayaOS يُحسب عميلًا من الحملة.'] },
    { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea' },
];

function Progress({ c, currency }: { c: Row; currency: string }) {
    const { tr, num, money, label } = useWords();
    const show = (n: number) => (c.goal === 'sales' ? money(n, currency) : num(n));
    const share = c.target > 0 ? Math.min(100, Math.round((c.reached / c.target) * 100)) : null;
    return (
        <div className="space-y-1.5">
            <p className="flex flex-wrap justify-between gap-x-3 text-xs text-carbon-600"><span>{label(GOALS, c.goal)}</span><span className="tabular-nums">{share === null ? show(c.reached) : tr(`${show(c.reached)} of ${show(c.target)}`, `${show(c.reached)} من ${show(c.target)}`)}</span></p>
            {share !== null && <div role="progressbar" aria-label={tr('Progress to the target', 'التقدم نحو الهدف')} aria-valuenow={share} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-carbon-100"><div className="h-full bg-carbon-800" style={{ width: `${share}%` }} /></div>}
        </div>
    );
}

function AdsPicker({ campaign, onDone }: { campaign: Row; onDone: () => void }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const [ids, setIds] = useState<string[]>(campaign.ads.filter((a: Row) => a.campaign_id).map((a: Row) => a.id));
    return (
        <div className="space-y-5">
            <fieldset className="max-h-72 space-y-1 overflow-y-auto"><legend className="mb-2 text-body-sm text-carbon-600">{tr('Choose the ad campaigns that belong here.', 'اختر الحملات الإعلانية التابعة لهذه الحملة.')}</legend>
                {campaign.ads.map((a: Row) => <label key={a.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-carbon-50"><Check type="checkbox" checked={ids.includes(a.id)} onChange={() => setIds((s) => (s.includes(a.id) ? s.filter((x) => x !== a.id) : [...s, a.id]))} /><bdi className="min-w-0 truncate">{a.name}</bdi><span className="ms-auto text-xs text-carbon-500">{a.provider}</span></label>)}
            </fieldset>
            <div className="flex justify-end"><Button loading={busy === 'ads'} onClick={() => void run('ads', () => axios.put(`/api/marketing/campaigns/${campaign.id}/ads`, { ids })).then((r) => r && onDone())}>{tr('Save', 'حفظ')}</Button></div>
        </div>
    );
}

function Campaign({ id, onBack }: { id: string; onBack: () => void }) {
    const { tr, num, money, label, day } = useWords();
    const dialogs = useDialogs();
    const { data: c, error, reload } = useApi<Row>(`/api/marketing/campaigns/${id}`);
    useOnScreen('campaign', id, c?.name);
    if (!c) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const mine = c.ads.filter((a: Row) => a.campaign_id);
    const none = <p className="text-body-sm text-carbon-500">{tr('Nothing yet.', 'لا يوجد شيء بعد.')}</p>;
    return (
        <div className="space-y-5">
            <Back onClick={onBack} />
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><h2 dir="auto" className="text-xl font-bold">{c.name}</h2><p className="mt-1 flex flex-wrap items-center gap-2 text-body-sm text-carbon-500"><Badge tone={TONE[c.status]}>{label(STATUS, c.status)}</Badge>{(c.starts_on || c.ends_on) && <span>{day(c.starts_on)} – {day(c.ends_on)}</span>}{c.budget != null && <span>{tr('Budget', 'الميزانية')}: {money(c.budget, c.currency)}</span>}</p></div>
                <div className="flex gap-1">
                    <Button variant="secondary" size="sm" onClick={() => dialogs.form(tr('Edit', 'تعديل'), { fields: FIELDS, initial: c, keepEmpty: true, save: (body) => patch(`/api/records/campaigns/${id}`, body), onDone: reload })}><Pencil size={14} />{tr('Edit', 'تعديل')}</Button>
                    <Button variant="ghost" size="sm" className="px-2" aria-label={tr('Delete', 'حذف')} onClick={() => dialogs.remove(`/api/records/campaigns/${id}`, c.name, onBack)}><Trash2 size={15} /></Button>
                </div>
            </div>
            <Panel><Progress c={c} currency={c.currency} /></Panel>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard accent="neutral" label={tr('Reach', 'الوصول')} value={num(c.numbers.reach)} hint={tr(`${num(c.numbers.posts)} posts published`, `${num(c.numbers.posts)} منشور`)} />
                <KpiCard accent="neutral" label={tr('Engagement', 'التفاعل')} value={num(c.numbers.engagement)} />
                <KpiCard accent="neutral" label={tr('Visits', 'الزيارات')} value={num(c.visits)} hint={tr('Through the short link', 'من الرابط القصير')} />
                <KpiCard accent="neutral" label={tr('Customers', 'العملاء')} value={num(c.leads)} hint={c.won_deals ? tr(`${money(c.won, c.currency)} won`, `مبيعات بقيمة ${money(c.won, c.currency)}`) : undefined} />
            </div>
            <Panel title={tr('Short link', 'الرابط القصير')} sub={tr('Use it in your posts, ads and emails.', 'استخدمه في منشوراتك وإعلاناتك ورسائلك.')}>
                {c.landing_url ? <ShareLink path={`/go/${c.code}`} /> : <p className="text-body-sm text-carbon-500">{tr('Edit the campaign and add the page it sends people to.', 'عدّل الحملة وأضف الصفحة التي ترسل الناس إليها.')}</p>}
            </Panel>
            <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
                <Panel title={tr('Posts', 'المنشورات')} sub={tr('Add posts from the Content tab.', 'أضف المنشورات من تبويب المحتوى.')}>
                    {c.posts.length ? <ul className="space-y-4">{c.posts.map((p: Row) => <li key={p.id} className="space-y-1"><Link href={`/posts/${p.id}`} className="block"><span dir="auto" className="line-clamp-2 text-body-sm hover:underline">{p.content || '—'}</span></Link><p className="flex flex-wrap items-center gap-2 text-xs text-carbon-500"><Badge tone={STATE_TONE[p.state]}>{label(STATES, p.state)}</Badge><bdi>{p.integration?.name}</bdi></p><Metrics metric={p.metric} /></li>)}</ul> : none}
                </Panel>
                <div className="space-y-5">
                    <Panel title={tr('Ads', 'الإعلانات')} action={c.ads.length > 0 && <Button size="sm" variant="secondary" onClick={() => dialogs.open(tr('Ads of the campaign', 'إعلانات الحملة'), <AdsPicker campaign={c} onDone={() => { dialogs.close(); reload(); }} />)}>{tr('Choose', 'اختيار')}</Button>}>
                        {mine.length ? <ul className="space-y-2">{mine.map((a: Row) => <li key={a.id} className="flex justify-between gap-3 text-body-sm"><bdi className="min-w-0 truncate">{a.name}</bdi><Badge>{a.effective_status ?? a.status}</Badge></li>)}</ul> : none}
                    </Panel>
                    <Panel title={tr('Emails', 'الرسائل البريدية')} sub={c.emails_sent ? tr(`${num(c.emails_sent)} sent, ${num(c.emails_clicked)} clicked`, `${num(c.emails_sent)} أُرسلت، ${num(c.emails_clicked)} نقروا`) : undefined}>
                        {c.emails.length ? <ul className="space-y-2">{c.emails.map((e: Row) => <li key={e.id} dir="auto" className="truncate text-body-sm">{e.name}</li>)}</ul> : none}
                    </Panel>
                    <Panel title={tr('Customers it brought', 'العملاء الذين جاؤوا منها')}>
                        {c.contacts.length ? <ul className="space-y-2">{c.contacts.map((p: Row) => <li key={p.id} className="flex justify-between gap-3 text-body-sm"><bdi className="min-w-0 truncate">{p.name}</bdi><Badge>{label(CONTACT_STATUS, p.status)}</Badge></li>)}</ul> : none}
                    </Panel>
                </div>
            </div>
        </div>
    );
}

export default function Campaigns() {
    const { tr, label, day } = useWords();
    const dialogs = useDialogs();
    const [open, setOpen] = useState<string | null>(null);
    const { data, error, reload } = useApi<Row>('/api/marketing/campaigns');
    if (open) return <Campaign id={open} onBack={() => { setOpen(null); reload(); }} />;
    const add = <Button onClick={() => dialogs.form(tr('New campaign', 'حملة جديدة'), { fields: FIELDS, save: (body) => post('/api/records/campaigns', body), onDone: (r) => setOpen(r.id) })}><Plus size={16} />{tr('New campaign', 'حملة جديدة')}</Button>;
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.campaigns.length) return <Empty icon={<Megaphone size={20} />} text={tr('A campaign groups posts, ads and emails under one goal, and shows what they achieved together.', 'الحملة تجمع المنشورات والإعلانات والرسائل تحت هدف واحد، وتوضح ما حققته معًا.')} action={add} />;
    return (
        <div className="space-y-4">
            <div className="flex justify-end">{add}</div>
            <ul className="grid gap-4 md:grid-cols-2 [&>*]:min-w-0">
                {data.campaigns.map((c: Row) => (
                    <li key={c.id}>
                        <button type="button" onClick={() => setOpen(c.id)} className="block h-full w-full space-y-4 rounded-2xl border border-carbon-200 bg-card p-5 text-start transition-colors hover:border-carbon-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
                            <span className="flex items-start justify-between gap-3"><span dir="auto" className="min-w-0 font-semibold">{c.name}</span><Badge tone={TONE[c.status]}>{label(STATUS, c.status)}</Badge></span>
                            <Progress c={c} currency={data.currency} />
                            <span className="flex flex-wrap gap-x-4 text-xs text-carbon-500"><span>{tr(`${c.numbers.posts + c.planned} posts`, `${c.numbers.posts + c.planned} منشور`)}</span><span>{tr(`${c.ads_count} ads`, `${c.ads_count} إعلان`)}</span>{c.ends_on && <span>{tr('Ends', 'تنتهي')} {day(c.ends_on)}</span>}</span>
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}
