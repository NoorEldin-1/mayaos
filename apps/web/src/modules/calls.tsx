'use client';

import { askFirst } from '@components/UI/Ask';
import axios from 'axios';
import { RefreshCw, Sparkles } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Card } from '@components/Scene';
import { useItems } from '@/scenes/rows';
import { CallWave } from '@/scenes/calls';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { callCenter, PhoneSetup } from './calls/phone';
import { Appointments, CallInsights, CallTimes, OUTCOMES } from './booking';
import { Back, Badge, Empty, Form, Loading, Option, Records, Row, Section, ShareLink, Tone, useApi, useIsAdmin, useIsManager, useRun, useWords } from './kit';
import { useSettings } from './shared';

const TONE: Record<string, Tone> = { answered: 'neutral', lead: 'good', transfer: 'warn', callback: 'warn', missed: 'neutral', resolved: 'good', transferred: 'warn', voicemail: 'neutral' };
const MOODS: readonly Option[] = [['positive', ['Happy', 'راضٍ']], ['neutral', ['Calm', 'محايد']], ['negative', ['Unhappy', 'منزعج']], ['mixed', ['Mixed', 'متباين']]];
const MOOD: Record<string, Tone> = { positive: 'good', negative: 'bad', mixed: 'warn', neutral: 'neutral' };
const LEVELS: readonly Option[] = [['important', ['Important', 'مهمة']], ['urgent', ['Urgent', 'عاجلة']]];
const ROUTES: readonly Option[] = [['sales', ['Sales', 'المبيعات']], ['finance', ['Finance', 'المالية']], ['hr', ['People', 'الموظفون']], ['marketing', ['Marketing', 'التسويق']], ['ticketing', ['Support', 'الدعم']], ['general', ['General', 'عام']]];
const WAYS: readonly Option[] = [['inbound', ['Incoming', 'واردة']], ['outbound', ['Outgoing', 'صادرة']]];
const ENDS: readonly Option[] = [['completed', ['Completed', 'مكتملة']], ['busy', ['Line was busy', 'الخط مشغول']], ['no-answer', ['No answer', 'لم يُرد عليها']], ['failed', ['Failed', 'فشلت']], ['canceled', ['Cancelled', 'أُلغيت']]];
const TONGUES: readonly Option[] = [['ar', ['Arabic', 'العربية']], ['en', ['English', 'الإنجليزية']]];

/** 75 becomes 1:15. */
const clockOf = (seconds: number | null) => (seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '—');

