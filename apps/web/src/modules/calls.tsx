'use client';

import axios from 'axios';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Appointments, CallInsights, CallTimes, OUTCOMES } from './booking';
import { Back, Badge, Empty, Form, Loading, Records, Row, Section, ShareLink, Tone, useIsAdmin, useRun, useWords } from './kit';
import { useSettings } from './shared';

const TONE: Record<string, Tone> = { answered: 'neutral', lead: 'good', transfer: 'warn', callback: 'warn', missed: 'neutral' };

function Call({ call, onBack }: { call: Row; onBack: () => void }) {
    const { tr, moment } = useWords();
    return (
        <>
            <Back onClick={onBack} />
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                <Panel className="lg:col-span-2" title={tr('What was said', 'نص المكالمة')}>
                    <ol className="space-y-3">
                        {call.transcript.map((t: Row, i: number) => (
                            <li key={i} className={cn('max-w-[85%] rounded-xl px-4 py-2.5 text-body-sm', t.from === 'caller' ? 'bg-carbon-100' : 'ms-auto border border-carbon-200')}>
                                <b className="text-xs text-carbon-500">{t.from === 'caller' ? tr('Caller', 'المتصل') : tr('Assistant', 'المساعد')}</b>
                                <p dir="auto">{t.text}</p>
                            </li>
                        ))}
                    </ol>
                </Panel>
                <Panel title={tr('Summary', 'الملخص')} bodyClassName="space-y-4 p-5 text-body-sm">
                    <p dir="auto" className="text-carbon-700">{call.summary || tr('No summary.', 'لا يوجد ملخص.')}</p>
                    {call.missing && <p className="rounded-lg bg-warning-bg p-3"><b>{tr('It could not answer:', 'لم يعرف إجابة:')}</b> <span dir="auto">{call.missing}</span></p>}
                    <dl className="space-y-2 border-t border-carbon-100 pt-4">
                        <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Name', 'الاسم')}</dt><dd dir="auto">{call.caller_name ?? '—'}</dd></div>
                        <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Phone', 'الهاتف')}</dt><dd>{call.phone ? <a dir="ltr" href={`tel:${call.phone}`} className="underline underline-offset-2">{call.phone}</a> : '—'}</dd></div>
                        <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('When', 'الوقت')}</dt><dd>{moment(call.created_at)}</dd></div>
                        {call.score !== null && <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Quality', 'الجودة')}</dt><dd className="tabular-nums">{call.score}/100</dd></div>}
                    </dl>
                    <div className="flex flex-wrap gap-3 font-medium">
                        {call.ticket_id && <Link href="/support#tickets" className="underline underline-offset-2">{tr('Open tickets', 'إلى التذاكر')}</Link>}
                        {call.contact_id && <Link href="/sales#contacts" className="underline underline-offset-2">{tr('Open contacts', 'إلى العملاء')}</Link>}
                    </div>
                </Panel>
            </div>
        </>
    );
}

