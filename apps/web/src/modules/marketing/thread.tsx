'use client';

import { TextArea } from '@components/Controls';
import { EyeOff, MessageSquare, Send, Sparkles, Trash2, UserPlus } from 'lucide-react';
import { ReactNode, useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { Badge, inputClass, Loading, Row, useDialogs, useRun, useWords } from '../kit';
import { sales } from '../customer';
import { aiNote } from '../leads';
import { marketing } from './compose';

/** The post on the network, and the account that answers for it. */
export interface Place { platform: string; integration_id: string | null; canModerate: boolean; canReadNames?: boolean; page: Row | null }

const byAge = (rows: Row[]): Row[] => [...rows].sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
/** What we just wrote, until the network lists it by itself. */
const ours = (r: Row, text: string, page: Row | null): Row =>
    r.comment ?? { id: r.comment_id ?? `local-${Date.now()}`, text, author: (r.page ?? page)?.name ?? null, authorPicture: (r.page ?? page)?.picture ?? null, createdAt: new Date().toISOString(), likeCount: 0, fromPage: true, hidden: false, replies: [] };

/** Says why a control is off to those who point at it and to those who listen to the page. */
function Act({ label, why, disabled, onClick, children, danger }: { label: string; why?: string; disabled?: boolean; onClick: () => void; children: ReactNode; danger?: boolean }) {
    return <Button type="button" variant="ghost" size="sm" className={cn('h-8 px-2 text-xs', danger && 'text-error')} aria-label={why ? `${label}: ${why}` : label} title={why ?? label} disabled={disabled || Boolean(why)} onClick={onClick}>{children}</Button>;
}

function Write({ label, action, onSend, initial = '', onCancel }: { label: string; action: string; onSend: (text: string) => Promise<boolean>; initial?: string; onCancel?: () => void }) {
    const { tr } = useWords();
    const [text, setText] = useState(initial);
    const [busy, setBusy] = useState(false);
    useEffect(() => setText(initial), [initial]);
    const send = async () => {
        if (!text.trim() || busy) return;
        setBusy(true);
        // What was not sent stays, to be tried again.
        if (await onSend(text.trim())) setText('');
        setBusy(false);
    };
    return (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <TextArea dir="auto" chat rows={2} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} aria-label={label} placeholder={label} className={cn(inputClass, 'min-w-0 flex-1 basis-60 py-2.5 leading-relaxed')}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
            {onCancel && <Button type="button" size="sm" variant="secondary" onClick={onCancel}>{tr('Cancel', 'إلغاء')}</Button>}
            <Button type="submit" size="sm" loading={busy} disabled={!text.trim()}><Send size={14} className="rtl:-scale-x-100" />{action}</Button>
        </form>
    );
}

