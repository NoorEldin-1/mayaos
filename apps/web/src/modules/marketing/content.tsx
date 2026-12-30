'use client';

import axios from 'axios';
import { BarChart3, ChevronLeft, ChevronRight, Copy, ExternalLink, ImageIcon, Pencil, RefreshCw, Rocket, Search, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Badge, Bars, Empty, inputClass, Loading, Option, post, Row, Tone, useApi, useDialogs, useRun, useWords } from '../kit';
import { useBoost } from './boost';
import { CLASS_TONE, CLASSES } from '../shared';
import { Editor, PLATFORMS, POST_TYPES } from './compose';
import LiveFeed from './feed';
import { NETWORKS } from './numbers';

export const STATES: readonly Option[] = [['DRAFT', ['Draft', 'مسودة']], ['QUEUE', ['Scheduled', 'مجدول']], ['PUBLISHED', ['Published', 'منشور']], ['ERROR', ['Failed', 'فشل']]];
export const STATE_TONE: Record<string, Tone> = { DRAFT: 'neutral', QUEUE: 'info', PUBLISHED: 'good', ERROR: 'bad' };
const SORTS: readonly Option[] = [['newest', ['Newest', 'الأحدث']], ['oldest', ['Oldest', 'الأقدم']], ['published', ['Publishing date', 'تاريخ النشر']], ['reach', ['Most reach', 'الأكثر وصولًا']], ['likes', ['Most likes', 'الأكثر إعجابًا']], ['comments', ['Most comments', 'الأكثر تعليقات']]];
const VIDEO = /\.(mp4|mov|m4v|avi|webm)(\?|$)/i;

const useChannels = () => (useApi<Row[]>('/api/integrations?organic=1').data ?? []) as Row[];

export function Thumb({ image, className }: { image: Row[] | null; className?: string }) {
    const url = image?.find((i) => i.url)?.url as string | undefined;
    const frame = cn('flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-carbon-100 text-carbon-400', className);
    if (!url) return <span className={frame} aria-hidden><ImageIcon size={18} /></span>;
    return VIDEO.test(url) ? <video src={`${url}#t=0.1`} muted preload="metadata" className={cn(frame, 'object-cover')} /> : <img src={url} alt="" loading="lazy" className={cn(frame, 'object-cover')} />;
}

export function Metrics({ metric }: { metric: Row | null }) {
    const { tr, num } = useWords();
    if (!metric) return null;
    const shown = ([[tr('reach', 'وصول'), metric.reach], [tr('likes', 'إعجاب'), metric.likes], [tr('comments', 'تعليق'), metric.comments], [tr('shares', 'مشاركة'), metric.shares], [tr('clicks', 'نقرة'), metric.clicks]] as [string, number][]).filter(([, n]) => n > 0);
    return shown.length ? <span className="flex flex-wrap gap-x-3 text-xs text-carbon-600">{shown.map(([name, n]) => <span key={name}><b className="font-semibold tabular-nums text-carbon-900">{num(n)}</b> {name}</span>)}</span> : null;
}

const REACTIONS: readonly Option[] = [['like', ['Like', 'إعجاب']], ['love', ['Love', 'أحببته']], ['wow', ['Wow', 'واو']], ['haha', ['Haha', 'هاها']], ['sorry', ['Sad', 'أحزنني']], ['anger', ['Angry', 'أغضبني']]];

