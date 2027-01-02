'use client';

/** Appointments, opening hours and what the calls say; and booking or a call back on the public call page. */
import { Check, DateInput, Select } from '@components/Controls';
import axios from 'axios';
import { CalendarPlus, CheckCheck, PhoneIncoming } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Bars, Columns, Empty, Form, inputClass, Loading, Option, patch, post, Records, Row, Tone, useApi, useDialogs, useRun, useWords, Words } from './kit';

const STATE: readonly Option[] = [['booked', ['Booked', 'محجوز']], ['done', ['Done', 'تم']], ['missed', ['Did not come', 'لم يحضر']], ['cancelled', ['Cancelled', 'ملغى']]];
const TONE: Record<string, Tone> = { booked: 'info', done: 'good', missed: 'warn', cancelled: 'neutral' };
export const OUTCOMES: readonly Option[] = [['answered', ['Answered', 'تم الرد']], ['lead', ['New lead', 'عميل محتمل']], ['transfer', ['Asked for a person', 'طلب موظفًا']], ['callback', ['Call back', 'معاودة اتصال']], ['missed', ['Hung up', 'أغلق دون كلام']], ['resolved', ['Resolved', 'تم الحل']], ['transferred', ['Passed to a person', 'حُولت إلى موظف']], ['voicemail', ['Voicemail', 'رسالة صوتية']]];

export function Appointments() {
    const { tr, moment, label } = useWords();
    const { busy, run } = useRun();
    return (
        <Records
            resource="appointments" add={['Add an appointment', 'إضافة موعد']}
            empty={['No appointments yet. Turn booking on in Setup: callers choose a free time, and two people never get the same one.', 'لا توجد مواعيد بعد. فعّل الحجز من الإعداد، فيختار المتصل وقتًا متاحًا ولا يُحجز الوقت نفسه لشخصين.']}
            fields={[
                { name: 'name', label: ['Name', 'الاسم'], required: true, half: true }, { name: 'phone', label: ['Phone', 'الهاتف'], type: 'tel', half: true },
                { name: 'starts_at', label: ['From', 'من'], type: 'moment', required: true, half: true }, { name: 'ends_at', label: ['To', 'إلى'], type: 'moment', required: true, half: true },
                { name: 'topic', label: ['About', 'الموضوع'] }, { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: STATE }, { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 3 },
            ]}
            filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATE }]}
            columns={[
                { key: 'name', label: ['Name', 'الاسم'] }, { key: 'starts_at', label: ['When', 'الوقت'], render: (r) => moment(r.starts_at) },
                { key: 'phone', label: ['Phone', 'الهاتف'], render: (r) => (r.phone ? <a dir="ltr" href={`tel:${r.phone}`} className="underline underline-offset-2">{r.phone}</a> : '—') },
                { key: 'topic', label: ['About', 'الموضوع'], render: (r) => <span dir="auto" className="line-clamp-2">{r.topic ?? '—'}</span> },
                { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={TONE[r.status]}>{label(STATE, r.status)}</Badge> },
            ]}
            actions={(r, reload) => r.status === 'booked' && new Date(r.starts_at) < new Date() && <Button size="sm" variant="secondary" loading={busy === r.id} onClick={() => void run(r.id, () => patch(`/api/records/appointments/${r.id}`, { status: 'done' })).then(reload)}><CheckCheck size={14} />{tr('Came', 'حضر')}</Button>}
        />
    );
}

