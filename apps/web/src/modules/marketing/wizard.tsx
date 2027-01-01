'use client';

import { Check, DateInput, NumberInput } from '@components/Controls';
import axios from 'axios';
import { AlertTriangle, Check as Tick, ImageIcon, Images, RotateCw, Sparkles, Upload, X } from 'lucide-react';
import { ReactNode, useId, useMemo, useRef, useState } from 'react';
import { COUNTRIES } from '@shared/countries';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, inputClass, isoToday, Option, Row, useDialogs, useRun, useWords, Words } from '../kit';
import { messageOf } from '../messages';
import { Choice, Library, marketing, why } from './compose';

export const OBJECTIVES: readonly Option[] = [
    ['AWARENESS', ['Awareness', 'انتشار']], ['TRAFFIC', ['Visits', 'زيارات']], ['ENGAGEMENT', ['Engagement', 'تفاعل']], ['LEADS', ['Leads', 'عملاء محتملون']], ['APP_PROMOTION', ['App installs', 'تثبيت التطبيق']], ['SALES', ['Sales', 'مبيعات']],
];
export const AD_PLATFORMS: readonly Option[] = [['facebook', ['Facebook', 'فيسبوك']], ['instagram', ['Instagram', 'إنستجرام']], ['linkedin', ['LinkedIn', 'لينكدإن']]];
export const PRIORITY: readonly Option[] = [['low', ['Low', 'منخفضة']], ['medium', ['Medium', 'متوسطة']], ['high', ['High', 'عالية']]];
export const CTA: readonly Option[] = [
    ['LEARN_MORE', ['Learn more', 'اعرف المزيد']], ['SHOP_NOW', ['Shop now', 'تسوق الآن']], ['ORDER_NOW', ['Order now', 'اطلب الآن']], ['SIGN_UP', ['Sign up', 'سجّل']], ['SUBSCRIBE', ['Subscribe', 'اشترك']], ['BOOK_NOW', ['Book now', 'احجز الآن']],
    ['CONTACT_US', ['Contact us', 'تواصل معنا']], ['DOWNLOAD', ['Download', 'حمّل']], ['GET_OFFER', ['Get offer', 'احصل على العرض']], ['GET_QUOTE', ['Get quote', 'اطلب عرض سعر']], ['APPLY_NOW', ['Apply now', 'قدّم الآن']],
    ['GET_STARTED', ['Get started', 'ابدأ الآن']], ['WATCH_MORE', ['Watch more', 'شاهد المزيد']], ['DONATE', ['Donate', 'تبرّع']],
];
const GENDERS: readonly Option[] = [['all', ['Everybody', 'الجميع']], ['women', ['Women', 'النساء']], ['men', ['Men', 'الرجال']]];
const LANDING: readonly Option[] = [['website', ['My website', 'موقعي']], ['page', ['My Facebook Page', 'صفحتي على فيسبوك']]];
const plain = (list: string[]): readonly Option[] => list.map((v) => [v, [v, v]] as const);
const FROM = plain(['13', '18', '21', '25', '30', '35', '45', '55']);
const TO = plain(['24', '30', '34', '44', '54', '64', '65+']);
export const ACCOUNT_STATUS = (tr: (en: string, ar: string) => string, s: number): string =>
    s === 1 ? tr('Active', 'نشط') : s === 2 ? tr('Disabled', 'معطّل') : s === 3 || s === 8 ? tr('Unsettled balance', 'رصيد غير مسدّد') : s === 7 ? tr('Under review', 'قيد المراجعة') : s === 9 ? tr('Grace period', 'فترة سماح') : s === 100 || s === 101 ? tr('Closed', 'مغلق') : tr('Unknown', 'غير معروف');

type Step = 'campaign' | 'adset' | 'ads' | 'review';
const STEPS: readonly [Step, Words][] = [['campaign', ['Campaign', 'الحملة']], ['adset', ['Ad set', 'المجموعة الإعلانية']], ['ads', ['Ads', 'الإعلانات']], ['review', ['Review', 'المراجعة']]];
type Slot = { headline: string; primary_text: string; description: string; angle: string; image_url: string | null; image_prompt: string };
const blank = (): Slot[] => Array.from({ length: 3 }, () => ({ headline: '', primary_text: '', description: '', angle: '', image_url: null, image_prompt: '' }));
const whole = (s: Slot): boolean => Boolean(s.headline.trim() && s.primary_text.trim() && s.image_url);
const daysOf = (a: string, b: string): number => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;

