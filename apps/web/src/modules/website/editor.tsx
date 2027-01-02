'use client';

/** A site being built: said in words on one side, or changed by hand, with the site itself beside it. */
import { askFirst } from '@components/UI/Ask';
import { Check, ColorInput, Select, TextArea } from '@components/Controls';
import axios from 'axios';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Eye, EyeOff, ExternalLink, Globe, ImagePlus, Monitor, Palette, Pencil, Plus, Send, Smartphone, Sparkles, Tablet, Trash2, Undo2, X } from 'lucide-react';
import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Back, Badge, inputClass, post, Row, ShareLink, useDialogs, useIsAdmin, useIsManager, useRun, useWords, Words } from '../kit';
import { Used } from './build';
import { Device, DEVICES, Preview } from './frame';
import { SECTIONS } from './names';

export function SiteEditor({ initial, about, onClose }: { initial: Row; about: Row; onClose: () => void }) {
    const { tr, say } = useWords();
    const manager = useIsManager();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const [site, setSite] = useState<Row>(initial);
    const [allowance, setAllowance] = useState<Row>(initial.allowance ?? about.allowance);
    const [picked, setPicked] = useState<string | null>(null);
    const [active, setActive] = useState<string | null>(null);
    const [device, setDevice] = useState<Device>('desktop');
    const [open, setOpen] = useState<'add' | 'brand' | null>(null);
    const panel = useRef<HTMLDivElement>(null);
    const base = `/api/website/sites/${site.id}`;
    const pages: Row[] = site.structure.pages;
    const page = pages.find((p) => p.id === active) ?? pages[0];
    const home = pages.find((p) => p.sections.some((s: Row) => s.id === picked));
    const section: Row | undefined = home?.sections.find((s: Row) => s.id === picked);

    /** The answer to every change is the whole site as it is now. */
    const send = (path: string, body: object = {}, key = path) => run(key, () => post(`${base}/${path}`, body)).then((r) => {
        if (r) { setSite(r); if (r.allowance) setAllowance(r.allowance); }
        return r;
    });
    const pick = (id: string | null) => {
        setPicked(id);
        const at = id && pages.find((p) => p.sections.some((s: Row) => s.id === id));
        if (at) setActive(at.id);
        // On a phone the fields are above the site.
        if (id && window.innerWidth < 1024) panel.current?.scrollIntoView({ block: 'start' });
    };

    // Pictures are made in the background, a few at a time.
    const working = site.images.state === 'working';
    useEffect(() => {
        if (!working) return;
        const timer = setInterval(() => void axios.get<Row>(base).then(({ data }) => {
            if (data.images.left === site.images.left && data.images.state === 'working') return;
            setSite(data);
            if (data.images.state === 'failed') notice(data.images.error === 'quota_reached' ? tr('The AI allowance ran out before all the pictures were made.', 'انتهى رصيد الذكاء الاصطناعي قبل إكمال كل الصور.') : tr('Some pictures could not be made. You can try again.', 'تعذر إنشاء بعض الصور. يمكنك المحاولة مرة أخرى.'), false);
        }, () => undefined), 4000);
        return () => clearInterval(timer);
    }, [working, base, site.images.left]); // eslint-disable-line react-hooks/exhaustive-deps

    const live = site.site_status === 'live';
    const publish = () => dialogs.open(tr('Publish the site', 'نشر الموقع'), <Publish site={site} onDone={(r) => setSite(r)} />);
    const move = (dir: -1 | 1) => {
        const order = pages.map((p) => p.id);
        const from = order.indexOf(page.id);
        [order[from], order[from + dir]] = [order[from + dir], order[from]];
        void send('pages/reorder', { order }, 'pages');
    };
    const locked = busy !== null;
    const at = pages.indexOf(page);

    return (
        <>
            <Back onClick={onClose} />
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2"><h2 dir="auto" className="min-w-0 truncate font-display text-xl font-bold">{site.name}</h2><Badge tone={live ? 'good' : 'neutral'}>{live ? tr('Published', 'منشور') : tr('Draft', 'مسودة')}</Badge></div>
                <div className="flex flex-wrap gap-2">
                    {manager && <Button size="sm" variant="secondary" disabled={!site.can_undo || locked} loading={busy === 'undo'} onClick={() => void send('undo')}><Undo2 size={14} />{tr('Undo', 'تراجع')}</Button>}
                    {site.published_url && <a href={site.published_url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium hover:bg-carbon-100"><ExternalLink size={14} />{tr('Visit', 'زيارة')}</a>}
                    {admin && about.access.hosting && <Button size="sm" disabled={locked} onClick={publish}><Globe size={14} />{live ? tr('Publishing', 'النشر') : tr('Publish', 'نشر')}</Button>}
                </div>
            </div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
                <div ref={panel} className="scroll-mt-20 space-y-5">
                    {manager && section && (
                        <Inspector
                            key={section.id} section={section} busy={locked} first={home!.sections[0].id === section.id} last={home!.sections.at(-1).id === section.id}
                            onSave={(changes) => send('sections/update', { el: section.id, changes }, 'save')} saving={busy === 'save'}
                            onMove={(dir) => void send('sections/move', { el: section.id, dir }, 'move')} onClose={() => setPicked(null)}
                            onRemove={() => void send('sections/remove', { el: section.id }, 'remove').then((r) => r && setPicked(null))}
                            onImprove={() => void send('edit', { instruction: `Improve the section with id "${section.id}" (${section.type}): sharper, clearer words. Change nothing else.` }, 'edit')}
                        />
                    )}
                    <Talk messages={site.messages} busy={locked} sending={busy === 'edit'} write={manager} allowance={allowance} onSend={(instruction) => send('edit', { instruction })} />
                </div>
                <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <div role="group" aria-label={tr('Pages', 'الصفحات')} className="flex min-w-0 flex-wrap gap-1">
                            {pages.map((p) => <button key={p.id} type="button" aria-pressed={p.id === page.id} onClick={() => { setPicked(null); setActive(p.id); }} dir="auto" className={cn('max-w-44 truncate rounded-lg px-3 py-1.5 text-body-sm font-medium', p.id === page.id ? 'bg-carbon-900 text-carbon-0' : 'hover:bg-carbon-100')}>{p.nav_label || p.title}</button>)}
                        </div>
                        {manager && (
                            <div className="flex gap-0.5">
                                <Tool label={tr('Add a page', 'إضافة صفحة')} disabled={locked} onClick={() => dialogs.form(tr('Add a page', 'إضافة صفحة'), { fields: [{ name: 'title', label: ['Name of the page', 'اسم الصفحة'], required: true }], submit: tr('Add', 'إضافة'), save: (body) => post(`${base}/pages/add`, body), onDone: (r) => { setSite(r); setPicked(null); setActive(r.structure.pages.at(-1).id); } })}><Plus size={16} /></Tool>
                                <Tool label={tr('Rename the page', 'تغيير اسم الصفحة')} disabled={locked} onClick={() => dialogs.form(tr('Rename the page', 'تغيير اسم الصفحة'), { fields: [{ name: 'title', label: ['Name of the page', 'اسم الصفحة'], required: true }, { name: 'nav_label', label: ['Name in the menu', 'الاسم في القائمة'], hint: ['Short. Leave it as it is to follow the name of the page.', 'اسم قصير. اتركه كما هو ليتبع اسم الصفحة.'] }], initial: page, save: (body) => post(`${base}/pages/rename`, { page: page.id, title: body.title, ...(body.nav_label !== page.nav_label ? { nav_label: body.nav_label } : {}) }), onDone: setSite })}><Pencil size={15} /></Tool>
                                <Tool label={tr('Move the page earlier', 'تقديم الصفحة')} disabled={locked || at === 0} onClick={() => move(-1)}><ArrowLeft size={16} className="rtl:-scale-x-100" /></Tool>
                                <Tool label={tr('Move the page later', 'تأخير الصفحة')} disabled={locked || at === pages.length - 1} onClick={() => move(1)}><ArrowRight size={16} className="rtl:-scale-x-100" /></Tool>
                                <Tool label={tr('Delete the page', 'حذف الصفحة')} disabled={locked || pages.length < 2} onClick={() => dialogs.confirm(tr('Delete the page', 'حذف الصفحة'), tr(`Delete “${page.title}” with everything in it? You can undo this.`, `هل تريد حذف «${page.title}» بكل ما فيها؟ يمكنك التراجع عن ذلك.`), tr('Delete', 'حذف'), () => post(`${base}/pages/remove`, { page: page.id }).then(setSite), () => setPicked(null))}><Trash2 size={15} /></Tool>
                            </div>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-2">
                            {manager && <Button size="sm" variant="secondary" aria-expanded={open === 'add'} onClick={() => setOpen(open === 'add' ? null : 'add')}><Plus size={14} />{tr('Add a section', 'إضافة قسم')}</Button>}
                            {manager && <Button size="sm" variant="secondary" aria-expanded={open === 'brand'} onClick={() => setOpen(open === 'brand' ? null : 'brand')}><Palette size={14} />{tr('Colours and font', 'الألوان والخط')}</Button>}
                            {manager && (site.images.missing > 0 || working) && <Button size="sm" variant="secondary" loading={busy === 'images' || working} disabled={locked} onClick={() => void send('images').then((r) => r?.budget_reached && notice(tr('The AI budget for sites is used up for this month.', 'انتهت ميزانية الذكاء الاصطناعي للمواقع لهذا الشهر.'), false))}><ImagePlus size={14} />{working ? tr(`Making pictures, ${site.images.left} left`, `جارٍ إنشاء الصور، متبقٍ ${site.images.left}`) : tr(`Make ${site.images.missing} pictures`, `أنشئ الصور الناقصة (${site.images.missing})`)}</Button>}
                        </div>
                        <div role="group" aria-label={tr('Size of the screen', 'حجم الشاشة')} className="hidden gap-0.5 sm:flex">
                            {(Object.keys(DEVICES) as Device[]).map((d) => { const [name, Icon] = ({ desktop: [tr('Computer', 'كمبيوتر'), Monitor], tablet: [tr('Tablet', 'جهاز لوحي'), Tablet], phone: [tr('Phone', 'هاتف'), Smartphone] } as const)[d]; return <Tool key={d} label={name} pressed={device === d} onClick={() => setDevice(d)}><Icon size={16} /></Tool>; })}
                        </div>
                    </div>
                    {open === 'add' && (
                        <div className="rounded-xl border border-carbon-200 bg-card p-4">
                            <p className="mb-3 text-body-sm text-carbon-600">{tr('It goes at the end of this page. You can move it after.', 'يُضاف في نهاية هذه الصفحة، ويمكنك نقله بعد ذلك.')}</p>
                            <div className="flex flex-wrap gap-2">{about.sections.map((type: string) => <Button key={type} size="sm" variant="secondary" disabled={locked} onClick={() => void send('sections/add', { page: page.id, type }, 'add').then((r) => { if (!r) return; setOpen(null); setPicked(r.structure.pages.find((p: Row) => p.id === page.id)?.sections.at(-1)?.id ?? null); })}>{say(SECTIONS[type] ?? [type, type])}</Button>)}</div>
                        </div>
                    )}
                    {open === 'brand' && <Brand brand={site.brand ?? {}} name={site.name} fonts={about.fonts} busy={busy === 'brand'} onSave={(body) => void send('brand', body).then((r) => r && setOpen(null))} />}
                    <Preview html={site.preview_html} title={tr('The site', 'الموقع')} device={device} picked={picked} page={page.id} onPick={pick} />
                    {manager && <p className="text-xs text-carbon-500">{tr('Press any part of the site to change it by hand.', 'اضغط على أي جزء من الموقع لتعديله يدويًا.')}</p>}
                </div>
            </div>
        </>
    );
}

function Tool({ label, pressed, children, ...props }: { label: string; pressed?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
    return <button type="button" aria-label={label} title={label} aria-pressed={pressed} {...props} className={cn('inline-flex size-8 items-center justify-center rounded-lg text-carbon-600 hover:bg-carbon-100 hover:text-carbon-900 disabled:opacity-40', pressed && 'bg-carbon-100 text-carbon-900')}>{children}</button>;
}

/* ── In words ─────────────────────────────────────────────────────────── */

function Talk({ messages, busy, sending, write, allowance, onSend }: { messages: Row[]; busy: boolean; sending: boolean; write: boolean; allowance: Row; onSend: (text: string) => Promise<unknown> }) {
    const { tr } = useWords();
    const [text, setText] = useState('');
    const [said, setSaid] = useState<string | null>(null);
    const list = useRef<HTMLDivElement>(null);
    useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [messages.length, sending]);
    const submit = async () => {
        const value = text.trim();
        if (value.length < 2 || busy) return;
        setSaid(value);
        setText('');
        // What could not be done comes back to be sent again.
        if (!(await onSend(value))) setText(value);
        setSaid(null);
    };
    const bubble = (mine: boolean) => cn('max-w-[88%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-body-sm [overflow-wrap:anywhere]', mine ? 'ms-auto bg-carbon-900 text-carbon-0' : 'bg-carbon-100');
    return (
        <Panel title={tr('Say what to change', 'قل ما تريد تعديله')} bodyClassName="p-0">
            <div ref={list} role="log" className="max-h-[42vh] space-y-2 overflow-y-auto p-4">
                {!messages.length && !said && <p className="text-body-sm text-carbon-500">{tr('One request at a time, such as: make the colours warmer and add our opening hours.', 'طلب واحد في كل مرة، مثل: اجعل الألوان أدفأ وأضف مواعيد العمل.')}</p>}
                {messages.map((m) => <p key={m.id} dir="auto" className={bubble(m.role === 'user')}>{m.content}</p>)}
                {said && <p dir="auto" className={bubble(true)}>{said}</p>}
                {sending && <p role="status" className="text-body-sm text-carbon-500">{tr('Changing the site…', 'جارٍ تعديل الموقع…')}</p>}
            </div>
            {write && (
                <form className="space-y-2 border-t border-carbon-100 p-3" onSubmit={(e: FormEvent) => { e.preventDefault(); void submit(); }}>
                    <div className="field-box rounded-2xl border border-carbon-200 bg-card">
                        <TextArea chat dir="auto" rows={3} maxLength={2000} value={text} aria-label={tr('What to change', 'ما الذي تريد تعديله')} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }} className="block w-full bg-transparent px-4 pb-1 pt-3 text-sm leading-relaxed text-carbon-900 outline-none placeholder:text-carbon-400" />
                        <div className="flex justify-end px-2 pb-2"><Button type="submit" className="px-3" disabled={busy || text.trim().length < 2} aria-label={tr('Send', 'إرسال')}><Send size={16} className="rtl:-scale-x-100" /></Button></div>
                    </div>
                    <Used allowance={allowance} />
                </form>
            )}
        </Panel>
    );
}

/* ── By hand ──────────────────────────────────────────────────────────── */

const TEXTS: Record<string, { name: Words; long?: boolean }> = {
    eyebrow: { name: ['Small line above', 'سطر صغير بالأعلى'] }, heading: { name: ['Title', 'العنوان'] }, subheading: { name: ['Line under the title', 'السطر تحت العنوان'], long: true }, body: { name: ['Text', 'النص'], long: true }, image_prompt: { name: ['What the picture shows', 'ماذا تعرض الصورة'], long: true },
};
const HAS: Record<string, string[]> = {
    hero: ['eyebrow', 'heading', 'subheading', 'image_prompt'], about: ['eyebrow', 'heading', 'body', 'image_prompt'], stats: ['eyebrow', 'heading'], logos: ['heading'], gallery: ['eyebrow', 'heading'],
};
const PARTS: Record<string, { key: string; name: Words; long?: boolean }[]> = {
    features: [{ key: 'title', name: ['Name', 'الاسم'] }, { key: 'body', name: ['Text', 'النص'], long: true }], stats: [{ key: 'value', name: ['Number', 'الرقم'] }, { key: 'label', name: ['What it counts', 'ماذا يحسب'] }], gallery: [{ key: 'caption', name: ['Words under the picture', 'النص تحت الصورة'] }, { key: 'image_prompt', name: ['What the picture shows', 'ماذا تعرض الصورة'], long: true }],
    pricing: [{ key: 'name', name: ['Name', 'الاسم'] }, { key: 'price', name: ['Price', 'السعر'] }, { key: 'period', name: ['Per', 'المدة'] }], testimonials: [{ key: 'quote', name: ['What they said', 'ماذا قال'], long: true }, { key: 'author', name: ['Who', 'من هو'] }, { key: 'role', name: ['Their work', 'عمله'] }],
    logos: [{ key: 'name', name: ['Name', 'الاسم'] }], faq: [{ key: 'question', name: ['Question', 'السؤال'] }, { key: 'answer', name: ['Answer', 'الإجابة'], long: true }], contact: [{ key: 'label', name: ['Name', 'الاسم'] }, { key: 'value', name: ['Phone, email or address', 'هاتف أو بريد أو عنوان'] }],
};
const button = (cta: unknown): { label: string; href: string } => (typeof cta === 'string' ? { label: cta, href: '' } : { label: (cta as Row)?.label ?? '', href: (cta as Row)?.href ?? '' });

function Inspector({ section, busy, saving, first, last, onSave, onMove, onRemove, onImprove, onClose }: { section: Row; busy: boolean; saving: boolean; first: boolean; last: boolean; onSave: (changes: Row) => Promise<unknown>; onMove: (dir: -1 | 1) => void; onRemove: () => void; onImprove: () => void; onClose: () => void }) {
    const { tr, say } = useWords();
    const [draft, setDraft] = useState<Row>(section);
    // A change that came from elsewhere, such as the AI, is shown here too.
    // A picture that arrives is not such a change: it must not wipe out what is being typed.
    const written = JSON.stringify(section, (key, value) => (key === 'image_url' ? undefined : value));
    useEffect(() => setDraft(section), [written]); // eslint-disable-line react-hooks/exhaustive-deps
    const set = (part: Row) => setDraft((d) => ({ ...d, ...part }));
    const type: string = section.type;
    const name = say(SECTIONS[type] ?? [type, type]);
    const parts = PARTS[type];
    const items: Row[] = (Array.isArray(draft.items) ? draft.items : []).filter((i: unknown) => i && typeof i === 'object');
    const points: string[] | null = type === 'about' ? (Array.isArray(draft.items) ? draft.items : []).map((i: Row | string) => (typeof i === 'string' ? i : (i.text ?? i.title ?? ''))) : null;
    const setItem = (i: number, part: Row) => set({ items: items.map((x, n) => (n === i ? { ...x, ...part } : x)) });
    const texts = HAS[type] ?? ['eyebrow', 'heading', 'subheading'];
    const area = cn(inputClass, 'py-2 font-normal leading-relaxed');
    const label = 'block space-y-1.5 text-sm font-medium';
    const save = () => {
        const changes: Row = Object.fromEntries(texts.filter((k) => (draft[k] ?? '') !== (section[k] ?? '')).map((k) => [k, draft[k] ?? '']));
        for (const key of ['cta', 'cta_secondary']) if (JSON.stringify(draft[key]) !== JSON.stringify(section[key])) changes[key] = button(draft[key]);
        if (draft.variant !== section.variant) changes.variant = draft.variant;
        if (draft.form !== section.form) changes.form = draft.form;
        if (points && JSON.stringify(draft.items) !== JSON.stringify(section.items)) changes.items = points.filter((p) => p.trim());
        else if (parts && JSON.stringify(draft.items) !== JSON.stringify(section.items)) changes.items = items;
        if (Object.keys(changes).length) void onSave(changes);
    };
    const variants: [string, Words][] | null = type === 'hero' ? [['centered', ['In the middle', 'في المنتصف']], ['split', ['Beside a picture', 'بجانب صورة']]] : type === 'about' ? [['image-left', ['Picture first', 'الصورة أولًا']], ['image-right', ['Words first', 'النص أولًا']]] : null;
    return (
        <Panel title={name} action={<button type="button" onClick={onClose} aria-label={tr('Close the section', 'إغلاق القسم')} className="rounded-lg p-1.5 text-carbon-500 hover:bg-carbon-100 hover:text-carbon-900"><X size={16} /></button>} bodyClassName="p-0">
            <form onSubmit={(e: FormEvent) => { e.preventDefault(); save(); }}>
                <div className="max-h-[52vh] space-y-4 overflow-y-auto p-4">
                    {section.hidden && <p className="rounded-lg bg-carbon-50 p-3 text-body-sm">{tr('Visitors do not see this section.', 'لا يرى الزوار هذا القسم.')}</p>}
                    {texts.map((k) => <label key={k} className={label}>{say(TEXTS[k].name)}{TEXTS[k].long ? <TextArea dir="auto" rows={k === 'body' ? 5 : 2} maxLength={2000} value={draft[k] ?? ''} onChange={(e) => set({ [k]: e.target.value })} className={area} /> : <input dir="auto" maxLength={500} value={draft[k] ?? ''} onChange={(e) => set({ [k]: e.target.value })} className={cn(inputClass, 'h-10 font-normal')} />}</label>)}
                    {variants && <label className={label}>{tr('Layout', 'الترتيب')}<Select value={draft.variant ?? variants[0][0]} onChange={(e) => set({ variant: e.target.value })} className={cn(inputClass, 'h-10 font-normal')}>{variants.map(([v, words]) => <option key={v} value={v}>{say(words)}</option>)}</Select></label>}
                    {points && <label className={label}>{tr('List, one per line', 'قائمة، عنصر في كل سطر')}<TextArea dir="auto" rows={3} value={points.join('\n')} onChange={(e) => set({ items: e.target.value.split('\n') })} className={area} /></label>}
                    {['hero', 'about', 'cta', 'contact'].includes(type) && (
                        <div className="grid grid-cols-2 gap-2">
                            <label className={label}>{tr('Button', 'الزر')}<input dir="auto" maxLength={120} value={button(draft.cta).label} onChange={(e) => set({ cta: { ...button(draft.cta), label: e.target.value } })} className={cn(inputClass, 'h-10 font-normal')} /></label>
                            {type !== 'contact' && <label className={label}>{tr('Its link', 'رابطه')}<input dir="ltr" maxLength={400} placeholder="#contact" value={button(draft.cta).href} onChange={(e) => set({ cta: { ...button(draft.cta), href: e.target.value } })} className={cn(inputClass, 'h-10 font-normal')} /></label>}
                        </div>
                    )}
                    {type === 'contact' && <label className="flex items-center gap-2.5 text-sm font-medium"><Check type="checkbox" checked={draft.form !== false} onChange={(e) => set({ form: e.target.checked })} />{tr('Contact form (answers become leads in Sales)', 'نموذج تواصل (الردود تصبح عملاء محتملين في المبيعات)')}</label>}
                    {type === 'products' && <p className="text-body-sm text-carbon-600">{tr('Shows what is active in Products & Services, with its price.', 'يعرض ما هو مفعّل في المنتجات والخدمات مع سعره.')}</p>}
                    {parts && (
                        <div className="space-y-3">
                            {items.map((item, i) => (
                                <fieldset key={i} className="space-y-3 rounded-xl bg-carbon-50 p-3">
                                    <legend className="sr-only">{tr('Item', 'عنصر')} {i + 1}</legend>
                                    {parts.map((p) => <label key={p.key} className={label}>{say(p.name)}{p.long ? <TextArea dir="auto" rows={3} maxLength={1000} value={item[p.key] ?? ''} onChange={(e) => setItem(i, { [p.key]: e.target.value })} className={area} /> : <input dir="auto" maxLength={300} value={item[p.key] ?? ''} onChange={(e) => setItem(i, { [p.key]: e.target.value })} className={cn(inputClass, 'h-10 font-normal')} />}</label>)}
                                    {type === 'pricing' && <label className={label}>{tr('What is included, one per line', 'ما الذي تشمله، عنصر في كل سطر')}<TextArea dir="auto" rows={3} value={(item.features ?? []).join('\n')} onChange={(e) => setItem(i, { features: e.target.value.split('\n') })} className={area} /></label>}
                                    <button type="button" onClick={() => set({ items: items.filter((_, n) => n !== i) })} className="inline-flex items-center gap-1.5 text-body-sm font-medium text-carbon-600 hover:text-error"><Trash2 size={14} />{tr('Remove', 'حذف')}</button>
                                </fieldset>
                            ))}
                            {items.length < 30 && <Button type="button" size="sm" variant="secondary" onClick={() => set({ items: [...items, Object.fromEntries(parts.map((p) => [p.key, '']))] })}><Plus size={14} />{tr('Add an item', 'إضافة عنصر')}</Button>}
                        </div>
                    )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-carbon-100 p-3">
                    <div className="flex gap-0.5">
                        <Tool label={tr('Move the section up', 'نقل القسم لأعلى')} disabled={busy || first} onClick={() => onMove(-1)}><ArrowUp size={16} /></Tool>
                        <Tool label={tr('Move the section down', 'نقل القسم لأسفل')} disabled={busy || last} onClick={() => onMove(1)}><ArrowDown size={16} /></Tool>
                        <Tool label={section.hidden ? tr('Show the section', 'إظهار القسم') : tr('Hide the section', 'إخفاء القسم')} disabled={busy} onClick={() => void onSave({ hidden: !section.hidden })}>{section.hidden ? <EyeOff size={16} /> : <Eye size={16} />}</Tool>
                        <Tool label={tr('Delete the section', 'حذف القسم')} disabled={busy} onClick={onRemove}><Trash2 size={15} /></Tool>
                        <Tool label={tr('Let the AI improve it', 'تحسين بالذكاء الاصطناعي')} disabled={busy} onClick={onImprove}><Sparkles size={15} /></Tool>
                    </div>
                    <Button type="submit" size="sm" disabled={busy} loading={saving}>{tr('Save', 'حفظ')}</Button>
                </div>
            </form>
        </Panel>
    );
}

function Brand({ brand, name, fonts, busy, onSave }: { brand: Row; name: string; fonts: string[]; busy: boolean; onSave: (body: Row) => void }) {
    const { tr } = useWords();
    const [draft, setDraft] = useState<Row>({ name, primary: brand.primary ?? '#1f2937', accent: brand.accent ?? brand.primary ?? '#1f2937', font: brand.font ?? '' });
    const set = (part: Row) => setDraft((d) => ({ ...d, ...part }));
    const label = 'block space-y-1.5 text-sm font-medium';
    return (
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); onSave({ ...draft, font: draft.font || null }); }} className="flex flex-wrap items-end gap-4 rounded-xl border border-carbon-200 bg-card p-4">
            <label className={cn(label, 'min-w-0 flex-1 basis-48')}>{tr('Name of the site', 'اسم الموقع')}<input dir="auto" required maxLength={120} value={draft.name} onChange={(e) => set({ name: e.target.value })} className={cn(inputClass, 'h-10 font-normal')} /></label>
            {([['primary', tr('Main colour', 'اللون الأساسي')], ['accent', tr('Second colour', 'اللون الثاني')]] as const).map(([key, text]) => <label key={key} className={label}>{text}<ColorInput value={draft[key]} onChange={(e) => set({ [key]: e.target.value })} className="block h-10 w-14 cursor-pointer rounded-lg border border-carbon-200 bg-card p-1" /></label>)}
            <label className={label}>{tr('Font', 'الخط')}<Select dir="ltr" value={draft.font} onChange={(e) => set({ font: e.target.value })} className={cn(inputClass, 'h-10 w-48 font-normal')}>{!draft.font && <option value="">{tr('Automatic', 'تلقائي')}</option>}{fonts.map((f) => <option key={f}>{f}</option>)}</Select></label>
            <Button type="submit" loading={busy}>{tr('Apply', 'تطبيق')}</Button>
        </form>
    );
}

