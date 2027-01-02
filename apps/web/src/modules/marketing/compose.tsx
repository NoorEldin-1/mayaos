'use client';

import { askFirst } from '@components/UI/Ask';
import { Check, DateInput, Select, TextArea } from '@components/Controls';
import axios from 'axios';
import { CalendarClock, Check as Tick, ImagePlus, Images, LayoutGrid, PenLine, Save, Send, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import CalendarPanel from '@components/Calendar/CalendarPanel';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Badge, inputClass, Loading, localMoment, Option, post, Row, Tone, useApi, useRun, useWords, Words } from '../kit';
import { aiNote } from '../leads';
import { CLASS_TONE, CLASSES } from '../shared';

export const PLATFORMS: readonly Option[] = [
    ['instagram', ['Instagram', 'إنستجرام']], ['facebook', ['Facebook', 'فيسبوك']], ['linkedin', ['LinkedIn', 'لينكدإن']], ['x', ['X', 'إكس']], ['tiktok', ['TikTok', 'تيك توك']], ['youtube', ['YouTube', 'يوتيوب']], ['snapchat', ['Snapchat', 'سناب شات']], ['threads', ['Threads', 'ثريدز']],
];
export const POST_TYPES: readonly Option[] = [['post', ['Post', 'منشور']], ['carousel', ['Carousel', 'منشور متعدد الصور']], ['image', ['Image', 'صورة']], ['reel', ['Reel', 'ريل']], ['story', ['Story', 'ستوري']], ['video', ['Video', 'فيديو']]];
const VIDEO = /\.(mp4|mov|avi)(\?|$)/i;
const PICTURE = /\.(jpe?g|png|gif|webp)(\?|$)/i;
const TAGS_MAX = 30;

export const marketing = (action: string, input: object = {}) => post('/api/app/marketing/run', { action, input });
const tomorrow = (): string => { const d = new Date(Date.now() + 86_400_000); d.setHours(10, 0, 0, 0); return localMoment(d.toISOString()); };

/** Words the job left behind when it stopped. */
export const why = (tr: (en: string, ar: string) => string, error: string | null): string =>
    error === 'quota_reached' ? tr('The AI limit was reached. What was ready is kept.', 'تم الوصول إلى حد الذكاء الاصطناعي. ما اكتمل محفوظ.')
        : error === 'FORBIDDEN_TERM' ? tr('The AI kept using words your brand does not allow. Change the topic.', 'استخدم الذكاء الاصطناعي كلمات لا تسمح بها علامتك. غيّر الموضوع.')
            : aiNote(tr, { ai_error: error });

/** Waits for work that runs in the background and hands over what came out of it. */
function useJob(onDone: (job: Row) => void) {
    const [id, setId] = useState<string | null>(null);
    const [job, setJob] = useState<Row | null>(null);
    const done = useRef(onDone);
    done.current = onDone;
    useEffect(() => {
        if (!id) return;
        let live = true;
        let wait: ReturnType<typeof setTimeout>;
        const look = () => axios.get<Row>(`/api/marketing/jobs/${id}`).then((r) => {
            if (!live) return;
            setJob(r.data);
            if (r.data.status === 'processing') wait = setTimeout(look, 2000);
            else { setId(null); setJob(null); done.current(r.data); }
        }, () => { if (live) wait = setTimeout(look, 5000); });
        void look();
        return () => { live = false; clearTimeout(wait); };
    }, [id]);
    return { start: setId, running: id !== null, job };
}

export function Choice({ label, value, options, onChange, disabled }: { label: string; value: string; options: readonly Option[]; onChange: (v: string) => void; disabled?: boolean }) {
    const { say } = useWords();
    const id = useId();
    return (
        <div className="min-w-0 space-y-1.5">
            <label htmlFor={id} className="block text-sm font-medium text-carbon-800">{label}</label>
            <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-10')}>{options.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>
        </div>
    );
}

