'use client';

import axios from 'axios';
import { AlertTriangle, CalendarCheck2, CalendarDays, CalendarPlus, ChevronDown, FileText, ImageIcon, Images, Layers, Pencil, Plus, Send, Sparkles, Trash2 } from 'lucide-react';
import { ReactNode, useEffect, useId, useState } from 'react';
import StrategyPanel from '@components/Strategy/StrategyPanel';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { addDay, CalItem, Calendar, dayAndTime, View } from '../calendar';
import { Back, Badge, Bars, Empty, inputClass, Loading, Option, Row, Tone, useApi, useDialogs, useRun, useWords, Words } from '../kit';
import { STATUS as CAMPAIGN_STATUS } from './campaigns';
import { Branding, Choice, marketing, PLATFORMS, POST_TYPES, why } from './compose';
import { EditDialog, STATE_TONE, STATES, Thumb } from './content';

type Area = 'overview' | 'plans' | 'upcoming' | 'library' | 'autopilot';
const AREAS: readonly [Area, Words][] = [['overview', ['Overview', 'نظرة عامة']], ['plans', ['Plans', 'الخطط']], ['upcoming', ['Upcoming', 'القادم']], ['library', ['Library', 'المكتبة']], ['autopilot', ['Autopilot', 'الطيار الآلي']]];
const GOALS: readonly Option[] = [
    ['brand_awareness', ['Brand awareness', 'التعريف بالعلامة']], ['lead_generation', ['New leads', 'عملاء محتملون']], ['product_launch', ['Product launch', 'إطلاق منتج']], ['engagement', ['Engagement', 'التفاعل']], ['sales', ['Sales', 'المبيعات']],
];
const SHOWN_GOALS: readonly Option[] = [
    ['AWARENESS', ['Awareness', 'انتشار']], ['TRAFFIC', ['Visits', 'زيارات']], ['ENGAGEMENT', ['Engagement', 'تفاعل']], ['LEADS', ['Leads', 'عملاء محتملون']], ['APP_PROMOTION', ['App installs', 'تثبيت التطبيق']], ['SALES', ['Sales', 'مبيعات']],
];
const FREQUENCY: readonly Option[] = [['daily', ['Every day', 'كل يوم']], ['3x_week', ['3 times a week', '3 مرات أسبوعيًا']], ['2x_week', ['Twice a week', 'مرتان أسبوعيًا']], ['weekly', ['Once a week', 'مرة أسبوعيًا']]];
const DURATION: readonly Option[] = [['1_week', ['1 week', 'أسبوع']], ['2_weeks', ['2 weeks', 'أسبوعان']], ['4_weeks', ['4 weeks', '4 أسابيع']]];
const TONES: readonly Option[] = [['', ['As the brand speaks', 'كما تتحدث العلامة']], ['Professional', ['Professional', 'مهني']], ['Casual', ['Casual', 'ودود']], ['Bold', ['Bold', 'جريء']], ['Educational', ['Educational', 'تعليمي']], ['Inspirational', ['Inspirational', 'ملهم']], ['Witty', ['Witty', 'خفيف الظل']]];
const PLAN_STATUS: readonly Option[] = [
    ['generating', ['Being made', 'قيد الإعداد']], ['draft', ['Outline', 'مخطط أولي']], ['partial', ['Partly ready', 'جاهزة جزئيًا']], ['ready', ['Ready', 'جاهزة']], ['scheduled', ['Scheduled', 'مجدولة']], ['failed', ['Did not work', 'لم تنجح']],
];
const PLAN_TONE: Record<string, Tone> = { generating: 'info', draft: 'neutral', partial: 'warn', ready: 'good', scheduled: 'good', failed: 'bad' };
const COUNT: Record<string, number> = { daily: 7, '3x_week': 3, '2x_week': 2, weekly: 1 };
const WEEKS: Record<string, number> = { '1_week': 1, '2_weeks': 2, '4_weeks': 4 };

const itemOf = (p: Row, timezone: string, kind: string, state: string, onOpen?: () => void): CalItem => {
    const [day, time] = dayAndTime(p.published_at, timezone);
    return { id: p.id, day, time, title: p.title ?? p.topic ?? p.content ?? '', kind, icon: p.post_type === 'carousel' ? Images : ImageIcon, edge: p.state === 'PUBLISHED' ? 'border-s-success' : p.state === 'ERROR' ? 'border-s-error' : p.state === 'QUEUE' ? 'border-s-carbon-800' : 'border-s-carbon-300', badges: [{ text: state, tone: STATE_TONE[p.state] }], onOpen };
};

function Progress({ plan }: { plan: Row }) {
    const { tr, num } = useWords();
    const share = plan.posts_target ? Math.round((plan.generated_count / plan.posts_target) * 100) : 0;
    return (
        <div className="space-y-1.5">
            <p className="text-xs tabular-nums text-carbon-600">{tr(`${num(plan.generated_count)} of ${num(plan.posts_target)} posts ready`, `${num(plan.generated_count)} من ${num(plan.posts_target)} منشورات جاهزة`)}</p>
            <div role="progressbar" aria-label={tr('Posts that are ready', 'المنشورات الجاهزة')} aria-valuenow={share} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-carbon-100"><div className="h-full bg-carbon-800 transition-[width] duration-300" style={{ width: `${share}%` }} /></div>
        </div>
    );
}