/** Every number of one post, and how it did against the others of its account. */
export function PostNumbers({ item }: { item: Row }) {
    const { tr, num, label, moment } = useWords();
    const { busy, run } = useRun();
    const [m, setM] = useState<Row | null>(item.metric);
    const refresh = () => void run('numbers', () => post(`/api/marketing/content/${item.id}/numbers`)).then((r) => r && setM(r.metric));
    const rows: [string, number][] = m ? [[tr('Reach', 'الوصول'), m.reach], [tr('Views', 'المشاهدات'), m.impressions], [tr('Reactions', 'التفاعلات'), m.likes], [tr('Comments', 'التعليقات'), m.comments], [tr('Shares', 'المشاركات'), m.shares], [tr('Saves', 'مرات الحفظ'), m.saves], [tr('Clicks', 'النقرات'), m.clicks], [tr('Video views', 'مشاهدات الفيديو'), m.video_views]] : [];
    const kinds = Object.entries((m?.reactions_breakdown ?? {}) as Record<string, number>).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    return (
        <div className="space-y-5">
            <p dir="auto" className="line-clamp-3 whitespace-pre-line text-body-sm text-carbon-700">{item.content}</p>
            {!m ? <p className="text-body-sm text-carbon-500">{tr('The network has not given any numbers yet. They are read every night.', 'لم ترسل الشبكة أي أرقام بعد. تُقرأ كل ليلة.')}</p> : (
                <>
                    {m.classification && <p className="flex flex-wrap items-center gap-2 text-body-sm"><Badge tone={CLASS_TONE[m.classification]}>{label(CLASSES, m.classification)}</Badge><span className="text-carbon-600">{tr(`Score ${num(m.score, 2)}. Reach ${num(m.reach_index, 2)} times and engagement ${num(m.engagement_index, 2)} times what is usual for this account.`, `الدرجة ${num(m.score, 2)}. الوصول ${num(m.reach_index, 2)} والتفاعل ${num(m.engagement_index, 2)} ضعف المعتاد لهذا الحساب.`)}</span></p>}
                    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-carbon-200 bg-carbon-200 sm:grid-cols-4">{rows.map(([name, n]) => <div key={name} className="bg-card p-3"><dt className="text-xs text-carbon-500">{name}</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{num(n)}</dd></div>)}</dl>
                    {kinds.length > 0 && <Bars rows={kinds.map(([kind, n]) => ({ name: label(REACTIONS, kind), value: n, text: num(n) }))} empty="" />}
                </>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-carbon-500">{m?.fetched_at ? tr(`Read ${moment(m.fetched_at)}`, `قُرئت ${moment(m.fetched_at)}`) : ''}</p><Button size="sm" variant="secondary" loading={busy === 'numbers'} onClick={refresh}><RefreshCw size={14} />{tr('Read them now', 'قراءتها الآن')}</Button></div>
        </div>
    );
}

/** "#content?state=ERROR" opens the list already narrowed. */
const fromHash = (key: string): string => new URLSearchParams(window.location.hash.split('?')[1] ?? '').get(key) ?? '';

function CopyDialog({ item, channels, onDone }: { item: Row; channels: Row[]; onDone: () => void }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const [picked, setPicked] = useState<string[]>(item.integration_id ? [item.integration_id] : []);
    const flip = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    return (
        <div className="space-y-5">
            <p className="text-body-sm text-carbon-600">{tr('A draft is made for every channel you choose. Nothing is published.', 'تُنشأ مسودة لكل قناة تختارها. لن يُنشر شيء.')}</p>
            <fieldset className="max-h-72 space-y-1 overflow-y-auto">
                <legend className="sr-only">{tr('Channels', 'القنوات')}</legend>
                {channels.map((c) => <label key={c.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-carbon-50"><input type="checkbox" checked={picked.includes(c.id)} onChange={() => flip(c.id)} className="size-4 accent-pulse-600" /><bdi className="min-w-0 truncate">{c.name}</bdi></label>)}
            </fieldset>
            <div className="flex justify-end">
                <Button loading={busy === 'copy'} onClick={() => void run('copy', () => post(`/api/marketing/content/${item.id}/copy`, { integration_ids: picked }), tr('Drafts are ready', 'المسودات جاهزة')).then((r) => r && onDone())}><Copy size={16} />{tr('Make drafts', 'إنشاء المسودات')}</Button>
            </div>
        </div>
    );
}

export function EditDialog({ item, onDone }: { item: Row; onDone: () => void }) {
    const { data, error, reload } = useApi<Row>('/api/marketing/compose');
    return data ? <Editor mode="manual" info={data} item={item} onDone={onDone} /> : <Loading error={error} reload={reload} />;
}

export function Content() {
    const { tr, say, num, moment, label, isRtl } = useWords();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const channels = useChannels();
    const campaigns = (useApi<Row>('/api/records/campaigns?all=1').data?.data ?? []) as Row[];
    const [typed, setTyped] = useState('');
    const [filter, setFilter] = useState<Record<string, string>>(() => ({ q: '', state: fromHash('state'), channel: '', campaign: '', sort: 'newest' }));
    const [page, setPage] = useState(1);
    const [picked, setPicked] = useState<string[]>([]);
    const set = (part: Record<string, string>) => { setFilter((f) => ({ ...f, ...part })); setPage(1); setPicked([]); };
    useEffect(() => {
        if (typed.trim() === filter.q) return;
        const wait = setTimeout(() => set({ q: typed.trim() }), 300);
        return () => clearTimeout(wait);
    }, [typed, filter.q]);
    const { data, error, reload } = useApi<Row>(`/api/marketing/content?${new URLSearchParams({ ...Object.fromEntries(Object.entries(filter).filter(([, v]) => v)), page: String(page) })}`);
    const rows: Row[] = data?.data ?? [];
    const boost = useBoost(reload);
    const flip = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    const bulk = (body: object, done: string) => run('bulk', () => post('/api/marketing/content/bulk', { ids: picked, ...body }), done).then((r) => { if (r) { setPicked([]); reload(); } });
    const select = cn(inputClass, 'h-10 w-auto max-w-44');
    const total = Object.values((data?.states ?? {}) as Record<string, number>).reduce((s, n) => s + n, 0);
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1 basis-48">
                    <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-carbon-400" aria-hidden />
                    <input type="search" dir="auto" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={tr('Search posts', 'بحث في المنشورات')} placeholder={tr('Search posts', 'بحث في المنشورات')} className={cn(inputClass, 'h-10 ps-9')} />
                </div>
                <select aria-label={tr('Status', 'الحالة')} value={filter.state} onChange={(e) => set({ state: e.target.value })} className={select}>
                    <option value="">{tr('Status: all', 'الحالة: الكل')}{data ? ` (${num(total)})` : ''}</option>
                    {STATES.map(([v, text]) => <option key={v} value={v}>{say(text)}{data ? ` (${num(data.states[v] ?? 0)})` : ''}</option>)}
                </select>
                <select aria-label={tr('Channel', 'القناة')} value={filter.channel} onChange={(e) => set({ channel: e.target.value })} className={select}>
                    <option value="">{tr('Channel: all', 'القناة: الكل')}</option>
                    {channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    <option value="none">{tr('Without a channel', 'بلا قناة')}</option>
                </select>
                {campaigns.length > 0 && (
                    <select aria-label={tr('Campaign', 'الحملة')} value={filter.campaign} onChange={(e) => set({ campaign: e.target.value })} className={select}>
                        <option value="">{tr('Campaign: all', 'الحملة: الكل')}</option>
                        {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        <option value="none">{tr('Without a campaign', 'بلا حملة')}</option>
                    </select>
                )}
                <select aria-label={tr('Order', 'الترتيب')} value={filter.sort} onChange={(e) => set({ sort: e.target.value })} className={select}>
                    {SORTS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}
                </select>
            </div>

            {picked.length > 0 && (
                <div role="region" aria-label={tr('Chosen posts', 'المنشورات المختارة')} className="flex flex-wrap items-center gap-2 rounded-xl border border-carbon-200 bg-card p-3">
                    <span className="me-auto text-body-sm font-medium">{tr(`${num(picked.length)} chosen`, `${num(picked.length)} مختارة`)}</span>
                    {campaigns.length > 0 && (
                        <select aria-label={tr('Put in a campaign', 'إضافة إلى حملة')} value="" onChange={(e) => void bulk({ action: 'campaign', campaign_id: e.target.value === 'none' ? null : e.target.value }, tr('Saved', 'تم الحفظ'))} className={cn(inputClass, 'h-8 w-auto max-w-44 text-xs')}>
                            <option value="" disabled>{tr('Put in a campaign', 'إضافة إلى حملة')}</option>
                            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                            <option value="none">{tr('Take out of its campaign', 'إخراج من الحملة')}</option>
                        </select>
                    )}
                    <Button size="sm" variant="secondary" loading={busy === 'bulk'} onClick={() => void bulk({ action: 'draft' }, tr('Moved to drafts', 'نُقلت إلى المسودات'))}>{tr('Back to drafts', 'إرجاع إلى المسودات')}</Button>
                    <Button size="sm" variant="secondary" onClick={() => dialogs.confirm(tr('Delete posts', 'حذف المنشورات'), tr(`Delete ${num(picked.length)} posts from MayaOS? Posts that are already on the networks stay there.`, `هل تريد حذف ${num(picked.length)} منشورات من MayaOS؟ ما نُشر على الشبكات يبقى عليها.`), tr('Delete', 'حذف'), () => post('/api/marketing/content/bulk', { ids: picked, action: 'delete' }), () => { setPicked([]); reload(); })}><Trash2 size={14} />{tr('Delete', 'حذف')}</Button>
                </div>
            )}

            {!data ? <Loading error={error} reload={reload} /> : rows.length === 0 ? (
                <Empty text={total ? tr('No post matches.', 'لا يوجد منشور مطابق.') : tr('No posts yet. Write the first one in Compose.', 'لا توجد منشورات بعد. اكتب أول منشور من تبويب الإنشاء.')} />
            ) : (
                <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">
                    {rows.map((p) => (
                        <li key={p.id} className="flex items-start gap-3 p-4">
                            <input type="checkbox" aria-label={tr('Choose this post', 'اختيار هذا المنشور')} checked={picked.includes(p.id)} onChange={() => flip(p.id)} className="mt-1 size-4 shrink-0 accent-pulse-600" />
                            <Thumb image={p.image} className="hidden size-14 sm:flex" />
                            <div className="min-w-0 flex-1 space-y-1.5">
                                {p.topic && <p className="truncate text-body-sm font-semibold text-carbon-900"><bdi>{p.topic}</bdi></p>}
                                <Link href={`/posts/${p.id}`} className="block"><span dir="auto" className="line-clamp-2 text-body-sm text-carbon-900 hover:underline">{p.content || tr('Post without text', 'منشور بلا نص')}</span></Link>
                                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-carbon-500">
                                    <Badge tone={STATE_TONE[p.state]}>{label(STATES, p.state)}</Badge>
                                    {p.integration ? <bdi>{p.integration.name}</bdi> : p.platform ? label(PLATFORMS, p.platform) : tr('Without a channel', 'بلا قناة')}
                                    {p.post_type && <span>{label(POST_TYPES, p.post_type)}</span>}
                                    <span>{moment(p.published_at ?? p.created_at)}</span>
                                    {p.campaign_id && <span>{campaigns.find((c) => c.id === p.campaign_id)?.name}</span>}
                                </p>
                                {p.hashtags?.length > 0 && <p dir="auto" className="line-clamp-1 text-xs text-carbon-500">{p.hashtags.map((t: string) => `#${t}`).join(' ')}</p>}
                                <span className="flex flex-wrap items-center gap-2"><Metrics metric={p.metric} />{p.metric?.classification && <Badge tone={CLASS_TONE[p.metric.classification]}>{label(CLASSES, p.metric.classification)}</Badge>}</span>
                                {p.state === 'ERROR' && p.error && <p dir="auto" className="line-clamp-2 text-xs text-error">{p.error}</p>}
                            </div>
                            <div className="flex shrink-0">
                                {p.state !== 'PUBLISHED' && <Button variant="ghost" size="sm" className="px-2" aria-label={tr('Edit the post', 'تعديل المنشور')} onClick={() => dialogs.open(tr('Edit the post', 'تعديل المنشور'), <EditDialog item={p} onDone={() => { dialogs.close(); reload(); }} />, true)}><Pencil size={15} /></Button>}
                                {p.state === 'PUBLISHED' && <Button variant="ghost" size="sm" className="px-2" aria-label={tr('Numbers of the post', 'أرقام المنشور')} onClick={() => dialogs.open(tr('Numbers of the post', 'أرقام المنشور'), <PostNumbers item={p} />, true)}><BarChart3 size={15} /></Button>}
                                {p.release_url && <a href={p.release_url} target="_blank" rel="noreferrer" aria-label={tr('Open on the network', 'فتح على الشبكة')} className="flex size-8 items-center justify-center rounded-lg text-carbon-600 hover:bg-carbon-100"><ExternalLink size={15} /></a>}
                                {p.state === 'PUBLISHED' && (p.integration?.identifier ?? p.platform) === 'facebook' && <Button variant="ghost" size="sm" className="px-2" aria-label={tr('Boost the post', 'ترويج المنشور')} onClick={() => boost(p)}><Rocket size={15} /></Button>}
                                <Button variant="ghost" size="sm" className="px-2" aria-label={tr('Copy as a draft', 'نسخ كمسودة')} onClick={() => dialogs.open(tr('Copy as a draft', 'نسخ كمسودة'), <CopyDialog item={p} channels={channels} onDone={() => { dialogs.close(); reload(); }} />)}><Copy size={15} /></Button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {data && data.last_page > 1 && (
                <nav aria-label={tr('Pages', 'الصفحات')} className="flex items-center justify-center gap-3 text-body-sm">
                    <Button variant="secondary" size="sm" disabled={page <= 1} aria-label={tr('Previous page', 'الصفحة السابقة')} onClick={() => { setPage(page - 1); setPicked([]); }}>{isRtl ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}</Button>
                    <span className="tabular-nums">{num(page)} / {num(data.last_page)}</span>
                    <Button variant="secondary" size="sm" disabled={page >= data.last_page} aria-label={tr('Next page', 'الصفحة التالية')} onClick={() => { setPage(page + 1); setPicked([]); }}>{isRtl ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}</Button>
                </nav>
            )}
        </div>
    );
}

/** What one page published, newest first, with the numbers its network gave. */
function Feed({ channel }: { channel: Row }) {
    const { tr, num, moment, label } = useWords();
    const { busy, run } = useRun();
    const [rows, setRows] = useState<Row[] | null>(null);
    const [last, setLast] = useState(1);
    const [page, setPage] = useState(1);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let live = true;
        axios.get<Row>(`/api/marketing/content?state=PUBLISHED&sort=published&channel=${channel.id}&page=${page}`).then((r) => {
            if (!live) return;
            setRows((old) => [...(page === 1 ? [] : (old ?? [])), ...r.data.data]);
            setLast(r.data.last_page);
        }, () => live && setFailed(true));
        return () => { live = false; };
    }, [channel.id, page]);
    const refresh = (p: Row) => void run(p.id, () => post(`/api/marketing/content/${p.id}/numbers`)).then((r) => r && setRows((all) => all!.map((x) => (x.id === p.id ? { ...x, metric: r.metric } : x))));
    return (
        <section aria-label={channel.name} className="flex w-[86vw] max-w-80 shrink-0 snap-start flex-col rounded-2xl border border-carbon-200 bg-card sm:w-80">
            <header className="flex items-center gap-3 border-b border-carbon-100 p-4">
                {channel.profile_picture ? <img src={channel.profile_picture} alt="" className="size-9 rounded-full object-cover" /> : <span className="flex size-9 items-center justify-center rounded-full bg-carbon-100 text-sm font-semibold text-carbon-600">{String(channel.name)[0]}</span>}
                <div className="min-w-0"><h3 className="truncate text-body-sm font-semibold"><bdi>{channel.name}</bdi></h3><p className="text-xs text-carbon-500">{label(NETWORKS, channel.identifier)}</p></div>
                {channel.disabled && <Badge tone="warn">{tr('Disconnected', 'غير متصل')}</Badge>}
            </header>
            <div tabIndex={0} role="group" aria-label={tr(`Posts of ${channel.name}`, `منشورات ${channel.name}`)} className="scrollbar-custom max-h-[65vh] flex-1 space-y-4 overflow-y-auto p-4">
                {failed ? <p className="text-body-sm text-error">{tr('Could not load the posts.', 'تعذر تحميل المنشورات.')}</p> : !rows ? <Loading /> : rows.length === 0 ? <p className="py-6 text-center text-body-sm text-carbon-500">{tr('Nothing published from here yet.', 'لم يُنشر شيء من هنا بعد.')}</p> : rows.map((p) => (
                    <article key={p.id} className="space-y-2 border-b border-carbon-100 pb-4 last:border-0 last:pb-0">
                        {p.image?.some((i: Row) => i.url) && <Thumb image={p.image} className="aspect-video w-full" />}
                        <p dir="auto" className="line-clamp-6 whitespace-pre-line text-body-sm text-carbon-900">{p.content}</p>
                        <Metrics metric={p.metric} />
                        <div className="flex items-center gap-1 text-xs text-carbon-500">
                            <span className="me-auto">{moment(p.published_at)}</span>
                            <Button variant="ghost" size="sm" className="px-2" loading={busy === p.id} aria-label={tr('Refresh the numbers', 'تحديث الأرقام')} onClick={() => refresh(p)}>{busy !== p.id && <RefreshCw size={14} />}</Button>
                            {p.release_url && <a href={p.release_url} target="_blank" rel="noreferrer" aria-label={tr('Open on the network', 'فتح على الشبكة')} className="flex size-8 items-center justify-center rounded-lg text-carbon-600 hover:bg-carbon-100"><ExternalLink size={14} /></a>}
                        </div>
                    </article>
                ))}
                {page < last && <Button variant="secondary" size="sm" className="w-full" onClick={() => setPage(page + 1)}>{tr('Older posts', 'منشورات أقدم')}</Button>}
            </div>
            {rows && <footer className="border-t border-carbon-100 px-4 py-2 text-xs text-carbon-500">{tr(`${num(rows.length)} posts shown`, `${num(rows.length)} منشورات معروضة`)}</footer>}
        </section>
    );
}

/** The pages as they are now, or what went out from here with its numbers. */
export function Timeline() {
    const { tr } = useWords();
    const [live, setLive] = useState(true);
    return (
        <div className="space-y-5">
            <div role="group" aria-label={tr('What to show', 'ما يظهر')} className="inline-flex gap-0.5 rounded-lg bg-carbon-100 p-0.5 text-xs font-medium">
                {([[true, tr('On the page now', 'على الصفحة الآن')], [false, tr('Sent from here', 'المنشور من هنا')]] as const).map(([v, text]) => (
                    <button key={text} type="button" aria-pressed={live === v} onClick={() => setLive(v)} className={cn('rounded-md px-3 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30', live === v ? 'bg-card font-semibold text-carbon-900 shadow-sidebar-card' : 'text-carbon-600 hover:text-carbon-900')}>{text}</button>
                ))}
            </div>
            {live ? <LiveFeed /> : <Sent />}
        </div>
    );
}

function Sent() {
    const { tr } = useWords();
    const { data, error, reload } = useApi<Row[]>('/api/integrations?organic=1');
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.length) return <Empty text={tr('Connect your pages in Integrations and see what each one published, side by side.', 'اربط صفحاتك من التكاملات لترى ما نشرته كل صفحة، جنبًا إلى جنب.')} action={<Link href="/integrations" className="text-body-sm font-medium underline underline-offset-4">{tr('Open Integrations', 'فتح التكاملات')}</Link>} />;
    return (
        <div className="space-y-3">
            <p className="text-pretty text-body-sm text-carbon-500">{tr('What each page published through MayaOS, with the numbers from its network. They are read every night, or now with the refresh button.', 'ما نشرته كل صفحة من خلال MayaOS مع أرقام شبكتها. تُقرأ الأرقام كل ليلة، أو الآن بزر التحديث.')}</p>
            <div className="scrollbar-custom flex snap-x gap-4 overflow-x-auto pb-3">{data.map((c) => <Feed key={c.id} channel={c} />)}</div>
        </div>
    );
}