/* ── Publishing ───────────────────────────────────────────────────────── */

function Publish({ site, onDone }: { site: Row; onDone: (site: Row) => void }) {
    const { tr, moment } = useWords();
    const { close } = useDialogs();
    const { busy, run } = useRun();
    const [domains, setDomains] = useState<Row[]>([]);
    const [address, setAddress] = useState<string>(site.slug);
    const [domain, setDomain] = useState('');
    useEffect(() => {
        void axios.get<Row>('/api/website/domains').then(({ data }) => {
            const mine = data.domains.filter((d: Row) => d.verified);
            setDomains(mine);
            setDomain(mine.find((d: Row) => d.site_id === site.id)?.domain ?? '');
        }, () => undefined);
    }, [site.id]);
    const live = site.site_status === 'live';
    const send = (what: string, body: object, text: string) => void run(what, () => post(`/api/website/sites/${site.id}/${what}`, body), text).then((r) => { if (r) { onDone(r); close(); } });
    return (
        <form className="space-y-5" onSubmit={(e: FormEvent) => { e.preventDefault(); send('publish', { address: address.trim() === site.slug ? null : address.trim(), domain: domain || null }, tr('The site is published.', 'نُشر الموقع.')); }}>
            {live && <div className="space-y-2"><p className="text-body-sm text-carbon-600">{tr(`Visitors see the site as it was on ${moment(site.published_at)}. Publish again to show what you changed since.`, `يرى الزوار الموقع كما كان في ${moment(site.published_at)}. انشره مرة أخرى لإظهار ما غيّرته بعد ذلك.`)}</p><ShareLink path={`/w/${site.slug}`} /></div>}
            <label className="block space-y-1.5 text-sm font-medium">{tr('Address of the site', 'عنوان الموقع')}
                <span dir="ltr" className="flex items-center gap-1 font-normal"><span className="shrink-0 text-body-sm text-carbon-500">/w/</span><input aria-label={tr('Address of the site', 'عنوان الموقع')} dir="ltr" required minLength={3} maxLength={40} value={address} onChange={(e) => setAddress(e.target.value)} className={cn(inputClass, 'h-10')} /></span>
                {live && address.trim() !== site.slug && <span className="block text-xs font-normal text-error">{tr('The old address will stop working.', 'سيتوقف العنوان القديم عن العمل.')}</span>}
            </label>
            <label className="block space-y-1.5 text-sm font-medium">{tr('Your own domain', 'دومين خاص بك')}
                <Select aria-label={tr('Your own domain', 'دومين خاص بك')} value={domain} onChange={(e) => setDomain(e.target.value)} className={cn(inputClass, 'h-10 font-normal')}><option value="">{tr('None', 'بدون')}</option>{domains.map((d) => <option key={d.id} value={d.domain}>{d.domain}</option>)}</Select>
                {!domains.length && <span className="block text-xs font-normal text-carbon-500">{tr('Connect a domain in the Domains tab first.', 'اربط دومينًا من تبويب الدومينات أولًا.')}</span>}
            </label>
            <div className="flex flex-wrap justify-end gap-2">
                {live && <Button type="button" variant="secondary" loading={busy === 'unpublish'} onClick={() => void askFirst({ title: tr('Take the site down?', 'إيقاف نشر الموقع؟'), text: tr('Visitors no longer reach it. Your pages stay here, and you can publish again.', 'لن يصل إليه الزوار. تبقى صفحاتك هنا ويمكنك نشره من جديد.'), action: tr('Take it down', 'إيقاف النشر') }).then((yes) => (yes ? send('unpublish', {}, tr('The site is offline.', 'توقف نشر الموقع.')) : undefined))}>{tr('Take it down', 'إيقاف النشر')}</Button>}
                <Button type="submit" loading={busy === 'publish'}>{live ? tr('Publish again', 'نشر مرة أخرى') : tr('Publish', 'نشر')}</Button>
            </div>
        </form>
    );
}