function Said({ c, place, postId, onReply, onChange, onGone }: { c: Row; place: Place; postId: string; onReply: (text: string) => Promise<boolean>; onChange: (part: Row) => void; onGone: () => void }) {
    const { tr, num, moment } = useWords();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState('');
    const [idea, setIdea] = useState<Row | null>(null);
    const [liked, setLiked] = useState(false);
    const fb = place.platform === 'facebook';
    const local = String(c.id).startsWith('local-');
    const input = { platform: place.platform, comment_id: c.id, integration_id: place.integration_id };
    const blocked = fb && !place.canModerate ? tr('reconnect Facebook and allow “Manage engagement” first', 'أعد ربط فيسبوك واسمح بإدارة التفاعل أولًا') : local ? tr('refresh the comments first', 'حدّث التعليقات أولًا') : undefined;
    const cannotHide = !fb && c.fromPage && !c.hidden ? tr('Instagram always shows your own comments', 'إنستجرام يعرض تعليقات حسابك دائمًا') : undefined;
    const named = c.fromPage ? (place.page?.name ?? tr('Your page', 'صفحتك')) : c.author;
    const name = named || (fb ? tr('Facebook user', 'مستخدم فيسبوك') : tr('Instagram user', 'مستخدم إنستجرام'));
    const hint = named ? undefined : fb && place.canReadNames === false
        ? tr('Meta did not share this name. Connecting Facebook again with “Read user content” shows more names.', 'لم ترسل Meta هذا الاسم. إعادة ربط فيسبوك مع السماح بقراءة محتوى المستخدمين تُظهر أسماء أكثر.')
        : tr('Meta did not share the name of this person.', 'لم ترسل Meta اسم هذا الشخص.');
    const suggest = () => void run('suggest', () => marketing('suggest_reply', { platform: place.platform, comment_text: c.text })).then((r) => {
        if (!r) return;
        if (r.ai_failure || !r.reply_suggestion) return notice(aiNote(tr, r), false);
        setIdea(r); setDraft(r.reply_suggestion); setOpen(true);
    });
    const lead = () => dialogs.form(tr('Add to Sales', 'إضافة إلى المبيعات'), {
        fields: [{ name: 'name', label: ['Name', 'الاسم'], required: true }, { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', half: true }, { name: 'phone', label: ['Phone', 'الهاتف'], half: true }, { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 3 }],
        initial: { name: named ?? '', notes: c.text }, submit: tr('Add', 'إضافة'), save: (v) => sales('create_lead', { ...v, source: place.platform }), onDone: () => notice(tr('Added to Sales.', 'أُضيف إلى المبيعات.')),
    });
    return (
        <div className={cn('space-y-1.5 rounded-xl border p-3', c.fromPage ? 'border-carbon-200 bg-carbon-50' : 'border-carbon-100 bg-card', c.hidden && 'border-dashed')}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                {(c.authorPicture || (c.fromPage && place.page?.picture)) && <img src={c.authorPicture ?? place.page?.picture} alt="" className="size-5 rounded-full object-cover" />}
                <span dir="auto" title={hint} className={cn('min-w-0 truncate font-semibold', named ? 'text-carbon-900' : 'text-carbon-500')}>{name}</span>
                {c.fromPage && <Badge>{tr('Page', 'الصفحة')}</Badge>}
                {c.hidden && <Badge tone="warn">{tr('Hidden', 'مخفي')}</Badge>}
                {idea?.detected_lead && <Badge tone="good">{tr('May want to buy', 'قد يرغب في الشراء')}</Badge>}
                <span className="ms-auto text-carbon-500">{moment(c.createdAt)}</span>
            </div>
            <p dir="auto" className={cn('whitespace-pre-line break-words text-body-sm', c.hidden ? 'text-carbon-500' : 'text-carbon-800')}>{c.text}</p>
            <div className="flex flex-wrap items-center">
                <Act label={tr('Reply', 'رد')} why={blocked} onClick={() => setOpen(!open)}><MessageSquare size={14} />{tr('Reply', 'رد')}</Act>
                {!c.fromPage && c.text && <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" loading={busy === 'suggest'} onClick={suggest}><Sparkles size={14} />{tr('Suggest a reply', 'اقتراح رد')}</Button>}
                {fb && <Act label={tr('Like', 'إعجاب')} why={blocked} disabled={liked || busy !== null} onClick={() => void run('like', () => marketing('like_comment', input)).then((r) => r && setLiked(true))}>{liked ? tr('Liked', 'أُعجبت به') : tr('Like', 'إعجاب')}{c.likeCount + (liked ? 1 : 0) > 0 && <span className="tabular-nums text-carbon-500">{num(c.likeCount + (liked ? 1 : 0))}</span>}</Act>}
                {!fb && c.likeCount > 0 && <span className="px-2 text-xs text-carbon-500">{tr(`${num(c.likeCount)} likes`, `${num(c.likeCount)} إعجاب`)}</span>}
                <Act label={c.hidden ? tr('Show again', 'إظهار') : tr('Hide', 'إخفاء')} why={blocked ?? cannotHide} disabled={busy !== null} onClick={() => void run('hide', () => marketing('hide_comment', { ...input, hidden: !c.hidden, post_id: postId })).then((r) => r && onChange({ hidden: r.hidden }))}>
                    <EyeOff size={14} />{c.hidden ? tr('Show again', 'إظهار') : tr('Hide', 'إخفاء')}
                </Act>
                <Act danger label={tr('Delete the comment', 'حذف التعليق')} why={blocked} onClick={() => dialogs.confirm(tr('Delete the comment', 'حذف التعليق'), tr('It is deleted from the network for everybody. This cannot be undone.', 'يُحذف من الشبكة لدى الجميع. لا يمكن التراجع عن ذلك.'), tr('Delete', 'حذف'), () => marketing('delete_comment', input), onGone)}><Trash2 size={14} /></Act>
            </div>
            {idea?.detected_lead && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-success-bg px-3 py-2 text-xs text-carbon-800">
                    <span dir="auto" className="min-w-0 flex-1 basis-40">{idea.lead_intent_signals?.length ? idea.lead_intent_signals.join(' · ') : tr('This looks like somebody who wants to buy.', 'يبدو أن هذا الشخص يريد الشراء.')}</span>
                    <Button type="button" size="sm" variant="secondary" onClick={lead}><UserPlus size={14} />{tr('Add to Sales', 'إضافة إلى المبيعات')}</Button>
                </div>
            )}
            {open && !blocked && <Write label={tr('Write a reply', 'اكتب ردًا')} action={tr('Send the reply', 'إرسال الرد')} initial={draft} onCancel={() => setOpen(false)} onSend={async (text) => { const ok = await onReply(text); if (ok) { setOpen(false); setDraft(''); } return ok; }} />}
        </div>
    );
}

/** Everything said under one post, read from the network now. */
export default function Thread({ postId, place, onAdded }: { postId: string; place: Place; onAdded: () => void }) {
    const { tr } = useWords();
    const { run } = useRun();
    const [data, setData] = useState<Row | null>(null);
    const [failed, setFailed] = useState(false);
    const [turn, setTurn] = useState(0);
    const { platform, integration_id } = place;
    useEffect(() => {
        let live = true;
        setFailed(false);
        void run('read', () => marketing('list_post_comments', { platform, post_id: postId, integration_id })).then((r) => { if (live) { if (r) setData(r); else setFailed(true); } });
        return () => { live = false; };
    }, [platform, postId, integration_id, turn]); // eslint-disable-line react-hooks/exhaustive-deps
    if (failed) return <p className="flex flex-wrap items-center gap-2 text-body-sm text-error">{tr('Could not read the comments.', 'تعذر قراءة التعليقات.')}<Button size="sm" variant="secondary" onClick={() => setTurn(turn + 1)}>{tr('Try again', 'حاول مرة أخرى')}</Button></p>;
    if (!data) return <Loading />;
    const here: Place = { ...place, page: data.page ?? place.page, canModerate: data.canModerate, canReadNames: data.canReadNames };
    const rows = data.comments as Row[];
    // Two things may be under way at once, so each change starts from what is there when it lands.
    const set = (change: (comments: Row[]) => Row[]) => setData((d) => d && { ...d, comments: change(d.comments) });
    const edit = (id: string, part: Row | null) => set((all) => all.flatMap((c) => (c.id === id ? (part ? [{ ...c, ...part }] : []) : [{ ...c, replies: c.replies.flatMap((r: Row) => (r.id === id ? (part ? [{ ...r, ...part }] : []) : [r])) }])));
    // Networks keep two levels: an answer to an answer belongs to the first comment.
    const reply = async (top: Row, message: string) => {
        const r = await run('reply', () => marketing('reply_comment', { platform, comment_id: top.id, message, integration_id }), tr('The reply is out.', 'نُشر الرد.'));
        if (!r) return false;
        set((all) => all.map((c) => (c.id === top.id ? { ...c, replies: byAge([...c.replies, ours(r, message, here.page)]) } : c)));
        onAdded();
        return true;
    };
    const add = async (message: string) => {
        const r = await run('add', () => marketing('comment_on_post', { platform, post_id: postId, message, integration_id }), tr('The comment is out.', 'نُشر التعليق.'));
        if (!r) return false;
        set((all) => byAge([...all, ours(r, message, here.page)]));
        onAdded();
        return true;
    };
    const line = (c: Row, top: Row) => <Said key={c.id} c={c} place={here} postId={postId} onReply={(text) => reply(top, text)} onChange={(part) => edit(c.id, part)} onGone={() => edit(c.id, null)} />;
    const who = here.page?.name ?? tr('your page', 'صفحتك');
    return (
        <div className="space-y-3">
            {rows.length === 0 ? <p className="py-2 text-center text-body-sm text-carbon-500">{tr('No comments yet.', 'لا توجد تعليقات بعد.')}</p> : (
                <ul className="space-y-3">{rows.map((c) => (
                    <li key={c.id} className="space-y-2">
                        {line(c, c)}
                        {c.replies.length > 0 && <ul className="ms-3 space-y-2 border-s-2 border-carbon-200 ps-3">{c.replies.map((r: Row) => <li key={r.id}>{line(r, c)}</li>)}</ul>}
                    </li>
                ))}</ul>
            )}
            {platform === 'instagram' && <Write label={tr(`Comment as ${who}`, `علّق باسم ${who}`)} action={tr('Post', 'نشر')} onSend={add} />}
        </div>
    );
}