/** Enter, a comma or leaving the field adds what was typed; Backspace in an empty field takes the last one away. */
function Tags({ tags, onChange, id }: { tags: string[]; onChange: (t: string[]) => void; id: string }) {
    const { tr } = useWords();
    const [typed, setTyped] = useState('');
    const add = () => {
        const fresh = typed.split(/[\s,،]+/).map((t) => t.replace(/^#+/, '')).filter(Boolean);
        if (fresh.length) onChange([...new Set([...tags, ...fresh])].slice(0, TAGS_MAX));
        setTyped('');
    };
    return (
        <div className="field-box flex flex-wrap items-center gap-1.5 rounded-lg border border-carbon-200 bg-card px-2.5 py-2">
            {tags.map((t) => (
                <span key={t} className="inline-flex max-w-full items-center gap-1 rounded-full bg-carbon-100 py-0.5 pe-1 ps-2.5 text-xs font-medium text-carbon-700">
                    <bdi className="truncate">#{t}</bdi>
                    <button type="button" aria-label={tr(`Remove #${t}`, `إزالة #${t}`)} onClick={() => onChange(tags.filter((x) => x !== t))} className="flex size-6 items-center justify-center rounded-full text-carbon-500 hover:bg-carbon-200 hover:text-carbon-900"><X size={12} /></button>
                </span>
            ))}
            <input
                id={id} dir="auto" value={typed} onChange={(e) => setTyped(e.target.value)} onBlur={add}
                onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (['Enter', ',', '،'].includes(e.key)) { e.preventDefault(); add(); }
                    if (e.key === 'Backspace' && !typed && tags.length) onChange(tags.slice(0, -1));
                }}
                placeholder={tags.length ? '' : tr('Type one and press Enter', 'اكتب وسمًا ثم اضغط Enter')} className="h-7 min-w-32 flex-1 border-0 bg-transparent p-0 text-sm text-carbon-900 placeholder:text-carbon-400 focus:outline-none focus:ring-0"
            />
        </div>
    );
}

export function Library({ onPick, pictures }: { onPick: (m: Row) => void; /** Leaves videos out. */ pictures?: boolean }) {
    const { tr } = useWords();
    const [page, setPage] = useState(1);
    const [items, setItems] = useState<Row[]>([]);
    const { data, error, reload } = useApi<Row>(`/api/media?page=${page}`);
    useEffect(() => { if (data) setItems((old) => [...old.filter((o) => !data.data.some((d: Row) => d.id === o.id)), ...data.data]); }, [data]);
    const fit = items.filter((m) => PICTURE.test(m.url) || (!pictures && VIDEO.test(m.url)));
    if (!data) return <Loading error={error} reload={reload} />;
    if (!fit.length) return <p className="py-8 text-center text-body-sm text-carbon-500">{tr('No pictures or videos yet. Upload one from the composer.', 'لا توجد صور أو فيديوهات بعد. ارفع ملفًا من شاشة الكتابة.')}</p>;
    return (
        <div className="space-y-4">
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {fit.map((m) => (
                    <li key={m.id}>
                        <button type="button" onClick={() => onPick(m)} aria-label={tr(`Attach ${m.name}`, `إرفاق ${m.name}`)} className="block aspect-square w-full overflow-hidden rounded-lg border border-carbon-200 hover:border-carbon-900">
                            {VIDEO.test(m.url) ? <video src={`${m.url}#t=0.1`} muted preload="metadata" className="size-full object-cover" /> : <img src={m.url} alt="" loading="lazy" className="size-full object-cover" />}
                        </button>
                    </li>
                ))}
            </ul>
            {page < data.last_page && <Button variant="secondary" size="sm" onClick={() => setPage(page + 1)}>{tr('Older files', 'ملفات أقدم')}</Button>}
        </div>
    );
}

/** The files of a post: from the library, or new ones that go into the library too. */
function Files({ files, onChange, children }: { files: Row[]; onChange: (f: Row[]) => void; children?: ReactNode }) {
    const { tr } = useWords();
    const [browsing, setBrowsing] = useState(false);
    const { busy, run } = useRun();
    const input = useRef<HTMLInputElement>(null);
    const add = (m: Row) => onChange([...files.filter((f) => f.id !== m.id), m].slice(0, 10));
    const upload = (file: File) => { const form = new FormData(); form.append('file', file); void run('upload', () => axios.post<Row>('/api/media/upload', form)).then((r) => r && add(r.data)); };
    return (
        <div className="space-y-3">
            {files.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                    {files.map((f, i) => (
                        <li key={f.id ?? f.url} className="relative size-24 overflow-hidden rounded-lg border border-carbon-200 bg-carbon-100">
                            {VIDEO.test(f.url) ? <video src={`${f.url}#t=0.1`} muted preload="metadata" className="size-full object-cover" /> : <img src={f.url} alt={tr(`File ${i + 1} of the post`, `ملف ${i + 1} في المنشور`)} className="size-full object-cover" />}
                            <button type="button" aria-label={tr(`Remove file ${i + 1}`, `إزالة الملف ${i + 1}`)} onClick={() => onChange(files.filter((x) => x !== f))} className="absolute end-1 top-1 flex size-7 items-center justify-center rounded-md bg-carbon-0/90 text-carbon-700 shadow-card hover:text-carbon-900"><X size={14} /></button>
                        </li>
                    ))}
                </ul>
            )}
            <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" size="sm" aria-expanded={browsing} onClick={() => setBrowsing(!browsing)}><Images size={14} />{tr('From the library', 'من المكتبة')}</Button>
                <Button type="button" variant="secondary" size="sm" loading={busy === 'upload'} onClick={() => input.current?.click()}><Upload size={14} />{tr('Upload', 'رفع ملف')}</Button>
                {children}
            </div>
            {browsing && <div role="region" aria-label={tr('Media library', 'مكتبة الوسائط')} className="max-h-80 overflow-y-auto rounded-xl border border-carbon-200 p-3"><Library onPick={(m) => { add(m); setBrowsing(false); }} /></div>}
            <input ref={input} type="file" accept="image/*,video/mp4,video/quicktime" aria-label={tr('File to upload', 'الملف المراد رفعه')} className="sr-only" tabIndex={-1} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) upload(file); }} />
        </div>
    );
}

