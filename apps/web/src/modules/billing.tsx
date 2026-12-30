'use client';

import axios from 'axios';
import { CreditCard, Download, KeyRound, Mail } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { METERS, SECTIONS } from '@/lib/sections';
import { Badge, Form, Loading, post, Row, type Tone, useApi, useDialogs, useIsAdmin, useRun, useWords, type Words } from './kit';

export const LICENSE_STATUS: Record<string, readonly [Tone, Words]> = {
    active: ['good', ['Active', 'نشطة']], trialing: ['info', ['Trial', 'فترة تجربة']], grace: ['warn', ['In the days of grace', 'في فترة السماح']], suspended: ['bad', ['Suspended', 'موقوفة']], revoked: ['bad', ['Taken back', 'مسحوبة']], expired: ['bad', ['Ended', 'منتهية']],
};
const BLOCKED: Record<string, Words> = {
    subscription_required: ['An active subscription is needed to go on. Your data is kept. Choose a plan below.', 'يلزم اشتراك نشط للمتابعة. بياناتك محفوظة. اختر باقة بالأسفل.'],
    license_suspended: ['The license of this workspace is suspended. Contact support.', 'رخصة مساحة العمل موقوفة. تواصل مع الدعم.'], license_revoked: ['The license of this workspace was taken back. Contact support.', 'سُحبت رخصة مساحة العمل. تواصل مع الدعم.'],
    license_expired: ['Your plan has ended. Your data is kept. Renew it below to go on.', 'انتهت باقتك. بياناتك محفوظة. جددها بالأسفل للمتابعة.'],
};

/** Why everything else is closed. */
export function BlockedNotice({ reason }: { reason: string | null }) {
    const { say } = useWords();
    if (!reason) return null;
    return <p role="alert" className="rounded-xl border border-error-border bg-error-bg px-4 py-3 text-body-sm text-carbon-900">{say(BLOCKED[reason] ?? BLOCKED.subscription_required)}</p>;
}