export function CallInsights() {
    const { tr, num, label, day } = useWords();
    const { data, error, reload } = useApi<Row>('/api/calls/insights');
    const dialogs = useDialogs();
    const { notice } = useRun();
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.total) return <Empty text={tr('Numbers appear after the first calls.', 'تظهر الأرقام بعد أول المكالمات.')} />;
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <KpiCard accent="neutral" label={tr('Calls, last 30 days', 'مكالمات آخر 30 يومًا')} value={num(data.total)} />
                <KpiCard accent="neutral" label={tr('Quality', 'الجودة')} value={data.score ?? '—'} hint={data.score === null ? undefined : tr('out of 100', 'من 100')} />
                <KpiCard accent="neutral" label={tr('Average length', 'متوسط المدة')} value={data.seconds === null ? '—' : tr(`${Math.max(1, Math.round(data.seconds / 60))} min`, `${Math.max(1, Math.round(data.seconds / 60))} د`)} />
                <KpiCard accent="neutral" label={tr('Appointments ahead', 'مواعيد قادمة')} value={num(data.booked)} />
            </div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('When people call', 'متى يتصل الناس')}><Columns title={tr('When people call', 'متى يتصل الناس')} series={[tr('Calls', 'المكالمات')]} rows={data.hours.map((n: number, h: number) => ({ name: `${String(h).padStart(2, '0')}:00`, values: [n] }))} format={(n) => num(n)} /></Panel>
                <Panel title={tr('How calls end', 'كيف تنتهي المكالمات')}><Bars rows={data.outcomes.map((o: Row) => ({ name: label(OUTCOMES, o.name), value: o.value, text: num(o.value) }))} empty="—" /></Panel>
            </div>
            <Panel title={tr('Questions it could not answer', 'أسئلة لم يعرف إجابتها')} sub={tr('Write the answer once, and it knows it in the next call.', 'اكتب الإجابة مرة واحدة، وسيعرفها في المكالمة القادمة.')}>
                {!data.missing.length ? <p className="text-body-sm text-carbon-500">{tr('None so far.', 'لا يوجد حتى الآن.')}</p> : (
                    <ul className="divide-y divide-carbon-100 text-body-sm">{data.missing.map((m: Row) => (
                        <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span className="min-w-0"><span dir="auto" className="[overflow-wrap:anywhere]">{m.question}</span><span className="block text-xs text-carbon-500">{day(m.created_at)}</span></span><Button size="sm" variant="secondary" aria-label={`${tr('Answer', 'أجب عن')} ${m.question}`} onClick={() => dialogs.form(tr('Write the answer', 'كتابة الإجابة'), { initial: { title: m.question, published: true }, fields: [{ name: 'title', label: ['Question or title', 'السؤال أو العنوان'], required: true }, { name: 'body', label: ['Answer', 'الإجابة'], type: 'textarea', rows: 6, required: true }, { name: 'published', label: ['Published', 'منشور'], type: 'switch' }], save: (body) => post('/api/records/articles', body), onDone: () => notice(tr('Saved in the articles.', 'حُفظ في المقالات.')) })}>{tr('Answer it', 'اكتب إجابته')}</Button></li>
                    ))}</ul>
                )}
            </Panel>
        </div>
    );
}

export const DAYS: Words[] = [['Sunday', 'الأحد'], ['Monday', 'الاثنين'], ['Tuesday', 'الثلاثاء'], ['Wednesday', 'الأربعاء'], ['Thursday', 'الخميس'], ['Friday', 'الجمعة'], ['Saturday', 'السبت']];

/** When the call page answers, and how long an appointment is. */
export function CallTimes({ settings, reload }: { settings: Row; reload: () => void }) {
    const { tr, say } = useWords();
    const { busy, run } = useRun();
    const [hours, setHours] = useState<Row | null>(settings.call_hours);
    const [minutes, setMinutes] = useState(String(settings.booking_minutes ?? ''));
    const set = (d: number, value: [string, string] | null) => setHours({ ...hours, [d]: value });
    const save = () => void run('hours', () => axios.put('/api/business-settings', { call_hours: hours, booking_minutes: minutes ? Number(minutes) : null }), tr('Saved.', 'تم الحفظ.')).then(reload);
    const time = (name: string, value: string, onChange: (v: string) => void) => <DateInput type="time" required aria-label={name} value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-9 w-auto min-w-0 flex-1 px-2')} />;
    return (
        <Panel split title={tr('Opening hours and booking', 'مواعيد العمل والحجز')} sub={tr(`Local time: ${settings.timezone}`, `التوقيت المحلي: ${settings.timezone}`)}>
            <form className="space-y-4 text-body-sm" onSubmit={(e) => { e.preventDefault(); save(); }}>
                <label className="flex items-center gap-2.5 font-medium"><Check type="checkbox" checked={!hours} onChange={(e) => setHours(e.target.checked ? null : Object.fromEntries([0, 1, 2, 3, 4].map((d) => [d, ['09:00', '17:00']])))} />{tr('Answers day and night', 'يرد ليلًا ونهارًا')}</label>
                {hours && (
                    <ul className="space-y-2">
                        {DAYS.map((name, d) => (
                            <li key={d} className="flex min-h-9 flex-wrap items-center gap-2">
                                <label className="flex w-28 shrink-0 items-center gap-2"><Check type="checkbox" checked={Boolean(hours[d])} onChange={(e) => set(d, e.target.checked ? ['09:00', '17:00'] : null)} />{say(name)}</label>
                                {hours[d] ? <span className="flex min-w-0 flex-1 basis-48 items-center gap-1.5">{time(`${say(name)}: ${tr('opens', 'يفتح')}`, hours[d][0], (v) => set(d, [v, hours[d][1]]))}<span aria-hidden>–</span>{time(`${say(name)}: ${tr('closes', 'يغلق')}`, hours[d][1], (v) => set(d, [hours[d][0], v]))}</span> : <span className="text-carbon-500">{tr('Closed', 'مغلق')}</span>}
                            </li>
                        ))}
                    </ul>
                )}
                <label className="block space-y-1.5 font-medium">{tr('Booking', 'الحجز')}
                    <Select value={minutes} onChange={(e) => setMinutes(e.target.value)} className={cn(inputClass, 'h-10 font-normal')}>
                        <option value="">{tr('No booking', 'بدون حجز')}</option>
                        {[15, 20, 30, 45, 60, 90, 120].map((n) => <option key={n} value={n}>{tr(`Appointments of ${n} minutes`, `مواعيد مدتها ${n} دقيقة`)}</option>)}
                    </Select>
                </label>
                <p className="text-xs text-carbon-500">{tr('When closed, visitors leave their number and it becomes a task for the team.', 'خارج المواعيد يترك الزائر رقمه، فيتحول إلى مهمة للفريق.')}</p>
                <div className="flex justify-end"><Button type="submit" loading={busy === 'hours'}>{tr('Save the hours', 'حفظ المواعيد')}</Button></div>
            </form>
        </Panel>
    );
}