/** Writes one post, by hand or with the AI, and changes one that exists. `item` is the post that is changed. */
export function Editor({ info, mode, item, onDone }: { info: Row; mode: 'ai' | 'manual'; item?: Row; onDone: () => void }) {
    const { tr, say, label, num, lang } = useWords();
    const { busy, run, notice } = useRun();
    const ids = { topic: useId(), caption: useId(), tags: useId(), at: useId() };
    const [topic, setTopic] = useState<string>(item?.topic ?? '');
    const [platform, setPlatform] = useState<string>(item?.platform ?? info.accounts.find((a: Row) => a.id === item?.integration_id)?.platform ?? info.connected[0] ?? 'instagram');
    const [account, setAccount] = useState<string>(item?.integration_id ?? '');
    const [type, setType] = useState<string>(item?.post_type ?? 'post');
    const [pillar, setPillar] = useState('');
    const [caption, setCaption] = useState<string>(item?.content ?? '');
    const [tags, setTags] = useState<string[]>(item?.hashtags ?? []);
    const [variations, setVariations] = useState<string[]>(item?.variations ?? []);
    const [files, setFiles] = useState<Row[]>(item?.image ?? []);
    const [at, setAt] = useState<string>(() => (item?.published_at && Date.parse(item.published_at) > Date.now() ? localMoment(item.published_at) : tomorrow()));
    // Once it is saved, the next click changes the same draft instead of making another.
    const [id, setId] = useState<string | null>(item?.id ?? null);
    const [dirty, setDirty] = useState(false);
    const touch = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); };
    const open = mode === 'manual' || id !== null;

    const take = (p: Row) => {
        setId(p.id); setCaption(p.content ?? ''); setTags(p.hashtags ?? []); setVariations(p.variations ?? []); setFiles(p.image ?? []); setType(p.post_type ?? 'post'); setDirty(false);
    };
    const making = useJob((job) => {
        if (job.status === 'failed') return notice(why(tr, job.error), false);
        const made = job.posts[0];
        if (!made) return;
        // Only the picture is new for a post that was open: words changed meanwhile stay.
        if (id === made.id) setFiles(made.image ?? []); else take(made);
    });
    const ask = { topic: topic.trim(), platform, ...(pillar ? { pillar_id: pillar } : {}) };
    const generate = () => run('generate', async () => {
        if (type === 'image' || type === 'carousel') return making.start((await marketing(type === 'image' ? 'generate_image' : 'generate_carousel', { ...ask, ...(type === 'image' && id ? { post_id: id } : {}) })).job_id);
        // Written again, it stays the same draft.
        const r = await marketing('generate_content', { ...ask, post_type: type, persist: id === null });
        if (!r.caption) return notice(aiNote(tr, r), false);
        if (id) { setCaption(r.caption); setTags(r.hashtags); setVariations([r.caption, r.variation2, r.variation3].filter(Boolean)); return setDirty(true); }
        take({ id: r.post_id, content: r.caption, hashtags: r.hashtags, variations: [r.caption, r.variation2, r.variation3].filter(Boolean), image: files, post_type: type });
        if (files.length) setDirty(true);
    });
    const draw = () => run('draw', async () => making.start((await marketing('generate_image', { ...ask, topic: topic.trim() || caption.trim().slice(0, 300), post_id: id })).job_id));

    const reset = () => { setTopic(''); setCaption(''); setTags([]); setVariations([]); setFiles([]); setId(null); setAccount(''); setDirty(false); };
    const finish = (how: 'draft' | 'schedule' | 'publish') => run(how, async () => {
        const body = { caption: caption.trim(), hashtags: tags, topic: topic.trim(), platform, post_type: type, ...(files.every((f) => f.id) ? { media_ids: files.map((f) => f.id) } : {}), ...(account ? { integration_id: account } : {}) };
        let post_id = id;
        if (!post_id) { post_id = (await marketing('create_post', body)).post_id as string; setId(post_id); } else if (dirty) await marketing('update_post', { ...body, post_id });
        setDirty(false);
        if (how === 'schedule') await marketing('schedule_post', { post_id, scheduled_at: new Date(at).toISOString() });
        if (how === 'publish') await marketing('publish_post', { post_id, platform });
        notice(how === 'draft' ? tr('Saved as a draft', 'حُفظ كمسودة') : how === 'schedule' ? tr('Scheduled', 'تمت الجدولة') : tr('Published', 'تم النشر'));
        if (!item) reset();
        onDone();
    });

    const limit: number | undefined = info.limits[platform];
    const over = limit !== undefined && caption.length > limit;
    const accounts = info.accounts.filter((a: Row) => a.platform === platform);
    const working = busy !== null || making.running;
    const canSave = !working && (caption.trim() !== '' || (id !== null && files.length > 0));
    return (
        <div className="space-y-5">
            {mode === 'ai' && !info.ai_ready && <p role="note" className="rounded-lg bg-warning-bg px-3 py-2 text-body-sm text-warning">{tr('No AI service is set up yet. You can still write your own post.', 'لم يتم إعداد خدمة ذكاء اصطناعي بعد. يمكنك كتابة منشورك بنفسك.')}</p>}
            <div className="space-y-1.5">
                <label htmlFor={ids.topic} className="block text-sm font-medium text-carbon-800">{mode === 'ai' ? tr("What's the post about?", 'عمّ يتحدث المنشور؟') : tr('Title', 'العنوان')}</label>
                {mode === 'ai'
                    ? <TextArea id={ids.topic} dir="auto" rows={3} maxLength={1000} value={topic} onChange={(e) => touch(setTopic)(e.target.value)} placeholder={tr('For example: summer sale, up to 40% off, ends Sunday', 'مثال: تخفيضات الصيف حتى 40%، تنتهي الأحد')} className={cn(inputClass, 'py-2 leading-relaxed')} />
                    : <input id={ids.topic} dir="auto" maxLength={250} value={topic} onChange={(e) => touch(setTopic)(e.target.value)} className={cn(inputClass, 'h-10')} />}
                {mode === 'manual' && <p className="text-xs text-carbon-500">{tr('Optional. Only your team sees it.', 'اختياري. يراه فريقك فقط.')}</p>}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Choice label={tr('Platform', 'المنصة')} value={platform} options={PLATFORMS} onChange={(v) => { touch(setPlatform)(v); setAccount(''); }} />
                <Choice label={tr('Format', 'الشكل')} value={type} options={POST_TYPES} onChange={touch(setType)} />
                {accounts.length > 1 && <Choice label={tr('Account', 'الحساب')} value={account || accounts[0].id} options={accounts.map((a: Row) => [a.id, [a.name, a.name]] as Option)} onChange={touch(setAccount)} />}
                {mode === 'ai' && info.pillars.length > 0 && <Choice label={tr('Pillar', 'المحور')} value={pillar} options={[['', ['Any', 'أي محور']], ...info.pillars.map((p: Row) => [p.id, [p.name, p.name]] as Option)]} onChange={setPillar} />}
            </div>
            {!info.connected.includes(platform) && <p className="text-body-sm text-carbon-500">{tr(`${label(PLATFORMS, platform)} is not connected. You can keep drafts for it, but not publish.`, `${label(PLATFORMS, platform)} غير مربوط. يمكنك حفظ المسودات له دون نشر.`)} <Link href="/integrations" className="font-medium text-carbon-900 underline underline-offset-4">{tr('Open Integrations', 'فتح التكاملات')}</Link></p>}
            {mode === 'ai' && (
                <div className="flex flex-wrap items-center gap-3">
                    <Button variant={open ? 'secondary' : 'primary'} disabled={topic.trim().length < 4 || working} loading={busy === 'generate' || (making.running && !id)} onClick={() => void generate()}><Sparkles size={16} />{open ? tr('Write it again', 'إعادة الكتابة') : tr('Generate', 'توليد')}</Button>
                    {making.running && !id && <span role="status" className="text-body-sm text-carbon-500">{tr('This takes up to a minute or two.', 'يستغرق هذا دقيقة أو دقيقتين.')}</span>}
                </div>
            )}

            {open && (
                <div className="space-y-5 border-t border-carbon-100 pt-5">
                    <div className="space-y-1.5">
                        <div className="flex items-baseline justify-between gap-3">
                            <label htmlFor={ids.caption} className="text-sm font-medium text-carbon-800">{tr('Caption', 'النص')}</label>
                            <span className={cn('text-xs tabular-nums', over ? 'font-semibold text-error' : 'text-carbon-500')}>{num(caption.length)}{limit ? ` / ${num(limit)}` : ''}</span>
                        </div>
                        <TextArea id={ids.caption} dir="auto" rows={6} maxLength={5000} value={caption} onChange={(e) => touch(setCaption)(e.target.value)} aria-invalid={over || undefined} placeholder={tr('Write your post', 'اكتب منشورك')} className={cn(inputClass, 'py-2 leading-relaxed', over && 'border-error')} />
                        {over && <p className="text-xs text-error">{tr(`Longer than ${label(PLATFORMS, platform)} allows. It may be cut or refused.`, `أطول مما يسمح به ${label(PLATFORMS, platform)}. قد يُقص أو يُرفض.`)}</p>}
                    </div>
                    {variations.length > 1 && (
                        <fieldset className="space-y-2">
                            <legend className="mb-1.5 text-sm font-medium text-carbon-800">{tr('Other versions', 'صيغ أخرى')}</legend>
                            {variations.map((v) => (
                                <button key={v} type="button" aria-pressed={v === caption} onClick={() => touch(setCaption)(v)} className={cn('flex w-full items-start gap-2 rounded-lg border px-3 py-2 text-start text-body-sm transition-colors', v === caption ? 'border-carbon-900 text-carbon-900' : 'border-carbon-200 text-carbon-600 hover:border-carbon-400')}>
                                    <Tick size={16} className={cn('mt-0.5 shrink-0', v === caption ? 'text-carbon-900' : 'invisible')} aria-hidden /><span dir="auto" className="min-w-0 flex-1 whitespace-pre-line [overflow-wrap:anywhere]">{v}</span>
                                </button>
                            ))}
                        </fieldset>
                    )}
                    <div className="space-y-1.5">
                        <label htmlFor={ids.tags} className="block text-sm font-medium text-carbon-800">{tr('Hashtags', 'الوسوم')}</label>
                        <Tags id={ids.tags} tags={tags} onChange={touch(setTags)} />
                        <p className="text-xs text-carbon-500">{tr('Added under the caption when it is published.', 'تُضاف أسفل النص عند النشر.')}</p>
                    </div>
                    <div role="group" aria-label={tr('Pictures and video', 'الصور والفيديو')} className="space-y-1.5">
                        <p className="text-sm font-medium text-carbon-800">{tr('Pictures and video', 'الصور والفيديو')}</p>
                        <Files files={files} onChange={touch(setFiles)}>
                            {id && info.ai_ready && files.length === 0 && <Button type="button" variant="secondary" size="sm" disabled={working} loading={busy === 'draw' || making.running} onClick={() => void draw()}><ImagePlus size={14} />{tr('Draw one with AI', 'رسم صورة بالذكاء الاصطناعي')}</Button>}
                        </Files>
                        {info.needs_media.includes(platform) && files.length === 0 && <p className="text-xs text-carbon-500">{tr(`${label(PLATFORMS, platform)} needs a picture or a video.`, `يحتاج ${label(PLATFORMS, platform)} إلى صورة أو فيديو.`)}</p>}
                    </div>
                    <div className="flex flex-wrap items-end gap-2 border-t border-carbon-100 pt-5">
                        <div className="min-w-0 space-y-1.5">
                            <label htmlFor={ids.at} className="block text-xs font-medium text-carbon-600">{tr('Date and time', 'التاريخ والوقت')}</label>
                            <DateInput id={ids.at} type="datetime-local" lang={lang} value={at} onChange={(e) => setAt(e.target.value)} className={cn(inputClass, 'h-10 w-auto max-w-full')} />
                        </div>
                        <Button disabled={!canSave || !at} loading={busy === 'schedule'} onClick={() => void finish('schedule')}><CalendarClock size={16} />{tr('Schedule', 'جدولة')}</Button>
                        <Button variant="secondary" disabled={!canSave} loading={busy === 'publish'} onClick={() => void askFirst({ title: tr('Publish it now?', 'النشر الآن؟'), text: tr(`Everybody who follows you on ${label(PLATFORMS, platform)} can see it at once. It cannot be taken back from here.`, `سيراه كل متابعيك على ${label(PLATFORMS, platform)} فورًا، ولا يمكن سحبه من هنا.`), action: tr('Publish now', 'نشر الآن'), calm: true }).then((yes) => (yes ? finish('publish') : undefined))}><Send size={16} className="rtl:-scale-x-100" />{tr('Publish now', 'نشر الآن')}</Button>
                        <Button variant="ghost" disabled={!canSave} loading={busy === 'draft'} onClick={() => void finish('draft')}><Save size={16} />{say(['Save draft', 'حفظ كمسودة'])}</Button>
                    </div>
                </div>
            )}
        </div>
    );
}