/** What the workspace has a right to, and what can be done about the subscription. */
export function License({ data, reload }: { data: Row; reload: () => void }) {
    const { tr, say, num, day } = useWords();
    const isAdmin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const { license, running } = data;
    const [tone, words] = LICENSE_STATUS[license.status] ?? LICENSE_STATUS.active;
    const facts: [string, string][] = [
        [tr('Seats', 'المقاعد'), license.seats.included === null ? num(license.seats.used) : tr(`${num(license.seats.used)} of ${num(license.seats.included)}`, `${num(license.seats.used)} من ${num(license.seats.included)}`)],
        ...(license.seats.paused ? [[tr('Paused seats', 'مقاعد موقوفة مؤقتًا'), num(license.seats.paused)] as [string, string]] : []),
        [tr('Sections included', 'الأقسام المتاحة'), tr(`${num(license.features.included)} of ${num(license.features.total)}`, `${num(license.features.included)} من ${num(license.features.total)}`)],
        [tr('Valid until', 'صالحة حتى'), license.valid_until ? day(license.valid_until) : tr('No end date', 'بلا تاريخ انتهاء')],
    ];
    const cancel = () => dialogs.confirm(tr('Cancel the subscription', 'إلغاء الاشتراك'), tr('Everything keeps working until the end of what you paid for. You can take this back until then.', 'سيستمر كل شيء حتى نهاية المدة المدفوعة، ويمكنك التراجع حتى ذلك الحين.'), tr('Cancel subscription', 'إلغاء الاشتراك'), () => post('/api/billing/cancel'), () => { notice(tr('It ends with the paid period.', 'سينتهي مع المدة المدفوعة.')); reload(); });
    const activate = () => dialogs.form(tr('Activate a license key', 'تفعيل مفتاح رخصة'), { fields: [{ name: 'key', label: ['License key', 'مفتاح الرخصة'], required: true }], submit: tr('Activate', 'تفعيل'), save: (body) => post('/api/billing/license', body), onDone: () => { notice(tr('License activated.', 'تم تفعيل الرخصة.')); reload(); } });
    return (
        <Panel
            title={tr('Your license', 'رخصتك')} sub={license.days_left !== null && license.days_left >= 0 ? tr(`${num(license.days_left)} days left`, `متبقٍ ${num(license.days_left)} يوم`) : undefined}
            action={<Badge tone={tone}>{say(words)}</Badge>}
        >
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">{facts.map(([k, v]) => <div key={k}><dt className="text-xs text-carbon-500">{k}</dt><dd className="mt-1 font-semibold tabular-nums">{v}</dd></div>)}</dl>
            {license.status === 'grace' && <p role="note" className="mt-4 rounded-xl bg-warning-bg px-4 py-3 text-body-sm">{tr(`Your plan has lapsed. Everything keeps working until ${day(license.grace_until)}.`, `انتهت باقتك. كل شيء يعمل حتى ${day(license.grace_until)}.`)}</p>}
            {license.overflow_until && <p role="note" className="mt-4 rounded-xl bg-warning-bg px-4 py-3 text-body-sm">{tr(`Sections your plan no longer includes can be read until ${day(license.overflow_until)}.`, `الأقسام التي لم تعد في باقتك متاحة للقراءة حتى ${day(license.overflow_until)}.`)}</p>}
            {running?.past_due_since && <p role="note" className="mt-4 rounded-xl bg-warning-bg px-4 py-3 text-body-sm">{tr('The last payment did not go through. Update your payment method to keep the workspace active.', 'لم تكتمل آخر دفعة. حدّث وسيلة الدفع ليستمر عمل المساحة.')}</p>}
            {isAdmin && (running?.cancelable || running?.resumable || data.keys) && (
                <div className="mt-5 flex flex-wrap gap-2">
                    {running?.resumable && <Button size="sm" loading={busy === 'resume'} onClick={() => void run('resume', () => post('/api/billing/resume'), tr('Your subscription goes on.', 'سيستمر اشتراكك.')).then((r) => r && reload())}>{tr('Keep the subscription', 'الإبقاء على الاشتراك')}</Button>}
                    {running?.cancelable && <Button size="sm" variant="secondary" onClick={cancel}>{tr('Cancel subscription', 'إلغاء الاشتراك')}</Button>}
                    {data.keys && <Button size="sm" variant="secondary" onClick={activate}><KeyRound size={14} />{tr('Activate a license key', 'تفعيل مفتاح رخصة')}</Button>}
                </div>
            )}
        </Panel>
    );
}

const PAID_WORDS: Record<string, readonly [Tone, Words]> = { paid: ['good', ['Paid', 'مدفوعة']], open: ['warn', ['To pay', 'مستحقة']], void: ['neutral', ['Void', 'ملغاة']], uncollectible: ['bad', ['Not collected', 'لم تُحصّل']], draft: ['neutral', ['Draft', 'مسودة']] };