/* ── A new plan ───────────────────────────────────────────────────────── */

function Checks({ title, options, picked, onChange, hint }: { title: string; options: [string, string][]; picked: string[]; onChange: (p: string[]) => void; hint?: string }) {
    return (
        <fieldset className="min-w-0">
            <legend className="mb-1.5 text-sm font-medium text-carbon-800">{title}</legend>
            <div className="flex flex-wrap gap-2">
                {options.map(([id, name]) => (
                    <label key={id} className={cn('flex max-w-full cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-body-sm', picked.includes(id) ? 'border-carbon-900 text-carbon-900' : 'border-carbon-200 text-carbon-600')}>
                        <input type="checkbox" checked={picked.includes(id)} onChange={() => onChange(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])} className="size-4 shrink-0 accent-pulse-600" /><bdi className="min-w-0 truncate">{name}</bdi>
                    </label>
                ))}
            </div>
            {hint && <p className="mt-1.5 text-xs text-carbon-500">{hint}</p>}
        </fieldset>
    );
}

function Wizard({ info, onStarted }: { info: Row; onStarted: (id: string) => void }) {
    const { tr, label, num } = useWords();
    const { busy, run } = useRun();
    const ids = [useId(), useId()];
    const [form, setForm] = useState({ campaign_name: '', topic: '', objective: 'brand_awareness', frequency: '3x_week', duration: '2_weeks', tone: '', visual_style: '' });
    const [platforms, setPlatforms] = useState<string[]>(info.connected);
    const [pillars, setPillars] = useState<string[]>([]);
    const [schedule, setSchedule] = useState(false);
    const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
    const [name, theme] = [form.campaign_name.trim(), form.topic.trim()];
    const ready = name.length >= 3 && theme.length >= 10 && platforms.length > 0;
    const go = () => run('go', () => marketing('generate_content_plan', { ...form, campaign_name: name, topic: theme, platforms, pillar_ids: pillars, schedule })).then((r) => r && onStarted(r.plan_id));
    return (
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (ready) void go(); }}>
            <div className="space-y-1.5">
                <label htmlFor={ids[0]} className="block text-sm font-medium text-carbon-800">{tr('Name of the plan', 'اسم الخطة')}</label>
                <input id={ids[0]} dir="auto" maxLength={80} value={form.campaign_name} onChange={(e) => set('campaign_name')(e.target.value)} className={cn(inputClass, 'h-10')} />
            </div>
            <div className="space-y-1.5">
                <label htmlFor={ids[1]} className="block text-sm font-medium text-carbon-800">{tr('Theme', 'الفكرة العامة')}</label>
                <textarea id={ids[1]} dir="auto" rows={3} maxLength={500} value={form.topic} onChange={(e) => set('topic')(e.target.value)} placeholder={tr('For example: why fresh roasting makes better coffee at home', 'مثال: لماذا يصنع التحميص الطازج قهوة أفضل في المنزل')} className={cn(inputClass, 'py-2 leading-relaxed')} />
                <p className="text-xs text-carbon-500">{tr('At least 10 letters. Every post serves this theme.', '10 أحرف على الأقل. كل منشور يخدم هذه الفكرة.')}</p>
            </div>
            <Checks title={tr('Channels', 'القنوات')} options={info.connected.map((p: string) => [p, label(PLATFORMS, p)])} picked={platforms} onChange={setPlatforms} hint={tr('Only connected channels are shown.', 'تظهر القنوات المربوطة فقط.')} />
            <div className="grid gap-3 sm:grid-cols-3">
                <Choice label={tr('Goal', 'الهدف')} value={form.objective} options={GOALS} onChange={set('objective')} />
                <Choice label={tr('How often', 'التكرار')} value={form.frequency} options={FREQUENCY} onChange={set('frequency')} />
                <Choice label={tr('For how long', 'المدة')} value={form.duration} options={DURATION} onChange={set('duration')} />
                <Choice label={tr('Tone', 'النبرة')} value={form.tone} options={TONES} onChange={set('tone')} />
                {info.library.styles.length > 0 && <Choice label={tr('Look of the pictures', 'أسلوب الصور')} value={form.visual_style} options={[['', ['Fits each post', 'يناسب كل منشور']], ...info.library.styles.map((s: Row) => [s.id, [s.name, s.name]] as Option)]} onChange={set('visual_style')} />}
            </div>
            {info.library.pillars.length > 0 && <Checks title={tr('Pillars', 'المحاور')} options={info.library.pillars.map((p: Row) => [p.id, p.name])} picked={pillars} onChange={setPillars} hint={tr('Choose none to use all of them.', 'اترك الكل فارغًا لاستخدامها جميعًا.')} />}
            <label className="flex cursor-pointer items-start gap-2 text-body-sm text-carbon-700"><input type="checkbox" checked={schedule} onChange={(e) => setSchedule(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-pulse-600" />{tr('Schedule everything when all posts are ready. They are then published without another question.', 'جدولة الكل عند اكتمال جميع المنشورات. ستُنشر بعدها دون سؤال آخر.')}</label>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-carbon-100 pt-4">
                <p className="text-xs text-carbon-500">{tr(`About ${num(COUNT[form.frequency] * WEEKS[form.duration])} posts, each with words and a picture. It takes several minutes.`, `نحو ${num(COUNT[form.frequency] * WEEKS[form.duration])} منشورات، لكل منها نص وصورة. يستغرق ذلك عدة دقائق.`)}</p>
                <Button type="submit" disabled={!ready} loading={busy === 'go'}><Sparkles size={16} />{tr('Make the plan', 'إنشاء الخطة')}</Button>
            </div>
        </form>
    );
}