/** One line in, several drafts out. */
function Bulk({ batch, info, onDone }: { batch?: boolean; info: Row; onDone: () => void }) {
    const { tr, num } = useWords();
    const { busy, run, notice } = useRun();
    const [topic, setTopic] = useState('');
    const [count, setCount] = useState('7');
    const [kind, setKind] = useState('posts');
    const [platform, setPlatform] = useState<string>(info.connected[0] ?? 'instagram');
    const [images, setImages] = useState(false);
    const id = useId();
    const { start, running, job } = useJob((j) => {
        notice(j.status === 'failed' ? why(tr, j.error) : tr(`Drafts added to Content: ${num(j.produced)}`, `مسودات أُضيفت إلى المحتوى: ${num(j.produced)}`) + (j.failed ? tr(` · did not work: ${num(j.failed)}`, ` · لم تنجح: ${num(j.failed)}`) : ''), j.status !== 'failed');
        onDone();
    });
    // Work that was started before the page was opened again.
    const waiting = info.jobs.find((j: Row) => j.status === 'processing' && j.kind === (batch ? 'batch' : 'carousel'))?.id as string | undefined;
    useEffect(() => { if (waiting) start(waiting); }, [waiting, start]);
    const go = () => run('go', async () => {
        const r = await marketing(batch ? 'generate_batch' : 'generate_carousel', { topic: topic.trim(), platform, ...(batch ? { count: Number(count), content_type: kind, with_images: images } : {}) });
        setTopic('');
        start(r.job_id);
    });
    const [title, sub, verb]: Words[] = batch
        ? [['Week batch', 'دفعة أسبوع'], ['Several posts that lead up to one theme', 'عدة منشورات تخدم فكرة واحدة'], ['Generate batch', 'توليد الدفعة']]
        : [['Carousel', 'منشور متعدد الصور'], ['A story in slides: hook, value, then what to do', 'قصة في شرائح: جذب ثم فائدة ثم دعوة'], ['Generate carousel', 'توليد الشرائح']];
    return (
        <Panel title={tr(...title)} sub={tr(...sub)}>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void go(); }}>
                <div className="space-y-1.5">
                    <label htmlFor={id} className="block text-sm font-medium text-carbon-800">{batch ? tr('Theme of the week', 'فكرة الأسبوع') : tr('Topic', 'الموضوع')}</label>
                    <input id={id} dir="auto" maxLength={1000} value={topic} onChange={(e) => setTopic(e.target.value)} className={cn(inputClass, 'h-10')} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <Choice label={tr('For', 'لمنصة')} value={platform} options={PLATFORMS.slice(0, 5)} onChange={setPlatform} />
                    {batch && <Choice label={tr('How many', 'العدد')} value={count} options={[3, 5, 7, 10, 14].map((n) => [String(n), [num(n), num(n)]] as Option)} onChange={setCount} />}
                    {batch && <Choice label={tr('Kind', 'النوع')} value={kind} options={[['posts', ['Posts', 'منشورات']], ['carousels', ['Carousels', 'منشورات متعددة الصور']]]} onChange={setKind} />}
                </div>
                {batch && kind === 'posts' && <label className="flex cursor-pointer items-center gap-2 text-body-sm text-carbon-700"><Check type="checkbox" checked={images} onChange={(e) => setImages(e.target.checked)} />{tr('With a picture for each', 'مع صورة لكل منشور')}</label>}
                <Button type="submit" className="w-full" disabled={topic.trim().length < 3 || running} loading={busy === 'go' || running}>{batch ? <LayoutGrid size={16} /> : <Images size={16} />}{tr(...verb)}</Button>
                {running && <p role="status" className="text-xs text-carbon-500">{batch && job?.items_count ? tr(`Ready: ${num(job.produced + job.failed)} of ${num(job.items_count)}. You can leave this page.`, `اكتمل ${num(job.produced + job.failed)} من ${num(job.items_count)}. يمكنك مغادرة الصفحة.`) : tr('Working on it. You can leave this page.', 'جارٍ العمل. يمكنك مغادرة الصفحة.')}</p>}
            </form>
        </Panel>
    );
}