export function Input({ label, value, onChange, error, hint, type = 'text', placeholder, max, area, onBlur }: { label: string; value: string; onChange: (v: string) => void; error?: string; hint?: ReactNode; type?: string; placeholder?: string; max?: number; area?: number; onBlur?: () => void }) {
    const id = useId();
    const same = { id, value, placeholder, maxLength: max, onBlur, 'aria-invalid': error ? true : undefined, 'aria-describedby': error || hint ? `${id}-note` : undefined } as const;
    return (
        <div className="min-w-0 space-y-1.5">
            <label htmlFor={id} className="block text-sm font-medium text-carbon-800">{label}</label>
            {area
                ? <textarea {...same} dir="auto" rows={area} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'py-2', error && 'border-error')} />
                : type === 'number' ? <NumberInput {...same} min={0} step="any" onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-10', error && 'border-error')} />
                    : type === 'date' ? <DateInput {...same} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-10', error && 'border-error')} />
                        : <input {...same} dir={type === 'text' ? 'auto' : 'ltr'} type={type} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-10', error && 'border-error')} />}
            {(error || hint) && <p id={`${id}-note`} className={cn('text-xs', error ? 'text-error' : 'text-carbon-500')}>{error || hint}</p>}
        </div>
    );
}

export const useCountryName = (): ((code: string) => string) => {
    const { lang } = useWords();
    return useMemo(() => { const names = new Intl.DisplayNames([lang === 'ar' ? 'ar' : 'en'], { type: 'region' }); return (code) => names.of(code) ?? code; }, [lang]);
};

/** Typing only searches; a country is added when it is chosen, so nothing Meta does not know can get in. */
export function Countries({ value, onChange, error, label }: { value: string[]; onChange: (codes: string[]) => void; error?: string; label: string }) {
    const { tr } = useWords();
    const name = useCountryName();
    const id = useId();
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const found = useMemo(() => {
        const q = query.trim().toLowerCase();
        const rank = (c: string): number => { const n = name(c).toLowerCase(); return c.toLowerCase() === q ? 0 : c.toLowerCase().startsWith(q) ? 1 : n.startsWith(q) ? 2 : n.includes(q) ? 3 : 9; };
        return COUNTRIES.filter((c) => !value.includes(c)).map((c) => [c, rank(c)] as const).filter(([, r]) => !q || r < 9).sort((a, b) => a[1] - b[1] || name(a[0]).localeCompare(name(b[0]))).slice(0, 8).map(([c]) => c);
    }, [query, value, name]);
    const add = (code: string) => { onChange([...value, code]); setQuery(''); setActive(0); };
    return (
        <div className="min-w-0 space-y-1.5">
            <label htmlFor={id} className="block text-sm font-medium text-carbon-800">{label}</label>
            <div className="relative">
                <div className={cn('flex flex-wrap items-center gap-1.5 rounded-lg border bg-card px-2.5 py-2 focus-within:border-carbon-400', error ? 'border-error' : 'border-carbon-200')}>
                    {value.map((c) => (
                        <span key={c} className="inline-flex max-w-full items-center gap-1 rounded-full bg-carbon-100 py-0.5 pe-1 ps-2.5 text-xs font-medium text-carbon-700">
                            <bdi className="truncate">{name(c)}</bdi>
                            <button type="button" aria-label={tr(`Remove ${name(c)}`, `إزالة ${name(c)}`)} onClick={() => onChange(value.filter((x) => x !== c))} className="flex size-6 items-center justify-center rounded-full text-carbon-500 hover:bg-carbon-200 hover:text-carbon-900"><X size={12} /></button>
                        </span>
                    ))}
                    <input
                        id={id} dir="auto" role="combobox" autoComplete="off" aria-expanded={open && found.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={open && found[active] ? `${id}-${found[active]}` : undefined} aria-invalid={error ? true : undefined}
                        value={query} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0); }}
                        onKeyDown={(e) => {
                            if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, found.length - 1)); }
                            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
                            if (e.key === 'Enter') { e.preventDefault(); if (open && found[active]) add(found[active]); }
                            if (e.key === 'Escape') setOpen(false);
                            if (e.key === 'Backspace' && !query) onChange(value.slice(0, -1));
                        }}
                        placeholder={value.length ? '' : tr('Search a country', 'ابحث عن دولة')} className="h-7 min-w-32 flex-1 border-0 bg-transparent p-0 text-sm text-carbon-900 placeholder:text-carbon-400 focus:outline-none focus:ring-0"
                    />
                </div>
                {open && found.length > 0 && (
                    <ul id={`${id}-list`} role="listbox" aria-label={label} className="absolute inset-x-0 z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-carbon-200 bg-card py-1 shadow-lg">
                        {found.map((c, i) => (
                            <li key={c} id={`${id}-${c}`} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); add(c); }} className={cn('flex cursor-pointer items-center gap-2 px-3 py-2 text-sm', i === active && 'bg-carbon-100')}>
                                <span className="w-7 shrink-0 text-xs font-semibold text-carbon-500">{c}</span><bdi className="truncate">{name(c)}</bdi>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            {error && <p className="text-xs text-error">{error}</p>}
        </div>
    );
}

