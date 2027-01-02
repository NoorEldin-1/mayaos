'use client';

import { askFirst } from '@components/UI/Ask';
import { Select } from '@components/Controls';
import axios from 'axios';
import { Pause, Play, Trash2, UserMinus } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { usePage } from '@/lib/inertia';
import { Badge, Empty, Form, inputClass, Loading, Option, patch, post, Row, ShareLink, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';

/** The stored names are older than the names people see. */
export const ROLES: readonly Option[] = [['USER', ['Agent', 'موظف']], ['MANAGER', ['Manager', 'مدير']], ['ADMIN', ['Admin', 'مسؤول']], ['SUPERADMIN', ['Owner', 'المالك']]];
const GIVEN = ROLES.slice(0, 3);
export const MEANING: Record<string, readonly [string, string]> = {
    USER: ['Does the daily work: customers, orders, replies.', 'ينفذ العمل اليومي: العملاء والطلبات والردود.'],
    MANAGER: ['Also approves, and steps in for others.', 'يعتمد الطلبات أيضًا ويتدخل بدلًا من غيره.'],
    ADMIN: ['Also runs the team, the money and the settings.', 'يدير الفريق والماليات والإعدادات أيضًا.'],
};

export default function Team() {
    const { tr, say, label, day } = useWords();
    const admin = useIsAdmin();
    const me = usePage().props.auth.user?.id;
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const { data, error, reload } = useApi<Row>('/api/team');
    const [link, setLink] = useState<{ email: string; path: string } | null>(null);
    if (!data) return <Loading error={error} reload={reload} />;
    const { seats } = data;
    const full = seats.limit !== null && seats.used >= seats.limit;

    const act = (key: string, work: () => Promise<unknown>, done: string) => void run(key, work, done).then(reload);
    const remove = (m: Row) => dialogs.confirm(tr('Remove from the team', 'إزالة من الفريق'), tr(`${m.user.name} will no longer reach this workspace. Their account stays.`, `لن يصل ${m.user.name} إلى مساحة العمل بعد الآن، ويبقى حسابه.`), tr('Remove', 'إزالة'), () => axios.delete(`/api/team/members/${m.user.id}`), reload);
    const pause = (m: Row) =>
        dialogs.form(tr(`Pause the seat of ${m.user.name}`, `إيقاف مقعد ${m.user.name} مؤقتًا`), {
            fields: [{ name: 'reason', label: ['Reason', 'السبب'], hint: ['They cannot open this workspace until you resume the seat. Their account and data stay, and the seat is free for somebody else.', 'لن يفتح مساحة العمل حتى تعيد تشغيل المقعد. يبقى حسابه وبياناته، ويصبح المقعد متاحًا لغيره.'] }],
            submit: tr('Pause', 'إيقاف مؤقت'), save: (body) => post(`/api/team/seats/${m.seat.id}/pause`, body), onDone: reload,
        });
    const reclaim = (m: Row) => dialogs.confirm(tr('Take the seat back', 'استرداد المقعد'), tr(`${m.user.name} stays on the list without a seat.`, `يبقى ${m.user.name} في القائمة بلا مقعد.`), tr('Take back', 'استرداد'), () => post(`/api/team/seats/${m.seat.id}/reclaim`), reload);

    const state = (m: Row) => (m.disabled ? <Badge tone="bad">{tr('Disabled', 'معطّل')}</Badge> : m.seat?.status === 'paused' ? <Badge tone="warn">{tr('Paused', 'موقوف مؤقتًا')}</Badge> : m.seat?.status === 'reclaimed' ? <Badge>{tr('No seat', 'بلا مقعد')}</Badge> : <Badge tone="good">{tr('Active', 'نشط')}</Badge>);

    return (
        <div className="space-y-5">
            {admin && (
                <Panel split title={tr('Invite somebody', 'دعوة شخص')} sub={tr('They get a link that works for seven days.', 'يصله رابط صالح لسبعة أيام.')}>
                    {full && <p role="status" className="mb-4 rounded-lg bg-warning-bg px-3 py-2 text-body-sm text-warning">{tr('Every seat of your plan is taken.', 'كل مقاعد باقتك مشغولة.')}</p>}
                    <Form
                        key={data.invitations.map((i: Row) => i.id).join()}
                        fields={[
                            { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', required: true, half: true },
                            { name: 'role', label: ['Role', 'الدور'], type: 'select', options: GIVEN, half: true },
                        ]}
                        submit={tr('Send invitation', 'إرسال الدعوة')}
                        save={(body) => post('/api/team/invite', body)}
                        onDone={(r: Row) => { setLink(r.link ? { email: r.invitation.email, path: new URL(r.link).pathname } : null); reload(); }}
                    />
                    <dl className="mt-5 space-y-1.5 text-xs text-carbon-500">
                        {GIVEN.map(([key, words]) => <div key={key} className="flex gap-2"><dt className="w-16 shrink-0 font-medium text-carbon-700">{say(words)}</dt><dd className="min-w-0">{say(MEANING[key])}</dd></div>)}
                    </dl>
                    {link && (
                        <div role="status" className="mt-5 space-y-2 border-t border-carbon-100 pt-5">
                            <p className="text-body-sm text-carbon-700">{tr('Email is not set up yet, so send this link yourself to', 'إرسال البريد غير مُعد بعد، فأرسل هذا الرابط بنفسك إلى')} <bdi className="font-medium">{link.email}</bdi></p>
                            <ShareLink path={link.path} />
                        </div>
                    )}
                </Panel>
            )}

            {data.invitations.length > 0 && (
                <Panel split title={tr('Waiting to join', 'بانتظار الانضمام')} bodyClassName="px-5 py-2">
                    <ul className="divide-y divide-carbon-100">
                        {data.invitations.map((i: Row) => (
                            <li key={i.id} className="space-y-3 py-3">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div className="min-w-0 text-body-sm"><bdi className="block font-medium [overflow-wrap:anywhere]">{i.email}</bdi><span className="text-xs text-carbon-500">{label(ROLES, i.role)} · {tr('until', 'حتى')} {day(i.expires_at)}</span></div>
                                    {admin && <Button size="sm" variant="secondary" loading={busy === i.id} aria-label={`${tr('Take back', 'سحب')} ${i.email}`} onClick={() => void askFirst({ title: tr('Take the invitation back?', 'سحب الدعوة؟'), text: tr(`The link sent to ${i.email} stops working.`, `سيتوقف الرابط المرسل إلى ${i.email} عن العمل.`), action: tr('Take back', 'سحب') }).then((yes) => (yes ? act(i.id, () => axios.delete(`/api/team/invitations/${i.id}`), tr('Invitation taken back.', 'سُحبت الدعوة.')) : undefined))}>{tr('Take back', 'سحب')}</Button>}
                                </div>
                                {i.link && <ShareLink path={new URL(i.link).pathname} />}
                            </li>
                        ))}
                    </ul>
                </Panel>
            )}

            <Panel
                split title={tr('Members', 'الأعضاء')} bodyClassName="px-5 py-2"
                sub={`${seats.limit === null ? tr(`${seats.used} seats in use`, `${seats.used} مقعد مستخدم`) : tr(`${seats.used} of ${seats.limit} seats in use`, `${seats.used} من ${seats.limit} مقعد مستخدم`)}${seats.paused ? tr(`, ${seats.paused} paused`, `، ${seats.paused} موقوف`) : ''}`}
            >
                <ul className="divide-y divide-carbon-100">
                    {data.members.map((m: Row) => {
                        const fixed = !admin || m.role === 'SUPERADMIN' || m.user.id === me;
                        const working = m.seat?.status === 'active';
                        return (
                            <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                                <div className="min-w-0 basis-48 text-body-sm">
                                    <bdi className="block font-medium [overflow-wrap:anywhere]">{m.user.name}</bdi>
                                    <bdi className="block text-xs text-carbon-500 [overflow-wrap:anywhere]">{m.user.email}</bdi>
                                    {m.seat?.paused_reason && <span dir="auto" className="block text-xs text-carbon-500">{m.seat.paused_reason}</span>}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    {state(m)}
                                    {fixed ? <Badge>{label(ROLES, m.role)}</Badge> : (
                                        <Select aria-label={`${tr('Role of', 'دور')} ${m.user.name}`} value={m.role} disabled={busy === `role-${m.id}`} onChange={(e) => { const role = e.target.value; void askFirst({ title: tr('Change the role?', 'تغيير الدور؟'), text: tr(`${m.user.name} becomes ${label(ROLES, role)}. ${say(MEANING[role])}`, `يصبح دور ${m.user.name}: ${label(ROLES, role)}. ${say(MEANING[role])}`), action: tr('Change the role', 'تغيير الدور'), calm: true }).then((yes) => (yes ? act(`role-${m.id}`, () => patch(`/api/team/members/${m.user.id}/role`, { role }), tr('Role changed.', 'تغيّر الدور.')) : undefined)); }} className={`${inputClass} h-8 w-auto px-2 text-xs`}>
                                            {GIVEN.map(([v, words]) => <option key={v} value={v}>{say(words)}</option>)}
                                        </Select>
                                    )}
                                    {!fixed && m.seat && (working
                                        ? <>
                                            <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Pause', 'إيقاف مؤقت')} ${m.user.name}`} title={tr('Pause the seat', 'إيقاف المقعد مؤقتًا')} onClick={() => pause(m)}><Pause size={15} /></Button>
                                            <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Take the seat of', 'استرداد مقعد')} ${m.user.name}`} title={tr('Take the seat back', 'استرداد المقعد')} onClick={() => reclaim(m)}><UserMinus size={15} /></Button>
                                        </>
                                        : <Button size="sm" variant="secondary" loading={busy === `seat-${m.id}`} aria-label={`${tr('Resume', 'تشغيل')} ${m.user.name}`} onClick={() => act(`seat-${m.id}`, () => post(`/api/team/seats/${m.seat.id}/resume`), tr('The seat works again.', 'عاد المقعد للعمل.'))}><Play size={14} />{tr('Resume', 'تشغيل')}</Button>)}
                                    {!fixed && <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Remove', 'إزالة')} ${m.user.name}`} onClick={() => remove(m)}><Trash2 size={15} /></Button>}
                                </div>
                            </li>
                        );
                    })}
                </ul>
                {!data.members.length && <Empty text={tr('Nobody is on the team yet.', 'لا يوجد أعضاء في الفريق بعد.')} />}
            </Panel>
        </div>
    );
}
