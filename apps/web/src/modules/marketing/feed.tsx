'use client';

import { Select } from '@components/Controls';
import { ExternalLink, Heart, MessageCircle, Pencil, RefreshCw, Share2, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Empty, inputClass, Loading, Option, Row, useApi, useDialogs, useWords } from '../kit';
import { localize, messageOf } from '../messages';
import { marketing } from './compose';
import Thread, { type Place } from './thread';

const NETS: readonly Option[] = [['facebook', ['Facebook', 'فيسبوك']], ['instagram', ['Instagram', 'إنستجرام']], ['x', ['X', 'إكس']], ['linkedin', ['LinkedIn', 'لينكدإن']], ['tiktok', ['TikTok', 'تيك توك']]];
const cardOf = (net: string) => (net === 'x' ? 'twitter' : net);

function Card({ post, place, onChanged }: { post: Row; place: Place; onChanged: () => void }) {
    const { tr, num, moment } = useWords();
    const dialogs = useDialogs();
    const [open, setOpen] = useState(false);
    const [added, setAdded] = useState(0);
    const fb = place.platform === 'facebook';
    const meta = fb || place.platform === 'instagram';
    const id = { post_id: post.id, integration_id: place.integration_id };
    const edit = () => dialogs.form(tr('Edit the post', 'تعديل المنشور'), {
        fields: [{ name: 'message', label: ['Text', 'النص'], type: 'textarea', rows: 8, required: true }], initial: { message: post.text }, children: <p className="text-body-sm text-carbon-600">{tr('It changes on Facebook for everybody.', 'يتغير على فيسبوك لدى الجميع.')}</p>,
        save: (v) => marketing('edit_page_post', { ...v, ...id }), onDone: onChanged,
    });
    const remove = () => dialogs.confirm(tr('Delete the post', 'حذف المنشور'), tr('It is deleted from Facebook with its comments. This cannot be undone.', 'يُحذف من فيسبوك مع تعليقاته. لا يمكن التراجع عن ذلك.'), tr('Delete', 'حذف'), () => marketing('delete_page_post', id), onChanged);
    const counted = [[Heart, post.likeCount, tr('likes', 'إعجاب')], [MessageCircle, post.commentCount + added, tr('comments', 'تعليق')], [Share2, post.shareCount, tr('shares', 'مشاركة')]] as const;
    return (
        <article className="min-w-0 space-y-3 rounded-2xl border border-carbon-200 bg-card p-4">
            <div className="flex gap-4">
                {post.imageUrl && <img src={post.imageUrl} alt="" loading="lazy" className="size-20 shrink-0 rounded-xl object-cover sm:size-28" />}
                <div className="min-w-0 flex-1 space-y-2">
                    <p className="text-xs text-carbon-500">{moment(post.createdAt)}</p>
                    <p dir="auto" className={cn('line-clamp-5 whitespace-pre-line break-words text-body-sm', post.text ? 'text-carbon-900' : 'text-carbon-500')}>{post.text || tr('No caption.', 'بلا نص.')}</p>
                    <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-carbon-600">{counted.map(([Icon, n, name]) => <span key={name} className="inline-flex items-center gap-1"><Icon size={14} aria-hidden /><b className="font-semibold tabular-nums text-carbon-900">{num(n)}</b> {name}</span>)}</p>
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-1 border-t border-carbon-100 pt-3">
                {meta && <Button size="sm" variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}><MessageCircle size={14} />{open ? tr('Close the comments', 'إغلاق التعليقات') : tr('Comments', 'التعليقات')}</Button>}
                {fb && <Button size="sm" variant="ghost" onClick={edit}><Pencil size={14} />{tr('Edit', 'تعديل')}</Button>}
                {fb && <Button size="sm" variant="ghost" onClick={remove}><Trash2 size={14} />{tr('Delete', 'حذف')}</Button>}
                {post.permalink && <a href={post.permalink} target="_blank" rel="noreferrer" className="ms-auto inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-carbon-600 hover:bg-carbon-100"><ExternalLink size={14} />{tr('View', 'عرض')}</a>}
            </div>
            {open && <Thread postId={post.id} place={place} onAdded={() => setAdded((n) => n + 1)} />}
        </article>
    );
}