function Title({ children }: { children: ReactNode }) {
    return <h3 className="border-t border-carbon-100 pt-4 text-body-sm font-bold text-carbon-900 first:border-0 first:pt-0">{children}</h3>;
}

function Flip({ checked, onChange, title, hint }: { checked: boolean; onChange: (v: boolean) => void; title: string; hint: string }) {
    return (
        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-carbon-200 p-3">
            <Check type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 shrink-0" />
            <span><span className="block text-sm font-medium text-carbon-900">{title}</span><span className="block text-xs text-carbon-500">{hint}</span></span>
        </label>
    );
}

function SlotCard({ n, slot, ai, busy, ready, bad, onAgain, onChange }: { n: number; slot: Slot; ai: boolean; busy: boolean; ready: boolean; bad: boolean; onAgain: () => void; onChange: (p: Partial<Slot>) => void }) {
    const { tr } = useWords();
    const { busy: sending, run } = useRun();
    const [browsing, setBrowsing] = useState(false);
    const file = useRef<HTMLInputElement>(null);
    const upload = (f: File) => { const form = new FormData(); form.append('file', f); void run('up', () => axios.post<Row>('/api/media/upload', form)).then((r) => r && onChange({ image_url: r.data.url })); };
    const name = tr(`Ad ${n}`, `إعلان ${n}`);
    return (
        <section aria-label={name} aria-busy={busy || undefined} className={cn('space-y-4 rounded-xl border p-4', bad && !whole(slot) ? 'border-error' : 'border-carbon-200')}>
            <header className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-bold">{name}</h4>
                {whole(slot) ? <Badge tone="good">{tr('Ready', 'جاهز')}</Badge> : bad && <span className="text-xs text-error">{tr('Needs a headline, a text and a picture', 'يحتاج عنوانًا ونصًا وصورة')}</span>}
                {ai && <Button type="button" variant="ghost" size="sm" className="ms-auto" loading={busy} disabled={!ready} onClick={onAgain}><RotateCw size={14} />{tr('Write again', 'كتابة من جديد')}</Button>}
            </header>
            <div className="grid gap-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
                <div className="space-y-2">
                    {slot.image_url ? <img src={slot.image_url} alt={tr(`Picture of ad ${n}`, `صورة الإعلان ${n}`)} className="aspect-square w-32 rounded-lg border border-carbon-200 object-cover" /> : <span className="flex aspect-square w-32 items-center justify-center rounded-lg bg-carbon-100 text-carbon-400"><ImageIcon size={22} aria-hidden /></span>}
                    <div className="flex flex-wrap gap-1">
                        <Button type="button" variant="secondary" size="sm" className="px-2" aria-expanded={browsing} aria-label={tr('Picture from the library', 'صورة من المكتبة')} onClick={() => setBrowsing(!browsing)}><Images size={15} /></Button>
                        <Button type="button" variant="secondary" size="sm" className="px-2" loading={sending === 'up'} aria-label={tr('Upload a picture', 'رفع صورة')} onClick={() => file.current?.click()}><Upload size={15} /></Button>
                    </div>
                    <input ref={file} type="file" accept="image/*" aria-label={tr(`Picture file of ad ${n}`, `ملف صورة الإعلان ${n}`)} tabIndex={-1} className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} />
                </div>
                <div className="space-y-3">
                    <Input label={tr('Headline', 'العنوان')} value={slot.headline} max={40} onChange={(headline) => onChange({ headline })} />
                    <Input label={tr('Text', 'النص')} value={slot.primary_text} max={125} area={2} onChange={(primary_text) => onChange({ primary_text })} />
                    <Input label={tr('Line under the headline', 'السطر أسفل العنوان')} value={slot.description} max={30} onChange={(description) => onChange({ description })} />
                </div>
            </div>
            {browsing && <div className="max-h-80 overflow-y-auto rounded-xl border border-carbon-200 p-3"><Library pictures onPick={(m) => { onChange({ image_url: m.url }); setBrowsing(false); }} /></div>}
        </section>
    );
}