/* ── One plan ─────────────────────────────────────────────────────────── */

function Plan({ id, info, onBack, onChanged }: { id: string; info: Row; onBack: () => void; onChanged: () => void }) {
    const { tr, say, num, moment, label, day: dated } = useWords();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const [data, setData] = useState<Row | null>(null);
    const [gone, setGone] = useState(false);
    const [turn, setTurn] = useState(0);
    const [view, setView] = useState<View>('month');
    const [day, setDay] = useState<string | null>(null);
    const making = data?.plan.status === 'generating';
    useEffect(() => {
        let live = true;
        let wait: ReturnType<typeof setTimeout>;
        const look = () => marketing('get_plan', { plan_id: id }).then((r) => {
            if (!live) return;
            setData(r);
            if (r.plan.status === 'generating') wait = setTimeout(look, 2500);
        }, (e: unknown) => {
            if (!live) return;
            if (axios.isAxiosError(e) && e.response) setGone(true); else wait = setTimeout(look, 5000);
        });
        void look();
        return () => { live = false; clearTimeout(wait); };
    }, [id, turn]);
    if (gone) return <div className="space-y-4"><Back onClick={onBack} /><Empty text={tr('This plan no longer exists.', 'لم تعد هذه الخطة موجودة.')} /></div>;
    if (!data) return <><Back onClick={onBack} /><Loading /></>;
    const { plan, posts } = data as { plan: Row; posts: Row[] };
    const again = () => { setTurn((n) => n + 1); onChanged(); };
    const fill = (key: string, scope: object) => void run(key, () => marketing('generate_plan_content', { plan_id: id, ...scope })).then((r) => r && again());
    const edit = (p: Row) => dialogs.open(tr('Edit the post', 'تعديل المنشور'), <EditDialog item={p} onDone={() => { dialogs.close(); again(); }} />, true);
    const drafts = posts.filter((p) => p.state === 'DRAFT');
    const missing = drafts.filter((p) => !p.generated);
    const ready = drafts.length - missing.length;
    const schedule = () => dialogs.confirm(tr('Schedule the plan', 'جدولة الخطة'), tr(`${num(ready)} posts will be published on their days without another question.`, `سيُنشر ${num(ready)} منشورات في مواعيدها دون سؤال آخر.`), tr('Schedule', 'جدولة'), async () => {
        const r = await marketing('schedule_plan', { plan_id: id });
        const left = r.past + r.not_connected;
        notice(tr(`Scheduled: ${num(r.scheduled)}`, `تمت جدولة ${num(r.scheduled)}`) + (left ? tr(` · left as drafts: ${num(left)}`, ` · بقيت مسودات: ${num(left)}`) : ''));
    }, again);
    const weeks = [...new Set(posts.map((p) => p.week_index ?? 0))].sort((a, b) => a - b);
    const items = posts.filter((p) => p.published_at).map((p) => itemOf(p, info.timezone, `${label(PLATFORMS, p.platform)} · ${label(POST_TYPES, p.post_type)}`, label(STATES, p.state), p.state === 'PUBLISHED' ? undefined : () => edit(p)));
    return (
        <div className="space-y-5">
            <Back onClick={onBack} />
            <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                    <h2 dir="auto" className="text-xl font-bold [overflow-wrap:anywhere]">{plan.name}</h2>
                    <p dir="auto" className="max-w-2xl text-body-sm text-carbon-600 [overflow-wrap:anywhere]">{plan.topic}</p>
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-carbon-500"><Badge tone={PLAN_TONE[plan.status]}>{label(PLAN_STATUS, plan.status)}</Badge><span>{label(SHOWN_GOALS, plan.objective)}</span><span>{label(FREQUENCY, plan.frequency)}</span><span>{tr(`from ${dated(plan.starts_on)}`, `من ${dated(plan.starts_on)}`)}</span><span>{plan.platforms.map((p: string) => label(PLATFORMS, p)).join(tr(', ', '، '))}</span></p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {missing.length > 0 && <Button variant={ready ? 'secondary' : 'primary'} size="sm" disabled={making || !info.ai_ready} loading={busy === 'all'} onClick={() => fill('all', { scope: 'all' })}><Sparkles size={14} />{tr('Generate all', 'توليد الكل')}</Button>}
                    {ready > 0 && <Button size="sm" disabled={making} onClick={schedule}><CalendarCheck2 size={14} />{tr('Schedule', 'جدولة')}</Button>}
                    <Button variant="ghost" size="sm" className="px-2" aria-label={tr('Delete the plan', 'حذف الخطة')} onClick={() => dialogs.confirm(tr('Delete the plan', 'حذف الخطة'), tr('Its drafts are deleted too. Scheduled and published posts stay.', 'ستُحذف مسوداتها أيضًا. المنشورات المجدولة والمنشورة تبقى.'), tr('Delete', 'حذف'), () => marketing('delete_plan', { plan_id: id }), () => { onChanged(); onBack(); })}><Trash2 size={15} /></Button>
                </div>
            </header>
            <Panel>
                <Progress plan={plan} />
                {making && <p role="status" className="mt-3 text-body-sm text-carbon-600">{tr('Posts appear here as they are finished. You can leave this page.', 'تظهر المنشورات هنا فور اكتمالها. يمكنك مغادرة الصفحة.')}</p>}
                {!making && plan.error && <p role="alert" className="mt-3 flex items-start gap-2 text-body-sm text-carbon-700"><AlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" />{why(tr, plan.error)}</p>}
            </Panel>
            {!info.brand.logo_path && <p role="note" className="rounded-lg bg-carbon-100 px-3 py-2 text-body-sm text-carbon-700">{tr('Your pictures have no logo. Add one under Library and it goes on every new picture.', 'لا يظهر شعار على صورك. أضفه من المكتبة ليُوضع على كل صورة جديدة.')}</p>}

            {weeks.map((week) => {
                const own = posts.filter((p) => (p.week_index ?? 0) === week);
                return (
                    <section key={week} aria-label={tr(`Week ${week + 1}`, `الأسبوع ${week + 1}`)} className="rounded-2xl border border-carbon-200 bg-card">
                        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-carbon-100 px-4 py-3">
                            <h3 className="text-body-sm font-bold">{tr(`Week ${num(week + 1)}`, `الأسبوع ${num(week + 1)}`)} <span className="ms-1 font-normal tabular-nums text-carbon-500">{num(own.filter((p) => p.generated).length)} / {num(own.length)}</span></h3>
                            {own.some((p) => p.state === 'DRAFT' && !p.generated) && <Button variant="secondary" size="sm" disabled={making || !info.ai_ready} loading={busy === `w${week}`} onClick={() => fill(`w${week}`, { scope: 'week', week_index: week })}><Sparkles size={14} />{tr('Generate this week', 'توليد هذا الأسبوع')}</Button>}
                        </header>
                        <ul className="divide-y divide-carbon-100">
                            {own.map((p) => (
                                <li key={p.id} className="flex items-start gap-3 p-4">
                                    <Thumb image={p.image} className="size-14" />
                                    <div className="min-w-0 flex-1 space-y-1">
                                        <p dir="auto" className="text-body-sm font-semibold text-carbon-900 [overflow-wrap:anywhere]">{p.topic || tr('Post without a title', 'منشور بلا عنوان')}</p>
                                        {p.content && <p dir="auto" className="line-clamp-2 text-body-sm text-carbon-600">{p.content}</p>}
                                        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-carbon-500"><Badge tone={STATE_TONE[p.state]}>{label(STATES, p.state)}</Badge><span>{label(PLATFORMS, p.platform)}</span><span>{label(POST_TYPES, p.post_type)}</span><span>{moment(p.published_at)}</span></p>
                                        {!p.generated && !making && (p.problem ? <p className="text-xs text-error">{why(tr, p.problem)}</p> : p.content ? <p className="text-xs text-carbon-600">{tr('Needs a picture', 'تنقصه صورة')}</p> : null)}
                                    </div>
                                    <div className="flex shrink-0 flex-col sm:flex-row">
                                        {p.state === 'DRAFT' && !p.generated && <Button variant="ghost" size="sm" className="px-2" disabled={making || !info.ai_ready} loading={busy === p.id} aria-label={tr('Generate this post', 'توليد هذا المنشور')} onClick={() => fill(p.id, { scope: 'post', post_id: p.id })}>{busy !== p.id && <Sparkles size={15} />}</Button>}
                                        {p.state === 'DRAFT' && p.generated && <Button variant="ghost" size="sm" className="px-2" aria-label={tr('Publish now', 'نشر الآن')} onClick={() => dialogs.confirm(tr('Publish now', 'نشر الآن'), tr(`This post goes to ${label(PLATFORMS, p.platform)} right away.`, `يُنشر هذا المنشور على ${label(PLATFORMS, p.platform)} فورًا.`), tr('Publish now', 'نشر الآن'), () => marketing('publish_post', { post_id: p.id, platform: p.platform }), again)}><Send size={15} className="rtl:-scale-x-100" /></Button>}
                                        {p.state !== 'PUBLISHED' && <Button variant="ghost" size="sm" className="px-2" aria-label={tr('Edit or schedule the post', 'تعديل المنشور أو جدولته')} onClick={() => edit(p)}><Pencil size={15} /></Button>}
                                        {p.state !== 'PUBLISHED' && <Button variant="ghost" size="sm" className="px-2" aria-label={tr('Delete the post', 'حذف المنشور')} onClick={() => dialogs.remove(() => marketing('delete_post', { post_id: p.id }), p.topic ?? '', again)}><Trash2 size={15} /></Button>}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    </section>
                );
            })}
            {items.length > 0 && <section aria-label={say(['Calendar', 'التقويم'])}><Calendar items={items} total={items.length} today={info.today} day={day ?? items[0].day} onDay={setDay} view={view} onView={setView} /></section>}
        </div>
    );
}

function Plans({ info, open, onOpen, onNew, reload }: { info: Row; open: string | null; onOpen: (id: string | null) => void; onNew: () => void; reload: () => void }) {
    const { tr, num, label, day } = useWords();
    if (open) return <Plan key={open} id={open} info={info} onBack={() => { onOpen(null); reload(); }} onChanged={reload} />;
    if (!info.plans.length) return <Empty icon={<CalendarDays size={20} />} text={tr('A plan is a calendar of posts around one theme. The AI writes them and draws the pictures; you decide what is published.', 'الخطة تقويم منشورات حول فكرة واحدة. يكتبها الذكاء الاصطناعي ويرسم صورها، وأنت تقرر ما يُنشر.')} action={<Button onClick={onNew}><Plus size={16} />{tr('New plan', 'خطة جديدة')}</Button>} />;
    return (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {info.plans.map((p: Row) => (
                <li key={p.id} className="flex min-w-0 flex-col gap-3 rounded-2xl border border-carbon-200 bg-card p-5">
                    <div className="flex items-start justify-between gap-3">
                        <button type="button" dir="auto" onClick={() => onOpen(p.id)} className="min-w-0 rounded text-start text-body font-bold text-carbon-900 underline-offset-4 [overflow-wrap:anywhere] hover:underline">{p.name}</button>
                        <Badge tone={PLAN_TONE[p.status]}>{label(PLAN_STATUS, p.status)}</Badge>
                    </div>
                    <p dir="auto" className="line-clamp-2 text-body-sm text-carbon-600">{p.topic}</p>
                    <p className="mt-auto flex flex-wrap gap-x-3 text-xs text-carbon-500"><span>{label(FREQUENCY, p.frequency)}</span><span>{tr(`${num(p.weeks)} weeks`, `الأسابيع: ${num(p.weeks)}`)}</span><span>{day(p.starts_on)}</span></p>
                    <Progress plan={p} />
                </li>
            ))}
        </ul>
    );
}

/* ── The other parts ──────────────────────────────────────────────────── */

function Overview({ info, onQuick, onOpen }: { info: Row; onQuick: (q: Quick) => void; onOpen: (area: Area) => void }) {
    const { tr, say, num, money, moment, label } = useWords();
    const { data } = useApi<Row>('/api/marketing/campaigns');
    const campaigns = (data?.campaigns ?? []) as Row[];
    const total = info.types.reduce((s: number, t: Row) => s + t.count, 0);
    const goals: readonly Option[] = [['awareness', ['Awareness', 'انتشار']], ['engagement', ['Engagement', 'تفاعل']], ['traffic', ['Visits', 'زيارات']], ['leads', ['Leads', 'عملاء محتملون']], ['sales', ['Sales', 'مبيعات']]];
    const reach = goals.map(([goal, text]) => { const value = campaigns.filter((c) => c.goal === goal).reduce((s, c) => s + c.numbers.reach, 0); return { name: say(text), value, text: num(value) }; }).filter((r) => r.value > 0);
    const top = [...campaigns].sort((a, b) => b.numbers.reach - a.numbers.reach).slice(0, 5);
    const next = info.soon.filter((p: Row) => p.state === 'QUEUE' || p.state === 'DRAFT').slice(0, 5);
    const active = info.plans.filter((p: Row) => !['failed', 'draft'].includes(p.status)).length;
    const pipeline: [string, number, string][] = [['DRAFT', info.pipeline.draft, 'DRAFT'], ['QUEUE', info.pipeline.queue, 'QUEUE'], ['PUBLISHED', info.pipeline.published, 'PUBLISHED'], ['ERROR', info.pipeline.error, 'ERROR']];
    return (
        <div className="space-y-5">
            <section aria-label={tr('Plans in one click', 'خطط بنقرة واحدة')} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {QUICK.map((q) => (
                    <button key={q.key} type="button" disabled={!info.ai_ready || !info.connected.length || !info.has_library} onClick={() => onQuick(q)} className="flex min-w-0 flex-col gap-1 rounded-2xl border border-carbon-200 bg-card p-4 text-start transition-colors hover:border-carbon-400 disabled:cursor-not-allowed disabled:opacity-60">
                        <span className="flex items-center gap-2 text-body-sm font-bold text-carbon-900">{q.schedule ? <CalendarPlus size={16} aria-hidden /> : <CalendarDays size={16} aria-hidden />}{say(q.title)}</span>
                        <span className="text-xs text-carbon-500">{say(q.text)}</span>
                    </button>
                ))}
            </section>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard label={tr('Active plans', 'خطط نشطة')} value={num(active)} icon={Layers} accent="neutral" />
                <KpiCard label={tr('Scheduled posts', 'منشورات مجدولة')} value={num(info.pipeline.queue)} icon={CalendarCheck2} accent="neutral" />
                <KpiCard label={tr('Drafts', 'مسودات')} value={num(info.pipeline.draft)} icon={FileText} accent="neutral" />
                <KpiCard label={tr('Published in 7 days', 'نُشر خلال 7 أيام')} value={num(info.published_week)} icon={Send} accent="neutral" />
            </div>
            <div className="grid items-start gap-5 lg:grid-cols-2 [&>*]:min-w-0">
                <Panel title={tr('Where the posts stand', 'حالة المنشورات')}>
                    <ul className="space-y-1">{pipeline.map(([state, count]) => <li key={state}><Link href={`/marketing#content?state=${state}`} className="flex items-center justify-between rounded-lg px-3 py-2 text-body-sm hover:bg-carbon-50"><span>{label(STATES, state)}</span><b className="tabular-nums">{num(count)}</b></Link></li>)}</ul>
                </Panel>
                <Panel title={tr('Kinds of posts', 'أنواع المنشورات')}>
                    <Bars empty={tr('No posts yet.', 'لا توجد منشورات بعد.')} of={total} rows={[...info.types].sort((a: Row, b: Row) => b.count - a.count).map((t: Row) => ({ name: label(POST_TYPES, t.type), value: t.count, text: `${num(t.count)} (${num(Math.round((t.count / total) * 100))}%)` }))} />
                </Panel>
                <Panel title={tr('Next posts', 'المنشورات القادمة')} action={<Button variant="ghost" size="sm" onClick={() => onOpen('upcoming')}>{tr('All', 'الكل')}</Button>}>
                    {next.length ? <ul className="space-y-3">{next.map((p: Row) => <li key={p.id} className="text-body-sm"><p dir="auto" className="truncate text-carbon-900">{p.title || tr('Post without text', 'منشور بلا نص')}</p><p className="text-xs text-carbon-500">{moment(p.published_at)} · {label(PLATFORMS, p.platform)} · {label(STATES, p.state)}</p></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('Nothing is planned for the next 30 days.', 'لا شيء مخطط خلال الثلاثين يومًا القادمة.')}</p>}
                </Panel>
                <Panel title={tr('Top campaigns', 'أفضل الحملات')} action={<Link href="/marketing#campaigns" className="text-body-sm font-medium underline underline-offset-4">{tr('Open campaigns', 'فتح الحملات')}</Link>}>
                    {top.length ? <ul className="space-y-3">{top.map((c) => <li key={c.id} className="flex items-center justify-between gap-3 text-body-sm"><span className="min-w-0"><bdi className="block truncate text-carbon-900">{c.name}</bdi><span className="text-xs text-carbon-500">{label(CAMPAIGN_STATUS, c.status)}{c.won > 0 ? ` · ${money(c.won, data!.currency)}` : ''}</span></span><span className="shrink-0 tabular-nums">{tr(`${num(c.numbers.reach)} reached`, `وصول ${num(c.numbers.reach)}`)}</span></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('No campaigns yet.', 'لا توجد حملات بعد.')}</p>}
                </Panel>
                {reach.length > 0 && <Panel title={tr('Reach by goal', 'الوصول حسب الهدف')}><Bars rows={reach} empty="" /></Panel>}
            </div>
        </div>
    );
}

function Upcoming({ info, onNew, reload }: { info: Row; onNew: () => void; reload: () => void }) {
    const { tr, num, label, lang } = useWords();
    const [days, setDays] = useState(7);
    const windows: [number, string][] = [[1, tr('Today', 'اليوم')], [7, tr('7 days', '7 أيام')], [30, tr('30 days', '30 يومًا')]];
    const until = addDay(info.today, days);
    const rows = info.soon.map((p: Row) => ({ ...p, day: dayAndTime(p.published_at, info.timezone)[0], time: dayAndTime(p.published_at, info.timezone)[1] })).filter((p: Row) => p.day < until) as Row[];
    const count = (state: string) => rows.filter((p) => p.state === state).length;
    const reach = rows.reduce((s, p) => s + (p.metric?.reach ?? 0), 0);
    const long = (d: string) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-3">
                <div role="group" aria-label={tr('Period', 'الفترة')} className="flex rounded-lg border border-carbon-200 bg-card p-0.5">{windows.map(([n, text]) => <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)} className={cn('h-8 rounded-md px-3 text-sm font-medium', days === n ? 'bg-carbon-900 text-carbon-0' : 'text-carbon-600')}>{text}</button>)}</div>
                <p role="status" className="text-xs tabular-nums text-carbon-500">{[tr(`Scheduled: ${num(count('QUEUE'))}`, `مجدول: ${num(count('QUEUE'))}`), tr(`Drafts: ${num(count('DRAFT'))}`, `مسودات: ${num(count('DRAFT'))}`), tr(`Published: ${num(count('PUBLISHED'))}`, `منشور: ${num(count('PUBLISHED'))}`), ...(reach ? [tr(`Reach: ${num(reach)}`, `الوصول: ${num(reach)}`)] : [])].join(' · ')}</p>
                <Button variant="secondary" size="sm" className="sm:ms-auto" onClick={reload}>{tr('Refresh', 'تحديث')}</Button>
            </div>
            {rows.length === 0 ? <Empty icon={<CalendarDays size={20} />} text={tr('Nothing is planned for these days.', 'لا شيء مخطط لهذه الأيام.')} action={<Button onClick={onNew}><Sparkles size={16} />{tr('New plan', 'خطة جديدة')}</Button>} /> : [...new Set(rows.map((p) => p.day))].map((d) => (
                <section key={d} className="space-y-2">
                    <h3 className="text-body-sm font-bold">{long(d)}</h3>
                    <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">
                        {rows.filter((p) => p.day === d).map((p) => (
                            <li key={p.id} className="flex items-start gap-3 px-4 py-3">
                                <span dir="ltr" className="mt-0.5 w-11 shrink-0 text-body-sm tabular-nums text-carbon-500">{p.time}</span>
                                <div className="min-w-0 flex-1">
                                    <Link href={`/posts/${p.id}`} className="block text-body-sm font-medium text-carbon-900 hover:underline"><span dir="auto" className="line-clamp-2">{p.title || tr('Post without text', 'منشور بلا نص')}</span></Link>
                                    <p className="text-xs text-carbon-500">{label(PLATFORMS, p.platform)}{p.post_type ? ` · ${label(POST_TYPES, p.post_type)}` : ''}{!p.ready && p.state === 'DRAFT' ? ` · ${tr('not finished', 'غير مكتمل')}` : ''}</p>
                                </div>
                                <Badge tone={STATE_TONE[p.state]}>{label(STATES, p.state)}</Badge>
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
        </div>
    );
}

function Library({ info, reload }: { info: Row; reload: () => void }) {
    const { tr, num, label } = useWords();
    const { pillars, styles, formats, ctas, captions, images } = info.library as Record<string, Row[]>;
    const percent = (w: number | null) => (w ? `${num(Math.round(w * 100))}%` : '');
    const part = (title: string, rows: Row[], line: (r: Row) => ReactNode) => rows.length > 0 && (
        <Panel title={title}><ul className="divide-y divide-carbon-100">{rows.map((r, i) => <li key={i} className="py-2.5 text-body-sm first:pt-0 last:pb-0">{line(r)}</li>)}</ul></Panel>
    );
    const named = (name: string, more?: string | null, side?: string) => <><p className="flex justify-between gap-3 font-medium text-carbon-900"><bdi className="min-w-0 [overflow-wrap:anywhere]">{name}</bdi>{side && <span className="shrink-0 tabular-nums text-carbon-500">{side}</span>}</p>{more && <p dir="auto" className="mt-0.5 text-carbon-600 [overflow-wrap:anywhere]">{more}</p>}</>;
    const templates = (title: string, rows: Row[]) => part(title, rows, (r) => (
        <details className="group"><summary className="flex cursor-pointer list-none items-center justify-between font-medium text-carbon-900">{label(PLATFORMS, r.channel)}<ChevronDown size={16} className="text-carbon-400 transition-transform group-open:rotate-180" aria-hidden /></summary><p dir="auto" className="mt-2 whitespace-pre-line text-carbon-600 [overflow-wrap:anywhere]">{r.template}</p></details>
    ));
    return (
        <div className="space-y-5">
            {!info.has_library && <SetUp />}
            <div className="grid items-start gap-5 lg:grid-cols-2 [&>*]:min-w-0">
                {part(tr('Pillars', 'المحاور'), pillars, (p) => named(p.name, p.description ?? p.tone, percent(p.weight)))}
                {part(tr('Formats', 'الأشكال'), formats, (f) => named(f.name, null, percent(f.weight)))}
                {part(tr('Calls to action', 'عبارات الدعوة'), ctas, (c) => named(c.text, c.emotion))}
                {part(tr('Looks of the pictures', 'أساليب الصور'), styles, (s) => named(s.name, s.description))}
                {templates(tr('Caption templates', 'قوالب النصوص'), captions)}
                {templates(tr('Picture templates', 'قوالب الصور'), images)}
                <Branding key={info.brand.logo_path ?? ''} brand={info.brand} onSaved={reload} />
            </div>
        </div>
    );
}

function SetUp() {
    const { tr } = useWords();
    return <p role="note" className="rounded-lg bg-carbon-100 px-3 py-2 text-body-sm text-carbon-700">{tr('Plans are made from what your brand is about. Finish setting up your business first.', 'تُبنى الخطط على هوية علامتك. أكمل إعداد نشاطك أولًا.')} <Link href="/onboarding" className="font-medium underline underline-offset-4">{tr('Open the setup', 'فتح الإعداد')}</Link></p>;
}

/* ── The page ─────────────────────────────────────────────────────────── */

type Quick = { key: string; title: Words; text: Words; frequency: string; duration: string; schedule?: boolean };
const QUICK: Quick[] = [
    { key: 'daily', title: ['Daily plan', 'خطة يومية'], text: ['A post every day for a week', 'منشور كل يوم لمدة أسبوع'], frequency: 'daily', duration: '1_week' },
    { key: 'weekly', title: ['Weekly plan', 'خطة أسبوعية'], text: ['A post every week for a month', 'منشور كل أسبوع لمدة شهر'], frequency: 'weekly', duration: '4_weeks' },
    { key: 'monthly', title: ['Monthly plan', 'خطة شهرية'], text: ['3 posts a week for a month', '3 منشورات أسبوعيًا لمدة شهر'], frequency: '3x_week', duration: '4_weeks' },
    { key: 'fill', title: ['Fill the calendar', 'ملء التقويم'], text: ['A post every week for a month, scheduled when ready', 'منشور كل أسبوع لمدة شهر، يُجدول عند اكتماله'], frequency: 'weekly', duration: '4_weeks', schedule: true },
];

export default function Planning() {
    const { tr, say, num } = useWords();
    const dialogs = useDialogs();
    const { data: info, error, reload } = useApi<Row>('/api/marketing/planning');
    const [area, setArea] = useState<Area>('overview');
    const [plan, setPlan] = useState<string | null>(null);
    if (!info) return <Loading error={error} reload={reload} />;
    const started = (id: string) => { dialogs.close(); setPlan(id); setArea('plans'); reload(); };
    const make = () => dialogs.open(tr('New plan', 'خطة جديدة'), <Wizard info={info} onStarted={started} />, true);
    const quick = (q: Quick) => {
        const count = COUNT[q.frequency] * WEEKS[q.duration];
        let id = '';
        dialogs.confirm(say(q.title), q.schedule
            ? tr(`The AI makes ${num(count)} posts for your connected channels. When all are ready they are scheduled, and published without another question.`, `ينشئ الذكاء الاصطناعي ${num(count)} منشورات لقنواتك المربوطة. عند اكتمالها جميعًا تُجدول وتُنشر دون سؤال آخر.`)
            : tr(`The AI makes ${num(count)} posts for your connected channels. They stay drafts until you schedule them.`, `ينشئ الذكاء الاصطناعي ${num(count)} منشورات لقنواتك المربوطة. تبقى مسودات حتى تجدولها.`),
        tr('Make the plan', 'إنشاء الخطة'), async () => { id = (await marketing('generate_content_plan', { campaign_name: say(q.title), objective: 'brand_awareness', frequency: q.frequency, duration: q.duration, schedule: q.schedule === true })).plan_id; }, () => started(id));
    };
    const can = info.ai_ready && info.connected.length > 0 && info.has_library;
    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-3">
                <div role="group" aria-label={tr('Parts of planning', 'أقسام التخطيط')} className="flex max-w-full flex-wrap rounded-lg bg-carbon-100 p-0.5">
                    {AREAS.map(([key, text]) => <button key={key} type="button" aria-pressed={area === key} onClick={() => { setArea(key); setPlan(null); }} className={cn('whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors', area === key ? 'bg-card text-carbon-900 shadow-card' : 'text-carbon-600 hover:text-carbon-900')}>{say(text)}</button>)}
                </div>
                {area !== 'autopilot' && <Button size="sm" className="ms-auto" disabled={!can} onClick={make}><Plus size={14} />{tr('New plan', 'خطة جديدة')}</Button>}
            </div>
            {area !== 'autopilot' && area !== 'library' && !info.has_library && <SetUp />}
            {area !== 'autopilot' && !info.connected.length && <p role="note" className="rounded-lg bg-carbon-100 px-3 py-2 text-body-sm text-carbon-700">{tr('Connect a social account first. Posts are only made for channels that are connected.', 'اربط حساب تواصل اجتماعي أولًا. تُنشأ المنشورات للقنوات المربوطة فقط.')} <Link href="/integrations" className="font-medium underline underline-offset-4">{tr('Open Integrations', 'فتح التكاملات')}</Link></p>}
            {area !== 'autopilot' && !info.ai_ready && <p role="note" className="rounded-lg bg-warning-bg px-3 py-2 text-body-sm text-orange-800 dark:text-orange-300">{tr('No AI service is set up yet, so plans cannot be made.', 'لم يتم إعداد خدمة ذكاء اصطناعي بعد، لذلك لا يمكن إنشاء الخطط.')}</p>}
            {area === 'overview' && <Overview info={info} onQuick={quick} onOpen={setArea} />}
            {area === 'plans' && <Plans info={info} open={plan} onOpen={setPlan} onNew={can ? make : () => setArea('library')} reload={reload} />}
            {area === 'upcoming' && <Upcoming info={info} onNew={can ? make : () => setArea('library')} reload={reload} />}
            {area === 'library' && <Library info={info} reload={reload} />}
            {area === 'autopilot' && <StrategyPanel />}
        </div>
    );
}