export function Invoices() {
    const { tr, say, day } = useWords();
    const dialogs = useDialogs();
    const { notice } = useRun();
    const { data, error, reload } = useApi<Row>('/api/billing/invoices');
    if (!data) return <Loading error={error} reload={reload} />;
    const send = (i: Row) => dialogs.form(tr('Email the invoice', 'إرسال الفاتورة بالبريد'), {
        fields: [{ name: 'email', label: ['Email', 'البريد'], type: 'email', hint: ['Empty sends it to the billing address.', 'إذا تركته فارغًا يُرسل إلى بريد الفواتير.'] }], submit: tr('Send', 'إرسال'), save: (body) => post(`/api/billing/invoices/${i.id}/email`, body), onDone: () => notice(tr('Invoice sent.', 'أُرسلت الفاتورة.')),
    });
    return (
        <Panel title={tr('Invoices', 'الفواتير')} sub={data.payment_method ? <span className="inline-flex items-center gap-1.5"><CreditCard size={13} aria-hidden /><bdi dir="ltr" className="capitalize">{data.payment_method.brand} •••• {data.payment_method.last_four}</bdi></span> : undefined}>
            {data.invoices.length ? <ul className="divide-y divide-carbon-100">{data.invoices.map((i: Row) => {
                const [tone, words] = PAID_WORDS[i.status] ?? PAID_WORDS.draft;
                return (
                    <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-body-sm">
                        <span className="min-w-0 flex-1 basis-40"><bdi className="font-medium">{i.number ?? '—'}</bdi><span className="block text-xs text-carbon-500">{day(i.date)}</span></span>
                        <bdi dir="ltr" className="tabular-nums">{i.amount}</bdi><Badge tone={tone}>{say(words)}</Badge>
                        <span className="flex gap-1">
                            {i.hosted && <a href={i.hosted} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-lg px-2 text-xs font-medium hover:bg-carbon-100">{tr('View', 'عرض')}</a>}
                            {i.pdf && <a href={i.pdf} target="_blank" rel="noreferrer" aria-label={tr(`Download ${i.number ?? ''}`, `تنزيل ${i.number ?? ''}`)} className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-carbon-100"><Download size={15} /></a>}
                            <button type="button" onClick={() => send(i)} aria-label={tr(`Email ${i.number ?? ''}`, `إرسال ${i.number ?? ''} بالبريد`)} className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-carbon-100"><Mail size={15} /></button>
                        </span>
                    </li>
                );
            })}</ul> : <p className="text-body-sm text-carbon-500">{tr('No invoice yet.', 'لا توجد فواتير بعد.')}</p>}
        </Panel>
    );
}

/** What the chosen plan would take away. Answers whether it may be bought at all. */
export function Impact({ plan, onKnown }: { plan: string; onKnown: (allowed: boolean) => void }) {
    const { tr, say, num, label } = useWords();
    const [impact, setImpact] = useState<Row | null>(null);
    useEffect(() => {
        let live = true;
        axios.get<Row>('/api/billing/impact', { params: { plan } }).then((r) => { if (live) { setImpact(r.data); onKnown(!r.data.blocked); } }, () => live && onKnown(true));
        return () => { live = false; };
    }, [plan]);
    if (!impact) return null;
    const { seats, modules_locked: locked, counts_tightened: tighter, blocked, overflow_days: days } = impact;
    const fewer = Object.entries(tighter as Record<string, { current: number | null; new: number }>);
    if (!blocked && !seats.over_by && !locked.length && !fewer.length) return null;
    return (
        <div role="note" className="mt-4 space-y-2 rounded-xl bg-warning-bg px-4 py-3 text-body-sm">
            <p className="font-semibold">{tr('Before you change', 'قبل أن تغيّر')}</p>
            {seats.over_by > 0 && <p>{tr(`You have ${num(seats.used)} people on a ${num(seats.new)}-seat plan. Remove or pause ${num(seats.over_by)} first.`, `لديك ${num(seats.used)} أشخاص على باقة من ${num(seats.new)} مقعد. احذف أو أوقف ${num(seats.over_by)} أولًا.`)}</p>}
            {locked.length > 0 && <p>{tr('These sections close:', 'هذه الأقسام ستُغلق:')} {locked.map((s: string) => label(SECTIONS, s)).join(say([', ', '، ']))}. {days > 0 && tr(`You can read them for ${num(days)} more days.`, `يمكنك قراءتها ${num(days)} يومًا أخرى.`)}</p>}
            {fewer.length > 0 && <ul className="list-disc ps-5">{fewer.map(([m, c]) => <li key={m}>{label(METERS, m)}: {tr(`${num(c.new)} a month${c.current === null ? '' : `, now ${num(c.current)}`}`, `${num(c.new)} شهريًا${c.current === null ? '' : `، والآن ${num(c.current)}`}`)}</li>)}</ul>}
        </div>
    );
}