/** From the goal to three finished ads. Nothing is kept until the last button, and nothing is spent even then. */
export default function Wizard({ info, onClose, onMade }: { info: Row; onClose: () => void; onMade: () => void }) {
    const { tr, label, num, money, say, day, lang } = useWords();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const country = useCountryName();
    const [key] = useState(() => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`);
    const [step, setStep] = useState<Step>('campaign');
    const [tried, setTried] = useState<Step[]>([]);
    const [form, setForm] = useState({
        name: '', platform: 'facebook', objective: 'AWARENESS', priority: 'medium', account: (info.selected ?? '') as string, budget: '', start: isoToday(1), end: '', gender: 'all', from: '18', to: '65+', places: '', interests: '', notes: '',
        check: '3', threshold: '40', brief: '', landing: 'website', link: '', cta: '', offer: '', tags: '',
    });
    const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
    const [countries, setCountries] = useState<string[]>([]);
    const [optimize, setOptimize] = useState(false);
    const [boost, setBoost] = useState(false);
    const [ai, setAi] = useState<boolean>(info.ai_ready);
    // Each way keeps its own three, so changing the way never throws work away.
    const [written, setWritten] = useState<Slot[]>(blank);
    const [own, setOwn] = useState<Slot[]>(blank);
    const slots = ai ? written : own;
    const setSlots = ai ? setWritten : setOwn;
    const account = info.accounts.find((a: Row) => a.id === form.account) as Row | undefined;
    const cash = (n: number): string => (account?.currency ? money(n, account.currency) : num(n, 2));
    const budget = Number(form.budget) || 0;
    const length = form.start && form.end ? daysOf(form.start, form.end) : 0;
    const link = form.link.trim();

    const missing: Record<Step, string[]> = {
        campaign: [!form.name.trim() && 'name', info.accounts.length > 0 && !form.account && 'account'].filter(Boolean) as string[],
        adset: [budget <= 0 && 'budget', !form.start && 'start', length < 1 && 'end', !countries.length && 'countries'].filter(Boolean) as string[],
        ads: [!form.brief.trim() && 'brief', form.landing === 'website' && !/^https?:\/\/\S+\.\S+/i.test(link) && 'link', !form.cta && 'cta', !slots.every(whole) && 'slots'].filter(Boolean) as string[],
        review: [],
    };
    const needed = tr('This field is required.', 'هذا الحقل مطلوب.');
    const err = (s: Step, k: string, text = needed): string | undefined => (tried.includes(s) && missing[s].includes(k) ? text : undefined);
    const go = (from: Step, to: Step) => { if (missing[from].length) setTried((t) => [...t, from]); else setStep(to); };
    const open = STEPS.filter(([s]) => missing[s].length);

    const audience = [
        (form.gender !== 'all' || form.from !== '18' || form.to !== '65+') && `${label(GENDERS, form.gender)} ${form.from}–${form.to}`, form.places.trim(), form.interests.trim() && `${tr('Interests', 'الاهتمامات')}: ${form.interests.trim()}`, form.notes.trim(),
    ].filter(Boolean).join(' · ').slice(0, 255);
    const description = [
        form.brief.trim(), form.offer.trim() && `${tr('Offer', 'العرض')}: ${form.offer.trim()}`, form.landing === 'website' && link && `${tr('Landing page', 'صفحة الوصول')}: ${link}`, form.cta && `${tr('Button', 'الزر')}: ${label(CTA, form.cta)}`,
    ].filter(Boolean).join('\n').slice(0, 1000);

    const canWrite = info.ai_ready && Boolean(form.brief.trim() && form.name.trim());
    const write = (index: number | null) => run(index === null ? 'all' : `s${index}`, async () => {
        const r = await marketing('generate_campaign_ads', { name: form.name.trim(), objective: form.objective, platform: form.platform, description, target_countries: countries, count: index === null ? 3 : 1 });
        const made = (r.ads as Row[]).map((a): Slot => ({ headline: a.headline, primary_text: a.primary_text, description: a.description ?? '', angle: a.angle ?? '', image_url: a.image_url, image_prompt: a.image_prompt ?? '' }));
        setWritten((old) => old.map((s, i) => (index === null ? (made[i] ?? s) : i === index ? (made[0] ?? s) : s)));
        if (r.ai_failure) notice(why(tr, r.ai_error), false);
    });

    const create = () => run('create', async () => {
        const r = await marketing('build_campaign', {
            name: form.name.trim(), product: form.name.trim(), objective: form.objective, platform: form.platform, priority: form.priority, budget_daily: budget, duration_days: length, start_date: form.start, end_date: form.end, auto_optimize: optimize,
            optimization_check_days: Math.max(1, Math.round(Number(form.check)) || 3), budget_shift_threshold: Math.min(1, Math.max(0, (Number(form.threshold) || 40) / 100)), boost_leading_posts: boost, description, audience,
            tags: form.tags.split(/[,،]/).map((t) => t.trim()).filter(Boolean), ad_account_id: form.account || null, target_age_min: Number(form.from), target_age_max: form.to === '65+' ? 65 : Number(form.to), target_genders: form.gender, target_countries: countries,
            landing_url: form.landing === 'website' ? link : null, conversion_type: form.landing, idempotency_key: key, ads: slots.map((s) => ({ ...s, cta: form.cta })),
        });
        const made = r.campaigns[0] as Row;
        // It is put on Meta at once, paused. When that fails the campaign is still safe here, and launching it tries again.
        let note = tr('Saved as a draft.', 'حُفظت كمسودة.');
        if (info.connected && form.platform !== 'linkedin') {
            try {
                await marketing('publish_campaign', { campaign_id: made.campaign_id, activate: false });
                note = tr('Saved as a draft and put on Meta, paused. Nothing is spent until you turn it on.', 'حُفظت كمسودة وأُنشئت على Meta متوقفة. لن يُصرف شيء حتى تشغّلها.');
            } catch (e) {
                const said = messageOf(e, lang);
                notice(tr(`Saved here, but Meta did not take it yet: ${said}`, `حُفظت هنا، لكن Meta لم تقبلها بعد: ${said}`), false);
                return true;
            }
        }
        notice(note);
        return true;
    }).then((ok) => { if (ok) onMade(); });

    const touched = Boolean(form.name.trim() || form.brief.trim() || link || form.budget || form.end || countries.length || [...written, ...own].some((s) => s.headline || s.primary_text || s.image_url));
    const leave = () => (touched ? dialogs.confirm(tr('Discard this campaign?', 'تجاهل هذه الحملة؟'), tr('Everything you entered will be lost.', 'سيضيع كل ما أدخلته.'), tr('Discard', 'تجاهل'), () => Promise.resolve(), () => { dialogs.close(); onClose(); }) : onClose());
    const foot = (back: () => void, next: () => void, words: string, first = false) => (
        <div className="flex justify-between gap-2 border-t border-carbon-100 pt-4"><Button variant="secondary" onClick={back}>{first ? tr('Cancel', 'إلغاء') : tr('Back', 'رجوع')}</Button><Button onClick={next}>{words}</Button></div>
    );
    const fact = (name: string, value: ReactNode) => <div className="min-w-0"><dt className="text-xs text-carbon-500">{name}</dt><dd dir="auto" className="text-sm font-medium [overflow-wrap:anywhere]">{value}</dd></div>;
    const at = STEPS.findIndex(([s]) => s === step);
    return (
        <Panel title={tr('New ad campaign', 'حملة إعلانية جديدة')} action={<Button variant="ghost" size="sm" className="px-2" aria-label={tr('Close', 'إغلاق')} onClick={leave}><X size={16} /></Button>}>
            <div className="mx-auto max-w-3xl space-y-5">
                <ol className="flex flex-wrap gap-x-5 gap-y-2" aria-label={tr('Steps', 'الخطوات')}>
                    {STEPS.map(([s, words], i) => (
                        <li key={s} aria-current={s === step ? 'step' : undefined} className={cn('flex items-center gap-2 text-body-sm', s === step ? 'font-semibold text-carbon-900' : 'text-carbon-500')}>
                            <span className={cn('flex size-6 items-center justify-center rounded-full text-xs font-bold tabular-nums', i <= at ? 'bg-carbon-900 text-carbon-0' : 'bg-carbon-100')}>{i < at ? <Tick size={13} aria-hidden /> : num(i + 1)}</span>{say(words)}
                        </li>
                    ))}
                </ol>

                {step === 'campaign' && (
                    <div className="space-y-4">
                        <Input label={tr('Name of the campaign or product', 'اسم الحملة أو المنتج')} value={form.name} max={180} onChange={set('name')} error={err('campaign', 'name')} />
                        <div className="grid gap-3 sm:grid-cols-3">
                            <Choice label={tr('Network', 'الشبكة')} value={form.platform} options={AD_PLATFORMS} onChange={set('platform')} />
                            <Choice label={tr('Goal', 'الهدف')} value={form.objective} options={OBJECTIVES} onChange={set('objective')} />
                            <Choice label={tr('Priority', 'الأولوية')} value={form.priority} options={PRIORITY} onChange={set('priority')} />
                        </div>
                        {form.platform === 'linkedin' && <p role="note" className="text-body-sm text-carbon-600">{tr('The ads are written and kept here. Launch them from the LinkedIn Ads Manager.', 'تُكتب الإعلانات وتُحفظ هنا. شغّلها من مدير إعلانات لينكدإن.')}</p>}
                        {info.accounts.length > 0 ? (
                            <div className="space-y-1.5">
                                <Choice label={tr('Ad account', 'الحساب الإعلاني')} value={form.account} options={[['', ['Choose an account', 'اختر حسابًا']], ...info.accounts.map((a: Row) => { const text = `${a.name} — ${ACCOUNT_STATUS(tr, a.status)}`; return [a.id, [text, text]] as Option; })]} onChange={set('account')} />
                                {err('campaign', 'account') && <p className="text-xs text-error">{needed}</p>}
                                {account && !account.active && <p role="alert" className="flex items-start gap-2 text-body-sm text-carbon-700"><AlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" />{tr('This account cannot show ads now. The campaign can be prepared, but it cannot start until that is solved in Meta Ads Manager.', 'هذا الحساب لا يمكنه عرض الإعلانات الآن. يمكن تجهيز الحملة، لكنها لن تبدأ حتى تُحل المشكلة في مدير إعلانات Meta.')}</p>}
                            </div>
                        ) : <p role="note" className="rounded-lg bg-carbon-100 px-3 py-2 text-body-sm text-carbon-700">{tr('No ad account is connected yet. You can prepare the campaign now and launch it after you connect Meta.', 'لا يوجد حساب إعلاني مربوط بعد. يمكنك تجهيز الحملة الآن وتشغيلها بعد ربط Meta.')}</p>}
                        {foot(leave, () => go('campaign', 'adset'), tr('Next: ad set', 'التالي: المجموعة الإعلانية'), true)}
                    </div>
                )}

                {step === 'adset' && (
                    <div className="space-y-4">
                        <Title>{tr('Budget and dates', 'الميزانية والمواعيد')}</Title>
                        <div className="grid gap-3 sm:grid-cols-3">
                            <Input label={account?.currency ? tr(`Daily budget (${account.currency})`, `الميزانية اليومية (${account.currency})`) : tr('Daily budget', 'الميزانية اليومية')} type="number" value={form.budget} onChange={set('budget')} error={err('adset', 'budget', tr('Enter a budget above zero.', 'أدخل ميزانية أكبر من صفر.'))} />
                            <Input label={tr('First day', 'أول يوم')} type="date" value={form.start} onChange={set('start')} error={err('adset', 'start')} />
                            <Input label={tr('Last day', 'آخر يوم')} type="date" value={form.end} onChange={set('end')} error={err('adset', 'end', form.end ? tr('The last day is before the first.', 'آخر يوم يسبق أول يوم.') : needed)} />
                        </div>
                        {budget > 0 && length > 0 && <p className="rounded-lg bg-carbon-100 px-3 py-2 text-body-sm tabular-nums text-carbon-800">{tr(`At most ${cash(budget * length)} in ${num(length)} days`, `بحد أقصى ${cash(budget * length)} خلال ${num(length)} يوم`)}</p>}
                        <Title>{tr('Audience', 'الجمهور')}</Title>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                            <Choice label={tr('Gender', 'النوع')} value={form.gender} options={GENDERS} onChange={set('gender')} />
                            <Choice label={tr('Age from', 'العمر من')} value={form.from} options={FROM} onChange={set('from')} />
                            <Choice label={tr('Age to', 'العمر إلى')} value={form.to} options={TO.filter(([v]) => v === '65+' || Number(v) >= Number(form.from))} onChange={set('to')} />
                        </div>
                        <Countries label={tr('Countries', 'الدول')} value={countries} onChange={setCountries} error={err('adset', 'countries')} />
                        <p className="text-xs text-carbon-500">{tr('Gender, age and countries decide who sees the ads. What follows is only a description for the texts.', 'النوع والعمر والدول تحدد من يرى الإعلانات. ما يلي وصف يساعد في كتابة النصوص فقط.')}</p>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Input label={tr('Cities', 'المدن')} value={form.places} max={120} onChange={set('places')} />
                            <Input label={tr('Interests', 'الاهتمامات')} value={form.interests} max={120} onChange={set('interests')} />
                        </div>
                        <Input label={tr('Notes about the audience', 'ملاحظات عن الجمهور')} value={form.notes} max={200} onChange={set('notes')} />
                        <Title>{tr('Automatic care', 'العناية التلقائية')}</Title>
                        <Flip checked={optimize} onChange={setOptimize} title={tr('Pause weak ads by itself', 'إيقاف الإعلانات الضعيفة تلقائيًا')} hint={tr('Their share goes to the ads that do well. The campaign never spends more than its budget.', 'يذهب نصيبها إلى الإعلانات الناجحة. لا تصرف الحملة أكثر من ميزانيتها أبدًا.')} />
                        {optimize && <div className="grid gap-3 sm:grid-cols-2"><Input label={tr('Look every (days)', 'المراجعة كل (أيام)')} type="number" value={form.check} onChange={set('check')} /><Input label={tr('Pause below this score (%)', 'الإيقاف تحت هذه الدرجة (%)')} type="number" value={form.threshold} onChange={set('threshold')} /></div>}
                        <Flip checked={boost} onChange={setBoost} title={tr('Suggest my best posts to boost', 'اقتراح أفضل منشوراتي للترويج')} hint={tr('You decide about each one. None is boosted by itself.', 'أنت من يقرر لكل منشور. لا يُروَّج شيء تلقائيًا.')} />
                        {foot(() => setStep('campaign'), () => go('adset', 'ads'), tr('Next: ads', 'التالي: الإعلانات'))}
                    </div>
                )}

                {step === 'ads' && (
                    <div className="space-y-4">
                        <Input label={tr('What is the campaign about?', 'عمّ تتحدث الحملة؟')} area={3} max={600} value={form.brief} onChange={set('brief')} error={err('ads', 'brief')} />
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Choice label={tr('Where do clicks go?', 'إلى أين تذهب النقرات؟')} value={form.landing} options={LANDING} onChange={set('landing')} />
                            <div className="space-y-1.5"><Choice label={tr('Button', 'الزر')} value={form.cta} options={[['', ['Choose a button', 'اختر زرًا']], ...CTA]} onChange={set('cta')} />{err('ads', 'cta') && <p className="text-xs text-error">{needed}</p>}</div>
                        </div>
                        {form.landing === 'website' && <Input label={tr('Web address', 'عنوان الصفحة')} type="url" max={500} placeholder="https://" value={form.link} onChange={set('link')} error={err('ads', 'link', tr('Enter a full web address.', 'أدخل عنوانًا كاملًا.'))} />}
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Input label={tr('Offer', 'العرض')} value={form.offer} max={200} onChange={set('offer')} />
                            <Input label={tr('Tags', 'الوسوم')} value={form.tags} max={300} onChange={set('tags')} hint={tr('Put a comma between them.', 'افصل بينها بفاصلة.')} />
                        </div>
                        <Title>{tr('The three ads', 'الإعلانات الثلاثة')}</Title>
                        <div role="radiogroup" aria-label={tr('How to make them', 'طريقة الإعداد')} className="grid gap-2 sm:grid-cols-2">
                            {([[true, tr('Written by AI', 'بالذكاء الاصطناعي'), tr('Texts and pictures from your description.', 'نصوص وصور من وصفك.')], [false, tr('My own', 'أكتبها بنفسي'), tr('Your pictures and your words.', 'صورك وكلماتك.')]] as const).map(([v, title, hint]) => (
                                <label key={title} className={cn('flex cursor-pointer items-start gap-2.5 rounded-lg border p-3', ai === v ? 'border-carbon-900' : 'border-carbon-200')}><Check type="radio" name="how" checked={ai === v} onChange={() => setAi(v)} className="mt-0.5" /><span><span className="block text-sm font-medium">{title}</span><span className="block text-xs text-carbon-500">{hint}</span></span></label>
                            ))}
                        </div>
                        {ai && (
                            <div className="flex flex-wrap items-center gap-3">
                                <Button variant="secondary" loading={busy === 'all'} disabled={!canWrite || busy !== null} onClick={() => void write(null)}><Sparkles size={16} />{tr('Write 3 ads', 'كتابة 3 إعلانات')}</Button>
                                <p className="text-xs text-carbon-500">{!info.ai_ready ? tr('The AI is not set up yet.', 'الذكاء الاصطناعي غير مُعد بعد.') : busy === 'all' ? tr('This can take a minute.', 'قد يستغرق ذلك دقيقة.') : tr('Nothing is saved until you create the campaign.', 'لا يُحفظ شيء حتى تنشئ الحملة.')}</p>
                            </div>
                        )}
                        {slots.map((s, i) => <SlotCard key={`${ai}-${i}`} n={i + 1} slot={s} ai={ai} busy={busy === 'all' || busy === `s${i}`} ready={canWrite && busy === null} bad={tried.includes('ads')} onAgain={() => void write(i)} onChange={(p) => setSlots((old) => old.map((x, j) => (j === i ? { ...x, ...p } : x)))} />)}
                        {err('ads', 'slots') && <p role="alert" className="text-body-sm text-error">{tr('All three ads need a headline, a text and a picture.', 'تحتاج الإعلانات الثلاثة إلى عنوان ونص وصورة.')}</p>}
                        {foot(() => setStep('adset'), () => go('ads', 'review'), tr('Next: review', 'التالي: المراجعة'))}
                    </div>
                )}

                {step === 'review' && (
                    <div className="space-y-5">
                        {open.length > 0 && <div role="alert" className="flex flex-wrap items-center gap-2 text-body-sm text-error">{tr('Not complete yet:', 'غير مكتمل بعد:')}{open.map(([s, words]) => <Button key={s} variant="secondary" size="sm" onClick={() => setStep(s)}>{say(words)}</Button>)}</div>}
                        <div><h3 dir="auto" className="text-lg font-bold [overflow-wrap:anywhere]">{form.name}</h3><p className="mt-1 flex flex-wrap gap-2"><Badge>{label(AD_PLATFORMS, form.platform)}</Badge><Badge>{label(OBJECTIVES, form.objective)}</Badge>{form.priority !== 'medium' && <Badge tone={form.priority === 'high' ? 'warn' : 'neutral'}>{`${tr('Priority', 'الأولوية')}: ${label(PRIORITY, form.priority)}`}</Badge>}</p></div>
                        <dl className="grid grid-cols-1 gap-4 rounded-xl bg-carbon-50 p-4 sm:grid-cols-2">
                            {fact(tr('Budget', 'الميزانية'), tr(`${cash(budget)} a day, at most ${cash(budget * length)}`, `${cash(budget)} يوميًا، بحد أقصى ${cash(budget * length)}`))}
                            {fact(tr('Dates', 'المواعيد'), `${day(form.start)} – ${day(form.end)}`)}
                            {account && fact(tr('Ad account', 'الحساب الإعلاني'), `${account.name} — ${ACCOUNT_STATUS(tr, account.status)}`)}
                            {fact(tr('Shown to', 'يظهر لـ'), `${label(GENDERS, form.gender)} · ${form.from}–${form.to} · ${countries.map(country).join(tr(', ', '، '))}`)}
                            {fact(tr('Clicks go to', 'النقرات تذهب إلى'), form.landing === 'website' ? link : label(LANDING, 'page'))}
                            {fact(tr('Button', 'الزر'), label(CTA, form.cta))}
                            {fact(tr('Automatic care', 'العناية التلقائية'), optimize ? tr(`Every ${form.check} days`, `كل ${form.check} أيام`) : tr('Off', 'متوقفة'))}
                            {audience && fact(tr('About the audience', 'عن الجمهور'), audience)}
                            {form.offer.trim() && fact(tr('Offer', 'العرض'), form.offer.trim())}
                            {form.tags.trim() && fact(tr('Tags', 'الوسوم'), form.tags.trim())}
                        </dl>
                        <ul className="space-y-3">
                            {slots.map((s, i) => <li key={i} className="flex gap-3 rounded-xl border border-carbon-200 p-3">{s.image_url && <img src={s.image_url} alt="" className="size-16 shrink-0 rounded-lg object-cover" />}<div className="min-w-0"><p dir="auto" className="text-sm font-semibold [overflow-wrap:anywhere]">{s.headline}</p><p dir="auto" className="text-body-sm text-carbon-600 [overflow-wrap:anywhere]">{s.primary_text}</p></div></li>)}
                        </ul>
                        <div className="flex justify-between gap-2 border-t border-carbon-100 pt-4"><Button variant="secondary" onClick={() => setStep('ads')}>{tr('Back', 'رجوع')}</Button><Button disabled={open.length > 0} loading={busy === 'create'} onClick={() => void create()}>{tr('Create as a draft', 'إنشاء كمسودة')}</Button></div>
                    </div>
                )}
            </div>
        </Panel>
    );
}