/** On the public call page: a time to come, or a number to call back. Neither needs the AI. */
export function VisitorChoices({ slug, data }: { slug: string; data: Row }) {
    const { tr, lang } = useWords();
    const [open, setOpen] = useState<'book' | 'callback' | null>(data.open ? null : 'callback');
    const [done, setDone] = useState('');
    const url = `/api/public/call/${encodeURIComponent(slug)}`;
    // Shown in the clock of the business, which is where the visitor goes or calls.
    const show = (at: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { ...options, timeZone: data.timezone }).format(new Date(at));
    const slots: Row[] = data.slots;
    if (done) return <p role="status" className="mt-8 rounded-2xl border border-success-border bg-success-bg p-5 text-center text-body-sm">{done}</p>;
    const who = [{ name: 'name', label: ['Name', 'الاسم'] as Words, required: true, half: true }, { name: 'phone', label: ['Phone', 'الهاتف'] as Words, type: 'tel' as const, required: true, half: true }, { name: 'topic', label: ['What is it about?', 'ما الموضوع؟'] as Words }];
    return (
        <section className="mx-auto mt-10 max-w-md border-t border-carbon-100 pt-8">
            <div className="flex flex-wrap justify-center gap-2">
                {slots.length > 0 && <Button variant="secondary" aria-expanded={open === 'book'} onClick={() => setOpen(open === 'book' ? null : 'book')}><CalendarPlus size={16} />{tr('Book an appointment', 'احجز موعدًا')}</Button>}
                <Button variant="secondary" aria-expanded={open === 'callback'} onClick={() => setOpen(open === 'callback' ? null : 'callback')}><PhoneIncoming size={16} />{tr('Call me back', 'اتصلوا بي')}</Button>
            </div>
            {open && (
                <div className="mt-6">
                    {open === 'book' ? (
                        <Form
                            key="book" submit={tr('Book', 'احجز')} save={(body) => post<Row>(`${url}/book`, body)} onDone={(r: Row) => setDone(tr(`Booked for ${show(r.starts_at, { dateStyle: 'full', timeStyle: 'short' })}.`, `تم الحجز ${show(r.starts_at, { dateStyle: 'full', timeStyle: 'short' })}.`))}
                            fields={[{ name: 'at', label: ['Time', 'الوقت'], type: 'custom', render: (value, set) => <Times slots={slots} value={value} onChange={set} show={show} /> }, ...who]}
                        />
                    ) : <Form key="callback" submit={tr('Send my number', 'أرسل رقمي')} save={(body) => post(`${url}/callback`, body)} onDone={() => setDone(tr('We have your number and will call you.', 'وصلنا رقمك وسنتصل بك.'))} fields={who} />}
                </div>
            )}
        </section>
    );
}

function Times({ slots, value, onChange, show }: { slots: Row[]; value: string; onChange: (at: string) => void; show: (at: string, o: Intl.DateTimeFormatOptions) => string }) {
    const { tr } = useWords();
    const days = [...new Set(slots.map((s) => s.label.slice(0, 10)))];
    const [day, setDay] = useState(days[0]);
    return (
        <div className="space-y-3">
            <Select aria-label={tr('Day', 'اليوم')} value={day} onChange={(e) => { setDay(e.target.value); onChange(''); }} className={cn(inputClass, 'h-11')}>{days.map((d) => <option key={d} value={d}>{show(slots.find((s) => s.label.startsWith(d))!.at, { weekday: 'long', day: 'numeric', month: 'long' })}</option>)}</Select>
            <div role="group" aria-label={tr('Free times', 'الأوقات المتاحة')} className="grid max-h-52 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
                {slots.filter((s) => s.label.startsWith(day)).map((s) => <button key={s.at} type="button" aria-pressed={value === s.at} onClick={() => onChange(s.at)} className={cn('h-10 rounded-lg border text-sm font-medium tabular-nums', value === s.at ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 hover:bg-carbon-50')}>{show(s.at, { timeStyle: 'short' })}</button>)}
            </div>
        </div>
    );
}
