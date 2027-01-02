'use client';

/** Building a site: from words, from a few questions or from a template, with the plan before any of it is made. */
import { Check, ColorInput, Select, TextArea } from '@components/Controls';
import axios from 'axios';
import { ArrowLeft, ArrowRight, Check as Tick, Copy, ExternalLink, LayoutTemplate, ListChecks, Pencil, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Empty, inputClass, Loading, Option, post, Row, useApi, useDialogs, useIsAdmin, useIsManager, useRun, useWords } from '../kit';
import { SiteEditor } from './editor';
import { Shown } from './frame';
import { Answers, composeBrief, GOALS, HOME, INDUSTRIES, LETTERS, NO_ANSWERS, SECTIONS, TIERS, VIBES } from './names';

interface Ask { prompt: string; tier: string; template: string | null; language: string }

export default function Build() {
    const { tr, lang } = useWords();
    const manager = useIsManager();
    const { busy, run } = useRun();
    const { data, error, reload } = useApi<Row>('/api/website/builder');
    const [site, setSite] = useState<Row | null>(null);
    const [ask, setAsk] = useState<Ask>({ prompt: '', tier: 'standard', template: null, language: lang });
    const [guided, setGuided] = useState(false);
    const [plan, setPlan] = useState<Row | null>(null);
    const [pictures, setPictures] = useState(true);
    const top = useRef<HTMLDivElement>(null);

    const open = (id: string) => run(`open-${id}`, () => axios.get<Row>(`/api/website/sites/${id}`).then((r) => r.data)).then((r) => r && setSite(r));
    // The agent and the older pages lead straight to one site.
    useEffect(() => {
        const id = new URLSearchParams(window.location.search).get('site');
        if (id) void open(id);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.access.builder) return <Empty icon={<Sparkles size={20} />} text={tr('The website builder is closed for this workspace. Ask the platform admin to open it.', 'باني المواقع مغلق لمساحة العمل هذه. اطلب من مدير المنصة فتحه.')} />;
    if (site) return <SiteEditor key={site.id} initial={site} about={data} onClose={() => { setSite(null); reload(); }} />;

    const draft = (next: Ask) => {
        setAsk(next);
        void run('plan', () => post('/api/website/plan', next)).then((r) => { if (r) { setPlan(r); reload(); top.current?.scrollIntoView({ block: 'start' }); } });
    };
    const build = (body: object, url: string) =>
        void run('build', async () => {
            const made = await post(url, body);
            return pictures && made.images.missing > 0 ? post(`/api/website/sites/${made.id}/images`).catch(() => made) : made;
        }).then((r) => { if (r) { setPlan(null); setSite(r); } });

    if (busy === 'plan' || busy === 'build') return <Working building={busy === 'build'} />;
    const used = data.allowance;
    return (
        <div ref={top} className="space-y-5">
            {plan ? (
                <Plan
                    answer={plan} allowance={used} most={data.image_max} pictures={pictures} setPictures={setPictures}
                    onBack={() => { setPlan(null); setGuided(false); }} onChange={(next) => setPlan({ ...plan, plan: next })}
                    onBuild={() => build({ plan: plan.plan, prompt: ask.prompt, tier: ask.tier, language: ask.language, template: ask.template }, '/api/website/build-from-plan')}
                />
            ) : (
                <>
                    {data.sites.length > 0 && <Sites rows={data.sites} open={open} opening={busy} reload={reload} />}
                    {!manager ? data.sites.length === 0 && <Empty text={tr('No sites yet. A manager or an admin can build one.', 'لا توجد مواقع بعد. يستطيع المدير أو المشرف بناء موقع.')} /> : guided ? (
                        <Wizard about={data} language={ask.language} setLanguage={(language) => setAsk({ ...ask, language })} onDone={(prompt, tier) => draft({ ...ask, prompt, tier })} onLeave={() => setGuided(false)} />
                    ) : (
                        <>
                            <Panel
                                title={tr('Build a site', 'ابنِ موقعًا')} sub={tr('Describe the business. You get a plan first, and nothing is built before you approve it.', 'صف نشاطك. تصلك خطة أولًا، ولا يُبنى شيء قبل موافقتك.')}
                                action={<Button size="sm" variant="secondary" onClick={() => setGuided(true)}><ListChecks size={15} />{tr('Answer a few questions instead', 'أجب عن أسئلة قصيرة بدلًا من ذلك')}</Button>}
                                bodyClassName="space-y-4 p-5"
                            >
                                <label className="block space-y-1.5 text-sm font-medium">{tr('What is the site about?', 'عن ماذا هذا الموقع؟')}
                                    <TextArea dir="auto" rows={5} maxLength={6000} value={ask.prompt} onChange={(e) => setAsk({ ...ask, prompt: e.target.value })} placeholder={tr('For example: an Italian restaurant in Cairo, with the menu, our story and a form to book a table.', 'مثال: مطعم إيطالي في القاهرة، يعرض القائمة وقصتنا ونموذجًا لحجز طاولة.')} className={cn(inputClass, 'py-2 font-normal leading-relaxed')} />
                                </label>
                                <div className="flex flex-wrap items-end gap-3">
                                    <SiteLanguage value={ask.language} onChange={(language) => setAsk({ ...ask, language })} />
                                    {ask.template && <Badge>{tr('Template', 'القالب')}: {data.templates.find((x: Row) => x.key === ask.template)?.label[lang === 'ar' ? 1 : 0]}</Badge>}
                                    {ask.template && <button type="button" onClick={() => setAsk({ ...ask, template: null })} className="text-body-sm font-medium underline underline-offset-2">{tr('Without a template', 'بدون قالب')}</button>}
                                </div>
                                {!data.ai_ready && <p role="status" className="rounded-lg bg-warning-bg p-3 text-body-sm">{tr('The AI is not set up on this platform yet, so sites cannot be built.', 'الذكاء الاصطناعي غير مُعد على هذه المنصة بعد، لذلك لا يمكن بناء مواقع.')}</p>}
                                <div className="flex flex-wrap gap-2">
                                    <Button disabled={ask.prompt.trim().length < 3 || !data.ai_ready} onClick={() => draft(ask)}><Sparkles size={16} />{tr('Plan the site', 'خطّط الموقع')}</Button>
                                    <Button variant="ghost" disabled={ask.prompt.trim().length < 3 || !data.ai_ready} onClick={() => build(ask, '/api/website/build')}>{tr('Build it without a plan', 'ابنه دون خطة')}</Button>
                                </div>
                                <Used allowance={used} />
                            </Panel>
                            <Templates rows={data.templates} picked={ask.template} onPick={(key, label) => { setAsk({ ...ask, template: key, prompt: ask.prompt.trim() ? ask.prompt : data.prefill.description || label }); top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }} />
                        </>
                    )}
                </>
            )}
        </div>
    );
}

export function Used({ allowance }: { allowance: Row }) {
    const { tr, num } = useWords();
    if (!allowance || allowance.unlimited || allowance.percent_used === null) return null;
    return <p className={cn('text-xs', allowance.status === 'ok' ? 'text-carbon-500' : 'font-medium text-error')}>{allowance.status === 'exhausted' ? tr('The AI allowance of this month is used up. It starts again next month.', 'انتهى رصيد الذكاء الاصطناعي لهذا الشهر، ويتجدد الشهر القادم.') : tr(`${num(allowance.percent_used)}% of this month's AI allowance is used.`, `استُخدم ${num(allowance.percent_used)}% من رصيد الذكاء الاصطناعي لهذا الشهر.`)}</p>;
}

function SiteLanguage({ value, onChange }: { value: string; onChange: (v: string) => void }) {
    const { tr } = useWords();
    return (
        <label className="block space-y-1.5 text-sm font-medium">{tr('Language of the site', 'لغة الموقع')}
            <Select value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-10 min-w-40 font-normal')}><option value="ar">العربية</option><option value="en">English</option></Select>
        </label>
    );
}

function Working({ building }: { building: boolean }) {
    const { tr } = useWords();
    return (
        <div role="status" className="rounded-2xl border border-carbon-200 bg-card px-6 py-16 text-center">
            <h2 className="font-display text-xl font-bold">{building ? tr('Building your site', 'جارٍ بناء موقعك') : tr('Drafting the plan', 'جارٍ إعداد الخطة')}</h2>
            <p className="mx-auto mt-2 max-w-md text-body-sm text-carbon-500">{building ? tr('Writing the words and laying out the pages. Stay on this page; it can take a minute.', 'تُكتب النصوص وتُرتب الصفحات. ابقَ في هذه الصفحة، قد يستغرق الأمر دقيقة.') : tr('Choosing the pages and what goes in each of them.', 'تُحدد الصفحات ومحتوى كل منها.')}</p>
            <div aria-hidden className="mx-auto mt-8 max-w-sm space-y-3">{['h-20', 'h-4 w-2/3', 'h-4 w-1/2', 'h-14'].map((c) => <div key={c} className={cn('animate-pulse rounded-lg bg-carbon-100', c)} />)}</div>
        </div>
    );
}

/* ── My sites ─────────────────────────────────────────────────────────── */

function Sites({ rows, open, opening, reload }: { rows: Row[]; open: (id: string) => void; opening: string | null; reload: () => void }) {
    const { tr, day } = useWords();
    const admin = useIsAdmin();
    const manager = useIsManager();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    return (
        <Panel title={tr('My sites', 'مواقعي')} bodyClassName="p-0">
            <ul className="divide-y divide-carbon-100">
                {rows.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                        <div className="min-w-0 flex-1 basis-52">
                            <button type="button" onClick={() => open(s.id)} dir="auto" className="block max-w-full truncate text-start font-medium underline-offset-2 hover:underline">{s.name}</button>
                            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-carbon-500"><Badge tone={s.status === 'live' ? 'good' : 'neutral'}>{s.status === 'live' ? tr('Published', 'منشور') : tr('Draft', 'مسودة')}</Badge>{day(s.updated_at)}</p>
                        </div>
                        <div className="flex gap-1">
                            <Button size="sm" variant="secondary" loading={opening === `open-${s.id}`} onClick={() => open(s.id)}><Pencil size={14} />{tr('Open', 'فتح')}</Button>
                            {s.published_url && <a href={s.published_url} target="_blank" rel="noreferrer" aria-label={`${tr('Visit', 'زيارة')} ${s.name}`} className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-carbon-100"><ExternalLink size={15} /></a>}
                            {manager && <Button size="sm" variant="ghost" className="px-2" loading={busy === s.id} aria-label={`${tr('Copy', 'نسخ')} ${s.name}`} onClick={() => void run(s.id, () => post(`/api/website/sites/${s.id}/duplicate`), tr('A copy is ready.', 'النسخة جاهزة.')).then(reload)}><Copy size={15} /></Button>}
                            {admin && <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Delete', 'حذف')} ${s.name}`} onClick={() => dialogs.remove(() => axios.delete(`/api/website/sites/${s.id}`), s.name, reload)}><Trash2 size={15} /></Button>}
                        </div>
                    </li>
                ))}
            </ul>
        </Panel>
    );
}

/* ── Templates ────────────────────────────────────────────────────────── */

const drawn = new Map<string, Row>();

function Templates({ rows, picked, onPick }: { rows: Row[]; picked: string | null; onPick: (key: string, label: string) => void }) {
    const { tr, say } = useWords();
    const [kind, setKind] = useState('');
    const kinds = [...new Map(rows.map((r) => [r.category[0], r.category])).values()];
    return (
        <section aria-label={tr('Templates', 'القوالب')} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 font-display text-lg font-bold"><LayoutTemplate size={18} />{tr('Or start from a template', 'أو ابدأ من قالب')}</h2>
                <Select aria-label={tr('Kind of template', 'نوع القالب')} value={kind} onChange={(e) => setKind(e.target.value)} className={cn(inputClass, 'h-9 w-auto')}><option value="">{tr('All kinds', 'كل الأنواع')}</option>{kinds.map((k) => <option key={k[0]} value={k[0]}>{say(k)}</option>)}</Select>
            </div>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{rows.filter((r) => !kind || r.category[0] === kind).map((r) => <Template key={r.key} row={r} picked={picked === r.key} onPick={onPick} />)}</ul>
        </section>
    );
}

function Template({ row, picked, onPick }: { row: Row; picked: boolean; onPick: (key: string, label: string) => void }) {
    const { tr, say, lang } = useWords();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const box = useRef<HTMLLIElement>(null);
    const [html, setHtml] = useState<Row | null>(drawn.get(row.key) ?? null);
    // Ten sites are a lot to draw, so each waits until it is near the screen.
    const load = useCallback(async () => {
        const known = drawn.get(row.key) ?? (await axios.get<Row>(`/api/website/templates/${row.key}`)).data.html as Row;
        drawn.set(row.key, known);
        setHtml(known);
        return known;
    }, [row.key]);
    const look = async () => {
        const shown = (await load())[lang === 'ar' ? 'ar' : 'en'];
        dialogs.open(name, <iframe title={name} sandbox="" srcDoc={shown} className="h-[65vh] w-full rounded-lg border border-carbon-200 bg-white" />, true);
        return true;
    };
    useEffect(() => {
        if (html || !box.current) return;
        const eye = new IntersectionObserver(([e]) => {
            if (!e.isIntersecting) return;
            eye.disconnect();
            load().catch(() => undefined);
        }, { rootMargin: '200px' });
        eye.observe(box.current);
        return () => eye.disconnect();
    }, [load, html]);
    const page = html?.[lang === 'ar' ? 'ar' : 'en'];
    const name = say(row.label);
    return (
        <li ref={box} className={cn('flex flex-col overflow-hidden rounded-2xl border bg-card', picked ? 'border-carbon-900 ring-1 ring-carbon-900' : 'border-carbon-200')}>
            {page ? <Shown html={page} title={name} width={1200} className="aspect-[4/3] border-b border-carbon-100" /> : <div className="aspect-[4/3] animate-pulse border-b border-carbon-100 bg-carbon-100" />}
            <div className="flex flex-1 flex-col gap-3 p-4">
                <div className="flex-1"><h3 className="font-semibold">{name}</h3><p className="mt-0.5 text-body-sm text-carbon-500">{say(row.blurb)}</p></div>
                <div className="flex gap-2">
                    <Button size="sm" variant="secondary" aria-pressed={picked} aria-label={`${tr('Use', 'استخدم')} ${name}`} onClick={() => onPick(row.key, name)}>{picked && <Tick size={14} />}{tr('Use it', 'استخدمه')}</Button>
                    <Button size="sm" variant="ghost" loading={busy === 'look'} aria-label={`${tr('Look at', 'معاينة')} ${name}`} onClick={() => void run('look', look)}>{tr('Look at it', 'معاينة')}</Button>
                </div>
            </div>
        </li>
    );
}

/* ── The wizard ───────────────────────────────────────────────────────── */

function Choice({ name, options, value, onChange, many = false }: { name: string; options: readonly Option[]; value: string | string[]; onChange: (v: string) => void; many?: boolean }) {
    const { say } = useWords();
    const on = (v: string) => (Array.isArray(value) ? value.includes(v) : value === v);
    return (
        <fieldset>
            <legend className="mb-2 text-sm font-medium">{name}</legend>
            <div className="flex flex-wrap gap-2">
                {options.map(([v, words]) => (
                    <label key={v} className={cn('inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-body-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-carbon-900/20', on(v) ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 bg-card hover:border-carbon-400')}>
                        <Check type={many ? 'checkbox' : 'radio'} name={name} value={v} checked={on(v)} onChange={() => onChange(v)} className="sr-only" />{on(v) && many && <Tick size={13} aria-hidden />}{say(words)}
                    </label>
                ))}
            </div>
        </fieldset>
    );
}

function Wizard({ about, language, setLanguage, onDone, onLeave }: { about: Row; language: string; setLanguage: (v: string) => void; onDone: (brief: string, tier: string) => void; onLeave: () => void }) {
    const { tr, say } = useWords();
    const known: Row = about.prefill;
    const [step, setStep] = useState(0);
    const [filled, setFilled] = useState(Boolean(known.name || known.description));
    const [a, setA] = useState<Answers>({ ...NO_ANSWERS, name: known.name, description: known.description, industry: INDUSTRIES.find(([v]) => v === known.industry)?.[0] ?? '' });
    const [tier, setTier] = useState('standard');
    const set = (part: Partial<Answers>) => setA((old) => ({ ...old, ...part }));
    const steps = [tr('Your business', 'نشاطك'), tr('Look', 'الشكل'), tr('Sections', 'الأقسام'), tr('AI model', 'نموذج الذكاء')];
    const ready = [Boolean(a.name.trim() && a.description.trim() && a.industry && a.goal), Boolean(a.vibe && a.font_feel), a.sections.length > 0, true][step];
    const title = 'block space-y-1.5 text-sm font-medium';
    let inside: ReactNode;
    if (step === 0) inside = (
        <>
            {filled && <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-carbon-50 p-3 text-body-sm">{tr('Filled in from what we know about your business.', 'مُلئت مما نعرفه عن نشاطك.')}<button type="button" onClick={() => { set({ name: '', description: '', industry: '' }); setFilled(false); }} className="inline-flex items-center gap-1.5 font-medium underline underline-offset-2"><RotateCcw size={13} />{tr('Start empty', 'ابدأ من الصفر')}</button></p>}
            <label className={title}>{tr('Name of the business or the site', 'اسم النشاط أو الموقع')}<input dir="auto" maxLength={120} value={a.name} onChange={(e) => set({ name: e.target.value })} className={cn(inputClass, 'h-10 font-normal')} /></label>
            <label className={title}>{tr('What do you do?', 'ماذا تقدم؟')}<TextArea dir="auto" rows={4} maxLength={3000} value={a.description} onChange={(e) => set({ description: e.target.value })} className={cn(inputClass, 'py-2 font-normal leading-relaxed')} /></label>
            <Choice name={tr('Field', 'المجال')} options={INDUSTRIES} value={a.industry} onChange={(industry) => set({ industry })} />
            <Choice name={tr('What should the site do first?', 'ما أهم هدف للموقع؟')} options={GOALS} value={a.goal} onChange={(goal) => set({ goal })} />
            <SiteLanguage value={language} onChange={setLanguage} />
        </>
    );
    else if (step === 1) inside = (
        <>
            <Choice name={tr('Style', 'الأسلوب')} options={VIBES} value={a.vibe} onChange={(vibe) => set({ vibe })} />
            <Choice name={tr('Letters', 'شكل الخط')} options={LETTERS} value={a.font_feel} onChange={(font_feel) => set({ font_feel })} />
            <div className="flex flex-wrap items-center gap-3 text-sm font-medium">
                <label className="flex items-center gap-3">{tr('Main colour (optional)', 'اللون الأساسي (اختياري)')}<ColorInput value={a.color || '#1f2937'} onChange={(e) => set({ color: e.target.value })} className="h-10 w-14 cursor-pointer rounded-lg border border-carbon-200 bg-card p-1" /></label>
                {a.color ? <button type="button" onClick={() => set({ color: '' })} className="underline underline-offset-2">{tr('Let the AI choose', 'اترك الاختيار للذكاء الاصطناعي')}</button> : <span className="font-normal text-carbon-500">{tr('The AI chooses one.', 'يختاره الذكاء الاصطناعي.')}</span>}
            </div>
        </>
    );
    else if (step === 2) inside = <Choice many name={tr('What should the first page have?', 'ماذا تحتوي الصفحة الأولى؟')} options={HOME} value={a.sections} onChange={(v) => set({ sections: a.sections.includes(v) ? a.sections.filter((x) => x !== v) : [...a.sections, v] })} />;
    else inside = (
        <fieldset>
            <legend className="mb-2 text-sm font-medium">{tr('How strong should the AI be?', 'ما قوة الذكاء الاصطناعي المطلوبة؟')}</legend>
            <div className="grid gap-3 sm:grid-cols-3">
                {about.tiers.map((x: Row) => TIERS[x.key] && (
                    <label key={x.key} className={cn('cursor-pointer rounded-xl border p-4 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-carbon-900/20', tier === x.key ? 'border-carbon-900 ring-1 ring-carbon-900' : 'border-carbon-200')}>
                        <Check type="radio" name="tier" value={x.key} checked={tier === x.key} onChange={() => setTier(x.key)} className="sr-only" />
                        <span className="block font-semibold">{say(TIERS[x.key].name)}</span><span className="mt-1 block text-body-sm text-carbon-600">{say(TIERS[x.key].blurb)}</span><span className="mt-2 block text-xs text-carbon-500">{say(TIERS[x.key].cost)}</span>
                    </label>
                ))}
            </div>
        </fieldset>
    );
    return (
        <Panel title={steps[step]} sub={tr(`Step ${step + 1} of ${steps.length}`, `الخطوة ${step + 1} من ${steps.length}`)} action={<Button size="sm" variant="ghost" onClick={onLeave}>{tr('Describe it in my words', 'أصفه بكلماتي')}</Button>} bodyClassName="space-y-6 p-5">
            {inside}
            {!about.ai_ready && step === 3 && <p role="status" className="rounded-lg bg-warning-bg p-3 text-body-sm">{tr('The AI is not set up on this platform yet, so sites cannot be built.', 'الذكاء الاصطناعي غير مُعد على هذه المنصة بعد، لذلك لا يمكن بناء مواقع.')}</p>}
            <div className="flex justify-between gap-3 border-t border-carbon-100 pt-5">
                <Button variant="secondary" disabled={!step} onClick={() => setStep(step - 1)}><ArrowLeft size={15} className="rtl:-scale-x-100" />{tr('Previous', 'السابق')}</Button>
                {step < 3 ? <Button disabled={!ready} onClick={() => setStep(step + 1)}>{tr('Next', 'التالي')}<ArrowRight size={15} className="rtl:-scale-x-100" /></Button> : <Button disabled={!about.ai_ready} onClick={() => onDone(composeBrief(a), tier)}><Sparkles size={16} />{tr('Plan the site', 'خطّط الموقع')}</Button>}
            </div>
        </Panel>
    );
}

/* ── The plan ─────────────────────────────────────────────────────────── */

function Plan({ answer, allowance, most, pictures, setPictures, onChange, onBack, onBuild }: { answer: Row; allowance: Row; most: number; pictures: boolean; setPictures: (v: boolean) => void; onChange: (plan: Row) => void; onBack: () => void; onBuild: () => void }) {
    const { tr, say, num } = useWords();
    const { plan, estimate } = answer;
    const out = allowance?.status === 'exhausted';
    const pages: Row[] = plan.pages;
    const without = (page: number, section: number) => onChange({ ...plan, pages: pages.map((p, i) => (i === page ? { ...p, sections: p.sections.filter((_: Row, n: number) => n !== section) } : p)).filter((p) => p.sections.length) });
    const last = pages.length === 1 && pages[0].sections.length === 1;
    return (
        <Panel title={<span dir="auto">{plan.name || tr('Your site', 'موقعك')}</span>} sub={plan.tagline && <span dir="auto">{plan.tagline}</span>} bodyClassName="space-y-6 p-5">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-body-sm">
                {plan.brand && <span className="flex items-center gap-2">{[plan.brand.primary, plan.brand.accent].filter(Boolean).map((c: string) => <span key={c} title={c} className="size-6 rounded-md border border-carbon-200" style={{ background: c }} />)}{plan.brand.font && <span dir="ltr">{plan.brand.font}</span>}</span>}
                {plan.tone && <span dir="auto" className="text-carbon-600">{plan.tone}</span>}
            </div>
            <div className={cn('rounded-xl p-4', out ? 'bg-error-bg' : 'bg-carbon-50')}>
                <p className="font-semibold">{estimate.percent_of_allowance === null ? tr('Included in your plan', 'ضمن خطتك') : tr(`About ${num(Math.max(1, estimate.percent_of_allowance))}% of your AI allowance for a month`, `حوالي ${num(Math.max(1, estimate.percent_of_allowance))}% من رصيدك الشهري للذكاء الاصطناعي`)}</p>
                <p className="mt-0.5 text-body-sm text-carbon-600">{tr(`Pages: ${estimate.pages}, sections: ${estimate.sections}, pictures: ${estimate.images}. This is an estimate.`, `الصفحات: ${estimate.pages}، الأقسام: ${estimate.sections}، الصور: ${estimate.images}. هذا تقدير.`)}</p>
                <Used allowance={allowance} />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
                {pages.map((p, i) => (
                    <section key={i} className="rounded-xl border border-carbon-200 p-4">
                        <h3 dir="auto" className="font-semibold">{p.title || `${tr('Page', 'صفحة')} ${i + 1}`}</h3>
                        {p.purpose && <p dir="auto" className="mt-0.5 text-body-sm text-carbon-500">{p.purpose}</p>}
                        <ol className="mt-3 divide-y divide-carbon-100">
                            {p.sections.map((s: Row, n: number) => (
                                <li key={n} className="flex items-start justify-between gap-2 py-2 text-body-sm">
                                    <span className="min-w-0"><b className="font-medium">{say(SECTIONS[s.type] ?? [s.type, s.type])}</b>{s.summary && <span dir="auto" className="block text-carbon-600">{s.summary}</span>}</span>
                                    {!last && <button type="button" onClick={() => without(i, n)} aria-label={`${tr('Leave out', 'استبعاد')} ${say(SECTIONS[s.type] ?? [s.type, s.type])}`} className="shrink-0 rounded-md p-1 text-carbon-500 hover:bg-carbon-100 hover:text-carbon-900"><Trash2 size={14} /></button>}
                                </li>
                            ))}
                        </ol>
                    </section>
                ))}
            </div>
            {most > 0 && <label className="flex items-center gap-2.5 text-sm font-medium"><Check type="checkbox" checked={pictures} onChange={(e) => setPictures(e.target.checked)} />{tr('Make pictures for the site too', 'أنشئ صورًا للموقع أيضًا')}</label>}
            <div className="flex flex-wrap justify-between gap-3 border-t border-carbon-100 pt-5">
                <Button variant="secondary" onClick={onBack}><ArrowLeft size={15} className="rtl:-scale-x-100" />{tr('Change the description', 'تعديل الوصف')}</Button>
                <Button disabled={out} onClick={onBuild}><Sparkles size={16} />{tr('Approve and build', 'موافق، ابنِ الموقع')}</Button>
            </div>
        </Panel>
    );
}