/** What stands on the page now, whoever published it, read from the network itself. */
export default function LiveFeed() {
    const { tr, say, label, lang } = useWords();
    const cards = useApi<Row[]>('/api/integrations?organic=1').data;
    const [net, setNet] = useState('facebook');
    const [card, setCard] = useState('');
    const [feed, setFeed] = useState<Row | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [turn, setTurn] = useState(0);
    const own = (cards ?? []).filter((c) => c.identifier === cardOf(net) && !c.disabled);
    const integration_id = own.find((c) => c.id === card)?.id ?? own[0]?.id ?? null;
    const known = cards !== null && cards !== undefined;
    useEffect(() => {
        if (!known) return;
        let live = true;
        setFeed(null); setError(null);
        marketing('list_feed', { platform: net, integration_id }).then((r) => live && setFeed(r), (e) => live && setError(messageOf(e, lang)));
        return () => { live = false; };
    }, [net, integration_id, known, turn, lang]);
    const place: Place = { platform: net, integration_id, canModerate: feed?.canModerate ?? false, canReadNames: feed?.canReadNames, page: feed?.page ?? null };
    const again = () => setTurn(turn + 1);
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label={tr('Network', 'الشبكة')} className="flex flex-wrap gap-1.5">
                    {NETS.map(([v, text]) => <button key={v} type="button" aria-pressed={net === v} onClick={() => setNet(v)} className={cn('h-9 rounded-full border px-3.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30', net === v ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 bg-card text-carbon-700 hover:border-carbon-400')}>{say(text)}</button>)}
                </div>
                {own.length > 1 && <Select aria-label={tr('Account', 'الحساب')} value={integration_id ?? ''} onChange={(e) => setCard(e.target.value)} className={cn(inputClass, 'h-9 w-auto max-w-48')}>{own.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
                <Button size="sm" variant="secondary" className="ms-auto" loading={known && !feed && !error} onClick={again}><RefreshCw size={14} />{tr('Refresh', 'تحديث')}</Button>
            </div>
            {net === 'facebook' && feed && feed.posts.length > 0 && !feed.canModerate && (
                <p role="note" className="text-pretty rounded-xl border border-warning-border bg-warning-bg px-4 py-3 text-body-sm">{tr('You can read the comments but not answer, hide or delete them. Reconnect Facebook in Integrations and allow “Manage engagement”.', 'يمكنك قراءة التعليقات دون الرد عليها أو إخفائها أو حذفها. أعد ربط فيسبوك من التكاملات واسمح بإدارة التفاعل.')} <Link href="/integrations" className="font-semibold underline">{tr('Integrations', 'التكاملات')}</Link></p>
            )}
            {net === 'facebook' && feed?.canReadNames === false && feed.posts.length > 0 && <p role="note" className="text-pretty rounded-xl border border-carbon-200 bg-card px-4 py-3 text-body-sm text-carbon-600">{tr('Facebook hides the names of most people who comment. Reconnecting with “Read user content” shows more of them.', 'يخفي فيسبوك أسماء معظم المعلقين. إعادة الربط مع السماح بقراءة محتوى المستخدمين تُظهر المزيد.')}</p>}
            {error ? <Empty text={error} action={<Button size="sm" variant="secondary" onClick={again}>{tr('Try again', 'حاول مرة أخرى')}</Button>} />
                : !feed ? <Loading />
                    : !feed.supported ? <Empty text={localize(feed.message ?? '', lang)} />
                        : feed.posts.length === 0 ? (
                            integration_id
                                ? <Empty text={tr('Nothing on this page yet.', 'لا يوجد شيء على هذه الصفحة بعد.')} action={<a href="#compose" className="text-body-sm font-semibold underline">{tr('Write a post', 'اكتب منشورًا')}</a>} />
                                : <Empty text={tr(`Connect ${label(NETS, net)} in Integrations to see your page here.`, `اربط ${label(NETS, net)} من التكاملات لترى صفحتك هنا.`)} action={<Link href="/integrations" className="text-body-sm font-semibold underline">{tr('Integrations', 'التكاملات')}</Link>} />
                        ) : <div className="grid gap-4 xl:grid-cols-2">{feed.posts.map((p: Row) => <Card key={p.id} post={p} place={place} onChanged={again} />)}</div>}
        </div>
    );
}