/** The marks that go on every picture the AI makes. */
export function Branding({ brand, onSaved }: { brand: Row; onSaved: () => void }) {
    const { tr } = useWords();
    const { busy, run, notice } = useRun();
    const input = useRef<HTMLInputElement>(null);
    const ids = [useId(), useId(), useId()];
    const [color, setColor] = useState<string>(brand.primary_color ?? '');
    const [handle, setHandle] = useState<string>(brand.handle ?? '');
    const saved = tr('Saved', 'تم الحفظ');
    const upload = (file: File) => { const form = new FormData(); form.append('file', file); void run('logo', () => axios.post('/api/marketing/logo', form), saved).then((r) => r && onSaved()); };
    const valid = !color.trim() || /^#?[0-9a-f]{3,8}$/i.test(color.trim());
    const test = () => run('test', () => marketing('test_gemini')).then((r) => r && notice(r.ok ? tr('Pictures work.', 'الصور تعمل.') : r.key_present ? tr('The picture service did not answer.', 'لم تستجب خدمة الصور.') : tr('No picture service is set up yet.', 'لم يتم إعداد خدمة صور بعد.'), r.ok));
    return (
        <Panel title={tr('Branding', 'الهوية')} sub={tr('Your logo goes in the corner of every picture the AI makes', 'يظهر شعارك في زاوية كل صورة يصنعها الذكاء الاصطناعي')}>
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) void run('save', () => marketing('save_branding', { primary_color: color.trim(), handle: handle.trim() }), saved).then((r) => r && onSaved()); }}>
                <div className="flex items-center gap-3">
                    <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-carbon-200 bg-carbon-50 text-xs text-carbon-500">{brand.logo_path ? <img src={brand.logo_path} alt={tr('Your logo', 'شعارك')} className="max-h-full max-w-full object-contain p-1" /> : tr('No logo', 'لا شعار')}</span>
                    <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant="secondary" loading={busy === 'logo'} onClick={() => input.current?.click()}><Upload size={14} />{brand.logo_path ? tr('Change', 'تغيير') : tr('Upload logo', 'رفع الشعار')}</Button>
                        {brand.logo_path && <Button type="button" size="sm" variant="ghost" aria-label={tr('Remove the logo', 'إزالة الشعار')} onClick={() => void askFirst({ title: tr('Remove the logo?', 'إزالة الشعار؟'), text: tr('New pictures are made without it. Pictures you already have do not change.', 'تُصنع الصور الجديدة بدونه، ولا تتغير الصور الموجودة.'), action: tr('Remove', 'إزالة') }).then((yes) => (yes ? run('logo', () => marketing('save_branding', { logo_path: '' }), saved).then((r) => r && onSaved()) : undefined))}><Trash2 size={14} /></Button>}
                    </div>
                    <input ref={input} id={ids[0]} type="file" accept="image/png,image/jpeg,image/webp" aria-label={tr('Logo file', 'ملف الشعار')} tabIndex={-1} className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) upload(file); }} />
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
                    <div className="space-y-1.5">
                        <label htmlFor={ids[1]} className="block text-sm font-medium text-carbon-800">{tr('Main colour', 'اللون الأساسي')}</label>
                        <div className="flex items-center gap-2">
                            <span aria-hidden className="size-10 shrink-0 rounded-lg border border-carbon-200" style={{ backgroundColor: valid && color.trim() ? `#${color.trim().replace('#', '')}` : undefined }} />
                            <input id={ids[1]} dir="ltr" value={color} onChange={(e) => setColor(e.target.value)} placeholder="#1A2B3C" maxLength={9} aria-invalid={!valid || undefined} className={cn(inputClass, 'h-10', !valid && 'border-error')} />
                        </div>
                        {!valid && <p className="text-xs text-error">{tr('Write a colour such as #1A2B3C.', 'اكتب لونًا مثل ‎#1A2B3C.')}</p>}
                    </div>
                    <div className="space-y-1.5">
                        <label htmlFor={ids[2]} className="block text-sm font-medium text-carbon-800">{tr('Name on the networks', 'الاسم على الشبكات')}</label>
                        <input id={ids[2]} dir="ltr" value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@yourbrand" maxLength={60} className={cn(inputClass, 'h-10')} />
                    </div>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button type="submit" size="sm" disabled={!valid} loading={busy === 'save'}>{tr('Save', 'حفظ')}</Button>
                    <Button type="button" size="sm" variant="ghost" loading={busy === 'test'} onClick={() => void test()}>{tr('Test picture making', 'اختبار صنع الصور')}</Button>
                </div>
            </form>
        </Panel>
    );
}