function Setup() {
    const { tr } = useWords();
    const admin = useIsAdmin();
    const { settings, reload } = useSettings();
    const { busy, run, notice } = useRun();
    if (!settings) return <Loading />;
    const save = (body: Row) => axios.put('/api/business-settings', body);
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <Panel title={tr('Call page', 'صفحة الاتصال')} sub={tr('Customers open the link and talk from the browser. Put it on your website, in your bio or behind a QR code.', 'يفتح العملاء الرابط ويتحدثون من المتصفح. ضعه في موقعك أو نبذتك أو خلف رمز QR.')}>
                <div className="space-y-4">
                    {settings.call_enabled && <ShareLink path={`/call/${settings.slug}`} />}
                    {admin ? <Button variant={settings.call_enabled ? 'secondary' : 'primary'} loading={busy === 'set'} onClick={() => void run('set', () => save({ call_enabled: !settings.call_enabled })).then(reload)}>{settings.call_enabled ? tr('Stop taking calls', 'إيقاف استقبال المكالمات') : tr('Start taking calls', 'بدء استقبال المكالمات')}</Button> : !settings.call_enabled && <Empty text={tr('An admin can turn calls on.', 'يمكن للمدير تشغيل المكالمات.')} />}
                    <p className="text-pretty text-xs text-carbon-500">{tr('It answers from your catalog, your published articles and the business description. Calling an ordinary phone number needs a telephone provider, which is not connected yet.', 'يجيب من الكتالوج ومقالاتك المنشورة ووصف نشاطك. أما الاتصال برقم هاتف عادي فيحتاج إلى مزود اتصالات غير مربوط بعد.')}</p>
                </div>
            </Panel>
            {admin && (
                <Panel title={tr('How it answers', 'طريقة الرد')}>
                    <Form
                        keepEmpty initial={settings}
                        fields={[
                            { name: 'call_greeting', label: ['Greeting', 'التحية'], hint: ['Left empty, it welcomes callers with your business name.', 'إذا تُركت فارغة يرحب باسم نشاطك.'] },
                            { name: 'about', label: ['About the business', 'عن النشاط'], type: 'textarea', hint: ['Opening hours, address, delivery: what callers ask about.', 'المواعيد والعنوان والتوصيل: ما يسأل عنه المتصلون.'] },
                            { name: 'call_instructions', label: ['Instructions', 'تعليمات'], type: 'textarea', hint: ['For example: ask which city they are in.', 'مثل: اسأل عن مدينة المتصل.'] },
                            { name: 'call_transfer', label: ['Number for a person', 'رقم الموظف'], type: 'tel', hint: ['Shown to callers who ask for a person.', 'يظهر لمن يطلب التحدث مع موظف.'] },
                        ]}
                        save={save} onDone={() => { reload(); notice(tr('Saved.', 'تم الحفظ.')); }}
                    />
                </Panel>
            )}
            {admin && <CallTimes settings={settings} reload={reload} />}
        </div>
    );
}

export default function Calls() {
    const { tr, label, moment } = useWords();
    const [open, setOpen] = useState<Row | null>(null);
    return (
        <Section module="call-center" tabs={[{ key: 'calls', label: ['Calls', 'المكالمات'] }, { key: 'appointments', label: ['Appointments', 'المواعيد'] }, { key: 'insights', label: ['Insights', 'التحليل'] }, { key: 'setup', label: ['Setup', 'الإعداد'] }]}>
            {(tab) => (tab === 'setup' ? <Setup /> : tab === 'appointments' ? <Appointments /> : tab === 'insights' ? <CallInsights /> : open ? <Call call={open} onBack={() => setOpen(null)} /> : (
                <Records
                    resource="calls" fields={[]} onOpen={setOpen}
                    empty={['No calls yet. Turn the call page on in Setup and try it yourself.', 'لا توجد مكالمات بعد. شغّل صفحة الاتصال من الإعداد وجربها بنفسك.']}
                    filters={[{ name: 'outcome', label: ['Result', 'النتيجة'], options: OUTCOMES }]}
                    columns={[
                        { key: 'caller_name', label: ['Caller', 'المتصل'], render: (r) => r.caller_name || r.phone || tr('Unknown', 'غير معروف') },
                        { key: 'summary', label: ['Summary', 'الملخص'], render: (r) => <span dir="auto" className="line-clamp-2">{r.summary ?? '—'}</span> },
                        { key: 'outcome', label: ['Result', 'النتيجة'], render: (r) => (r.status === 'active' ? <Badge tone="info">{tr('On the line', 'جارية')}</Badge> : <Badge tone={TONE[r.outcome] ?? 'neutral'}>{r.outcome ? label(OUTCOMES, r.outcome) : '—'}</Badge>) },
                        { key: 'created_at', label: ['When', 'الوقت'], render: (r) => moment(r.created_at) },
                    ]}
                />
            ))}
        </Section>
    );
}