function Call({ call: first, onBack }: { call: Row; onBack: () => void }) {
    const { tr, moment, label } = useWords();
    const manager = useIsManager();
    const { busy, run, notice } = useRun();
    const { data, reload } = useApi<Row>(`/api/records/calls/${first.id}`);
    const call = data ?? first;
    const analyze = () =>
        void run('analyze', () => callCenter('analyze_call', { call_id: call.id })).then((r) => {
            if (!r) return;
            if (r.reason === 'no_transcript') notice(tr('There are no words to read in this call.', 'لا يوجد كلام في هذه المكالمة لقراءته.'), false);
            else if (r.reason === 'transcription_failed') notice(tr('The recording could not be turned into text. Try again later.', 'تعذر تحويل التسجيل إلى نص. حاول لاحقًا.'), false);
            else if (r.ai_failure) notice(tr('The AI did not answer. Try again in a minute.', 'لم يرد الذكاء الاصطناعي. حاول مرة أخرى بعد دقيقة.'), false);
            else { notice(tr('The call was read.', 'تمت قراءة المكالمة.')); reload(); }
        });
    const line = (name: string, value: React.ReactNode) => <div className="flex justify-between gap-3"><dt className="shrink-0 text-carbon-500">{name}</dt><dd dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{value}</dd></div>;
    return (
        <>
            <Back onClick={onBack} />
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                <Panel className="lg:col-span-2" title={tr('What was said', 'نص المكالمة')}>
                    {call.recording_url && <audio controls preload="none" src={`/api/calls/${call.id}/recording`} className="mb-4 w-full" aria-label={tr('Recording', 'التسجيل')} />}
                    {!call.transcript.length && <p dir="auto" className="whitespace-pre-wrap text-body-sm text-carbon-700">{call.raw_transcript || tr('No words were written down.', 'لم يُكتب أي كلام.')}</p>}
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
                    {(call.sentiment || ['important', 'urgent'].includes(call.criticality) || call.category) && (
                        <div className="flex flex-wrap gap-1.5">
                            {call.sentiment && <Badge tone={MOOD[call.sentiment]}>{label(MOODS, call.sentiment)}</Badge>}
                            {['important', 'urgent'].includes(call.criticality) && <Badge tone={call.criticality === 'urgent' ? 'bad' : 'warn'}>{label(LEVELS, call.criticality)}</Badge>}
                            {call.category && <Badge><span dir="auto">{call.category}</span></Badge>}
                        </div>
                    )}
                    <p dir="auto" className="text-carbon-700">{call.summary || tr('No summary.', 'لا يوجد ملخص.')}</p>
                    {call.status !== 'active' && (manager || !call.summary) && <Button size="sm" variant="secondary" loading={busy === 'analyze'} onClick={analyze}>{call.summary ? <RefreshCw size={14} /> : <Sparkles size={14} />}{call.summary ? tr('Read it again', 'إعادة القراءة') : tr('Read this call', 'قراءة المكالمة')}</Button>}
                    {call.action_items?.length > 0 && <div><b>{tr('What to do', 'المطلوب')}</b><ul className="mt-1.5 list-disc space-y-1.5 ps-5">{call.action_items.map((a: Row, i: number) => <li key={i} dir="auto">{a.title}{a.description && <span className="block text-xs text-carbon-500">{a.description}</span>}</li>)}</ul></div>}
                    {call.tags?.length > 0 && <p dir="auto" className="text-xs text-carbon-500">{call.tags.join(' · ')}</p>}
                    {call.missing && <p className="rounded-lg bg-warning-bg p-3"><b>{tr('It could not answer:', 'لم يعرف إجابة:')}</b> <span dir="auto">{call.missing}</span></p>}
                    <dl className="space-y-2 border-t border-carbon-100 pt-4">
                        <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Name', 'الاسم')}</dt><dd dir="auto">{call.caller_name ?? '—'}</dd></div>
                        <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Phone', 'الهاتف')}</dt><dd>{call.phone ? <a dir="ltr" href={`tel:${call.phone}`} className="underline underline-offset-2">{call.phone}</a> : '—'}</dd></div>
                        <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('When', 'الوقت')}</dt><dd>{moment(call.started_at)}</dd></div>
                        {line(tr('Direction', 'الاتجاه'), label(WAYS, call.direction))}
                        {line(tr('Length', 'المدة'), <span className="tabular-nums">{clockOf(call.duration_seconds)}</span>)}
                        {call.outcome && line(tr('Result', 'النتيجة'), label(OUTCOMES, call.outcome))}
                        {call.call_status && call.call_status !== 'completed' && ENDS.some(([k]) => k === call.call_status) && line(tr('How it ended', 'كيف انتهت'), label(ENDS, call.call_status))}
                        {TONGUES.some(([k]) => k === call.language) && line(tr('Language', 'اللغة'), label(TONGUES, call.language))}
                        {call.agent && line(tr('Answered by', 'رد عليها'), call.agent)}
                        {call.to_number && line(tr('Called number', 'الرقم المطلوب'), <bdi dir="ltr">{call.to_number}</bdi>)}
                        {call.intent && line(tr('Came for', 'سبب الاتصال'), call.intent)}
                        {call.module_routing && line(tr('Belongs to', 'تخص'), label(ROUTES, call.module_routing))}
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
        <div className="space-y-5">
            <Panel split title={tr('Call page', 'صفحة الاتصال')} sub={tr('Customers open the link and talk from the browser. Put it on your website, in your bio or behind a QR code.', 'يفتح العملاء الرابط ويتحدثون من المتصفح. ضعه في موقعك أو نبذتك أو خلف رمز QR.')}>
                <div className="space-y-4">
                    {settings.call_enabled && <ShareLink path={`/call/${settings.slug}`} />}
                    {admin ? <Button variant={settings.call_enabled ? 'secondary' : 'primary'} loading={busy === 'set'} onClick={() => void (settings.call_enabled ? askFirst({ title: tr('Stop taking calls?', 'إيقاف استقبال المكالمات؟'), text: tr('Customers who open the call page cannot talk until you start it again. Past calls stay.', 'لن يستطيع من يفتح صفحة الاتصال التحدث حتى تشغلها من جديد، وتبقى المكالمات السابقة.'), action: tr('Stop taking calls', 'إيقاف استقبال المكالمات') }) : Promise.resolve(true)).then((yes) => (yes ? run('set', () => save({ call_enabled: !settings.call_enabled })).then(reload) : undefined))}>{settings.call_enabled ? tr('Stop taking calls', 'إيقاف استقبال المكالمات') : tr('Start taking calls', 'بدء استقبال المكالمات')}</Button> : !settings.call_enabled && <Empty text={tr('An admin can turn calls on.', 'يمكن للمدير تشغيل المكالمات.')} />}
                    <p className="text-pretty text-xs text-carbon-500">{tr('It answers from your catalog, your published articles and the business description. Ordinary phone numbers are set up below.', 'يجيب من الكتالوج ومقالاتك المنشورة ووصف نشاطك. أما أرقام الهاتف العادية فإعدادها بالأسفل.')}</p>
                </div>
            </Panel>
            {admin && (
                <Panel split title={tr('How it answers', 'طريقة الرد')}>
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
            <PhoneSetup />
        </div>
    );
}

function Numbers() {
    const { tr, num } = useWords();
    const { data } = useApi<Row>('/api/calls/dashboard');
    if (!data?.total_calls) return null;
    return (
        <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <KpiCard accent="neutral" label={tr('All calls', 'كل المكالمات')} value={num(data.total_calls)} hint={data.today ? tr(`${num(data.today)} today`, `${num(data.today)} اليوم`) : undefined} />
            <KpiCard accent="neutral" label={tr('Answered well', 'تم التعامل معها')} value={num(data.resolved)} />
            <KpiCard accent="neutral" label={tr('Average length', 'متوسط المدة')} value={clockOf(data.avg_duration_seconds)} />
            <KpiCard accent="neutral" label={tr('On the line now', 'جارية الآن')} value={num(data.active)} />
        </div>
    );
}

export default function Calls() {
    const { tr, label, moment } = useWords();
    const of = useItems();
    const [open, setOpen] = useState<Row | null>(null);
    return (
        <Section module="call-center" tabs={[{ key: 'calls', label: ['Calls', 'المكالمات'] }, { key: 'appointments', label: ['Appointments', 'المواعيد'] }, { key: 'insights', label: ['Insights', 'التحليل'] }, { key: 'setup', label: ['Setup', 'الإعداد'] }]}>
            {(tab) => (tab === 'setup' ? <Setup /> : tab === 'appointments' ? <Appointments /> : tab === 'insights' ? <CallInsights /> : open ? <Call call={open} onBack={() => setOpen(null)} /> : (
                <><Numbers /><Records
                    resource="calls" fields={[]} onOpen={setOpen}
                    scene={{
                        id: 'calls', label: ['calls by the hour', 'المكالمات حسب الساعة'], eyebrow: ['Call', 'المكالمة'], item: of.calls, draw: (all) => <CallWave {...all} />,
                        more: (r) => Array.isArray(r.transcript) && r.transcript.length > 0 && (
                            <Card title={r.status === 'active' ? tr('Being said now', 'يُقال الآن') : tr('The last words', 'آخر ما قيل')}>
                                <ul className="space-y-1.5 text-body-sm">{r.transcript.slice(-3).map((t: Row, i: number) => <li key={i} dir="auto" className="line-clamp-3 text-carbon-700"><b className="text-xs text-carbon-500">{t.from === 'caller' ? tr('Caller', 'المتصل') : tr('Assistant', 'المساعد')}</b> {t.text}</li>)}</ul>
                            </Card>
                        ),
                    }}
                    empty={['No calls yet. Turn the call page on in Setup and try it yourself.', 'لا توجد مكالمات بعد. شغّل صفحة الاتصال من الإعداد وجربها بنفسك.']}
                    filters={[{ name: 'outcome', label: ['Result', 'النتيجة'], options: OUTCOMES }, { name: 'status', label: ['State', 'الحالة'], options: [['ended', ['Completed', 'مكتملة']], ['active', ['In progress', 'جارية']]] }]}
                    columns={[
                        { key: 'caller_name', label: ['Caller', 'المتصل'], render: (r) => r.caller_name || (r.phone && <bdi dir="ltr">{r.phone}</bdi>) || tr('Unknown', 'غير معروف') },
                        { key: 'summary', label: ['Summary', 'الملخص'], render: (r) => <span dir="auto" className="line-clamp-2">{r.summary ?? '—'}</span> },
                        { key: 'outcome', label: ['Result', 'النتيجة'], render: (r) => (r.status === 'active' ? <Badge tone="info">{tr('On the line', 'جارية')}</Badge> : <Badge tone={TONE[r.outcome] ?? 'neutral'}>{r.outcome ? label(OUTCOMES, r.outcome) : r.call_status && r.call_status !== 'completed' ? label(ENDS, r.call_status) : '—'}</Badge>) },
                        { key: 'sentiment', label: ['Mood', 'الشعور'], render: (r) => (r.sentiment ? <Badge tone={MOOD[r.sentiment]}>{label(MOODS, r.sentiment)}</Badge> : '—') },
                        { key: 'duration_seconds', label: ['Length', 'المدة'], render: (r) => <span className="tabular-nums">{clockOf(r.duration_seconds)}</span> },
                        { key: 'created_at', label: ['When', 'الوقت'], render: (r) => <>{moment(r.started_at)}{r.direction === 'outbound' && <span className="block text-xs text-carbon-500">{label(WAYS, r.direction)}</span>}</> },
                    ]}
                /></>
            ))}
        </Section>
    );
}