function Recent({ rows }: { rows: Row[] }) {
    const { tr, num, moment, label } = useWords();
    return (
        <Panel title={tr('Recently published', 'نُشر مؤخرًا')} sub={tr('Your latest live posts and how they do', 'أحدث منشوراتك وأداؤها')}>
            {rows.length === 0 ? <p className="text-body-sm text-carbon-500">{tr('Nothing published yet. Your first post will show up here.', 'لم يُنشر شيء بعد. سيظهر أول منشور هنا.')}</p> : (
                <ul className="divide-y divide-carbon-100">
                    {rows.map((p) => (
                        <li key={p.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                            <div className="min-w-0 flex-1">
                                <Link href={`/posts/${p.id}`} className="block truncate text-body-sm font-medium text-carbon-900 hover:underline"><bdi>{p.topic || p.content || tr('Post without text', 'منشور بلا نص')}</bdi></Link>
                                <p className="text-xs text-carbon-500">{label(PLATFORMS, p.platform ?? (p.integration?.identifier === 'twitter' ? 'x' : p.integration?.identifier))} · {moment(p.published_at)}</p>
                            </div>
                            {p.metric?.classification && <Badge tone={CLASS_TONE[p.metric.classification]}>{label(CLASSES, p.metric.classification)}</Badge>}
                            <span className="shrink-0 text-body-sm font-semibold tabular-nums" title={tr('Reach', 'الوصول')}>{p.metric?.reach ? num(p.metric.reach) : '—'}</span>
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    );
}

export default function Compose() {
    const { tr } = useWords();
    const { data, error, reload } = useApi<Row>('/api/marketing/compose');
    const [mode, setMode] = useState<'ai' | 'manual'>('ai');
    const [turn, setTurn] = useState(0);
    const changed = useCallback(() => { reload(); setTurn((n) => n + 1); }, [reload]);
    if (!data) return <Loading error={error} reload={reload} />;
    const side = (key: 'ai' | 'manual', icon: ReactNode, text: string) => (
        <button type="button" aria-pressed={mode === key} onClick={() => setMode(key)} className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors', mode === key ? 'bg-card text-carbon-900 shadow-card' : 'text-carbon-500 hover:text-carbon-900')}>{icon}{text}</button>
    );
    return (
        <div className="space-y-5">
            <div className="grid items-start gap-5 xl:grid-cols-3">
                <div className="min-w-0 space-y-5 xl:col-span-2">
                    <Panel title={tr('Compose a post', 'إنشاء منشور')} sub={mode === 'ai' ? tr('Describe it. The AI writes the caption, the hashtags and two other versions', 'صِف ما تريد، ويكتب الذكاء الاصطناعي النص والوسوم وصيغتين أخريين') : tr('Write it yourself, add hashtags and attach files', 'اكتبه بنفسك وأضف الوسوم والملفات')}>
                        <div className="mb-5 flex w-fit rounded-lg bg-carbon-100 p-0.5">{side('ai', <Sparkles size={14} />, tr('With AI', 'بالذكاء الاصطناعي'))}{side('manual', <PenLine size={14} />, tr('Write my own', 'أكتبه بنفسي'))}</div>
                        <Editor key={mode} mode={mode} info={data} onDone={changed} />
                    </Panel>
                    <Recent rows={data.recent} />
                </div>
                <div className="min-w-0 space-y-5">
                    <Bulk info={data} onDone={changed} />
                    <Bulk batch info={data} onDone={changed} />
                    <Branding key={data.brand.logo_path ?? ''} brand={data.brand} onSaved={reload} />
                </div>
            </div>
            <section aria-label={tr('Calendar', 'التقويم')}><CalendarPanel key={turn} /></section>
        </div>
    );
}
