'use client';

/** The calendar of whoever runs the place: Google or Outlook here, free time, a planned week and what to change in it. */
import axios from 'axios';
import { CalendarPlus, CalendarSearch, Clock, Layers, RefreshCw, Settings2, Target, Users, Wand2 } from 'lucide-react';
import { ReactNode, useCallback, useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { dayAndTime } from './calendar';
import { Badge, Bars, Columns, Empty, Field, inputClass, Loading, Option, post, Row, Tone, useDialogs, useRun, useWords, Words } from './kit';
import { aiNote } from './leads';
import { localize, messageOf } from './messages';

export const time = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/time/run', { action, input });

export const EVENT_TYPE: readonly Option[] = [['meeting', ['Meeting', 'اجتماع']], ['deep_work', ['Focused work', 'عمل بتركيز']], ['admin', ['Admin work', 'أعمال إدارية']], ['break', ['Break', 'استراحة']], ['personal', ['Personal', 'شخصي']], ['other', ['Event', 'حدث']]];
const ISSUE: readonly Option[] = [
    ['hard_conflict', ['Two things at once', 'موعدان في الوقت نفسه']], ['over_packed_day', ['Too many meetings in a day', 'اجتماعات كثيرة في يوم واحد']], ['missing_break', ['Long work without a break', 'عمل طويل بلا استراحة']],
    ['back_to_back', ['Meetings without a pause', 'اجتماعات متلاصقة']], ['poor_focus_alignment', ['Focused work at a weak hour', 'عمل بتركيز في ساعة غير مناسبة']], ['isolated_meeting', ['One meeting breaks a free half day', 'اجتماع واحد يقطع نصف يوم فارغ']],
];
const SEVERITY: readonly Option[] = [['high', ['Important', 'مهم']], ['medium', ['Worth a look', 'يستحق النظر']], ['low', ['Minor', 'بسيط']]];
const TONE: Record<string, Tone> = { high: 'bad', medium: 'warn', low: 'neutral' };
const PROVIDER: readonly Option[] = [['google', ['Google', 'Google']], ['outlook', ['Outlook', 'Outlook']]];
const SHARES: readonly Option[] = [['deep_work_pct', ['Focused work', 'عمل بتركيز']], ['admin_pct', ['Admin work', 'أعمال إدارية']], ['meetings_pct', ['Meetings', 'اجتماعات']], ['break_pct', ['Breaks', 'استراحات']], ['personal_pct', ['Personal', 'شخصي']]];
const DAYS: readonly Option[] = [['sun', ['Sunday', 'الأحد']], ['mon', ['Monday', 'الاثنين']], ['tue', ['Tuesday', 'الثلاثاء']], ['wed', ['Wednesday', 'الأربعاء']], ['thu', ['Thursday', 'الخميس']], ['fri', ['Friday', 'الجمعة']], ['sat', ['Saturday', 'السبت']]];
const FAILED: Record<string, Words> = {
    user_cancelled: ['You closed the page of the calendar before you agreed. Nothing was connected.', 'أُغلقت صفحة التقويم قبل الموافقة، ولم يتم ربط شيء.'],
    INVALID_STATE: ['This connection took too long or was started elsewhere. Please connect again.', 'استغرق الربط وقتًا طويلًا أو بدأ من مكان آخر. أعد الربط من فضلك.'],
    TOKEN_EXCHANGE_FAILED: ['The calendar did not accept the connection. Please try again.', 'لم يقبل التقويم الربط. حاول مرة أخرى.'],
    permission_denied: ['Only admins can connect a calendar.', 'ربط التقويم متاح للمديرين فقط.'],
};

/** Hours and days on the clocks of the workspace, wherever the reader is. */
export function usePlace(timeZone: string) {
    const { lang } = useWords();
    const show = (options: Intl.DateTimeFormatOptions) => (at: string) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { timeZone, ...options }).format(new Date(at));
    const clock = show({ hour: '2-digit', minute: '2-digit' });
    return { clock, day: show({ weekday: 'short', day: 'numeric', month: 'short' }), span: (from: string, to: string) => `${clock(from)} – ${clock(to)}` };
}

/** What an event of the calendar asks for. The hours are those of the reader; a whole day has none. */
const REPEAT: readonly Option[] = [['', ['Never', 'بلا تكرار']], ['DAILY', ['Every day', 'كل يوم']], ['WEEKLY', ['Every week', 'كل أسبوع']], ['MONTHLY', ['Every month', 'كل شهر']], ['YEARLY', ['Every year', 'كل سنة']]];
const SCOPE: readonly Option[] = [['this_instance', ['Only this time', 'هذه المرة فقط']], ['this_and_future', ['This one and the next ones', 'هذه المرة وما بعدها']], ['entire_series', ['Every time', 'كل المرات']]];
const nextDay = (day: string, n = 1): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function useEventForm(timezone: string, onChanged: () => void) {
    const { tr } = useWords();
    const dialogs = useDialogs();
    const { notice } = useRun();
    const fields = (event?: Row): Field[] => [
        { name: 'title', label: ['Title', 'العنوان'], required: true },
        { name: 'event_type', label: ['Kind', 'النوع'], type: 'select', options: EVENT_TYPE, half: true }, { name: 'location', label: ['Place', 'المكان'], half: true },
        { name: 'all_day', label: ['The whole day', 'اليوم كله'], type: 'switch' },
        { name: 'start_at', label: ['From', 'من'], type: 'moment', required: true, half: true, when: (v) => !v.all_day }, { name: 'end_at', label: ['To', 'إلى'], type: 'moment', required: true, half: true, when: (v) => !v.all_day },
        { name: 'first', label: ['First day', 'أول يوم'], type: 'date', required: true, half: true, when: (v) => Boolean(v.all_day) }, { name: 'last', label: ['Last day', 'آخر يوم'], type: 'date', required: true, half: true, when: (v) => Boolean(v.all_day) },
        ...(event ? [] : [
            { name: 'repeat', label: ['Repeats', 'التكرار'], type: 'select', options: REPEAT, half: true } as Field, { name: 'until', label: ['Until', 'حتى'], type: 'date', half: true, when: (v) => Boolean(v.repeat) } as Field,
        ]),
        ...(event?.repeats ? [{ name: 'recurrence_scope', label: ['Change', 'التعديل على'], type: 'select', options: SCOPE } as Field] : []),
        { name: 'people', label: ['Guests', 'المدعوون'], hint: ['Emails with a comma between them. They get the invitation from your calendar.', 'اكتب عناوين البريد وبينها فاصلة. تصلهم الدعوة من تقويمك.'] },
        { name: 'description', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 3 },
    ];
    const input = ({ first, last, repeat, until, people, ...v }: Row) => ({
        ...v, ...(v.all_day ? { start_at: first, end_at: last && nextDay(last) } : {}), attendees: String(people ?? '').split(/[,،;\s]+/).filter(Boolean),
        ...(repeat ? { recurrence_rule: `FREQ=${repeat}`, recurrence_end: until } : {}),
    });
    const said = (r: Row, text: string) => {
        notice(r.conflicts?.length ? `${text} ${tr('It overlaps with', 'يتداخل مع')} ${r.conflicts.map((c: Row) => c.title).join(', ')}.` : text);
        onChanged();
    };
    return {
        add: () => dialogs.form(tr('Add an event', 'إضافة موعد'), { fields: fields(), initial: { event_type: 'meeting' }, save: (v) => time('create_event', input(v)), onDone: (r) => said(r, tr('Added to your calendar.', 'أُضيف إلى تقويمك.')) }),
        /** The event as the calendar holds it is read first: the list only knows its name and its hour. */
        open: async (id: string, at: string) => {
            const { events } = await time('list_events', { start: new Date(Date.parse(at) - 1000).toISOString(), end: new Date(Date.parse(at) + 86_400_000).toISOString() });
            const e = (events as Row[]).find((x) => x.id === id);
            if (!e) throw new Error(tr('This event is not in the calendar any more.', 'لم يعد هذا الموعد في التقويم.'));
            const event = { ...e, repeats: e.recurring_master_id !== null };
            const day = (iso: string) => dayAndTime(iso, timezone)[0];
            const remove = () => {
                const done = () => { notice(tr('Deleted from your calendar.', 'حُذف من تقويمك.')); onChanged(); };
                if (!event.repeats) dialogs.remove(() => time('delete_event', { id }), e.title, done);
                else dialogs.form(tr('Delete this event', 'حذف هذا الموعد'), { fields: [{ name: 'recurrence_scope', label: ['Delete', 'احذف'], type: 'select', options: SCOPE }], submit: tr('Delete', 'حذف'), save: (v) => time('delete_event', { id, ...v }), onDone: done });
            };
            dialogs.form(tr('Edit the event', 'تعديل الموعد'), {
                fields: fields(event), initial: { ...e, people: (e.attendees ?? []).join(', '), first: day(e.start_at), last: nextDay(day(e.end_at), e.all_day ? -1 : 0) }, keepEmpty: true,
                // Emptied words are cleared; a kind that was not touched stays as it is.
                save: (v) => time('update_event', { id, ...input(v) }), onDone: (r) => said(r, tr('Saved in your calendar.', 'حُفظ في تقويمك.')),
                children: <Button type="button" variant="ghost" size="sm" onClick={remove}>{tr('Delete this event', 'حذف هذا الموعد')}</Button>,
            });
        },
    };
}

function Slots({ timezone, onAdded }: { timezone: string; onAdded: () => void }) {
    const { tr, lang } = useWords();
    const at = usePlace(timezone);
    const { busy, run } = useRun();
    const [purpose, setPurpose] = useState('');
    const [minutes, setMinutes] = useState(60);
    const [part, setPart] = useState('any');
    const [found, setFound] = useState<Row | null>(null);
    const add = (slot: Row) => void run(`add${slot.rank}`, () => time('create_event', { title: purpose.trim() || tr('Focused work', 'عمل بتركيز'), start_at: slot.start_at, end_at: slot.end_at, event_type: 'deep_work' })).then((r) => r && onAdded());
    return (
        <div className="space-y-4">
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run('find', () => time('suggest_free_slots', { duration_minutes: minutes, purpose, preferred_time_of_day: part, language: lang })).then((r) => r && setFound(r)); }}>
                <label className="block space-y-1.5 text-sm font-medium text-carbon-800">{tr('What for', 'لأي غرض')}<input dir="auto" value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={300} className={cn(inputClass, 'h-10 font-normal')} /></label>
                <fieldset><legend className="mb-1.5 text-sm font-medium text-carbon-800">{tr('How long', 'المدة')}</legend><div className="grid grid-cols-4 gap-2">{[30, 60, 90, 120].map((m) => <button key={m} type="button" aria-pressed={minutes === m} onClick={() => setMinutes(m)} className={cn('h-10 rounded-lg border text-sm font-medium', minutes === m ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 text-carbon-600')}>{tr(`${m} min`, `${m} دقيقة`)}</button>)}</div></fieldset>
                <label className="block space-y-1.5 text-sm font-medium text-carbon-800">{tr('Time of day', 'وقت اليوم')}<select value={part} onChange={(e) => setPart(e.target.value)} className={cn(inputClass, 'h-10 font-normal')}><option value="any">{tr('Any', 'أي وقت')}</option><option value="morning">{tr('Morning', 'صباحًا')}</option><option value="afternoon">{tr('Afternoon', 'بعد الظهر')}</option><option value="evening">{tr('Evening', 'مساءً')}</option></select></label>
                <Button type="submit" loading={busy === 'find'}>{tr('Find free time', 'ابحث عن وقت فارغ')}</Button>
            </form>
            {found && !found.slots.length && <p className="text-body-sm text-carbon-500">{tr('There is no free time of this length in the working hours of the next week.', 'لا يوجد وقت فارغ بهذه المدة ضمن ساعات العمل خلال الأسبوع القادم.')}</p>}
            {found?.ai_failure && <p className="text-xs text-carbon-500">{aiNote(tr, found)} {tr('These are the first free times, counted from your calendar.', 'هذه أول الأوقات الفارغة محسوبة من تقويمك.')}</p>}
            <ul className="space-y-2">
                {found?.slots.map((s: Row) => (
                    <li key={s.rank} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-carbon-200 px-3 py-2.5">
                        <div className="min-w-0 flex-1 basis-40"><p className="text-body-sm font-medium text-carbon-900">{at.day(s.start_at)} · <span dir="ltr" className="tabular-nums">{at.span(s.start_at, s.end_at)}</span></p>{s.matches_pattern && <Badge tone="good">{tr('One of your best hours', 'من أفضل ساعاتك')}</Badge>}{s.reasoning && <p dir="auto" className="text-xs text-carbon-500">{s.reasoning}</p>}</div>
                        <Button size="sm" variant="secondary" loading={busy === `add${s.rank}`} onClick={() => add(s)}><CalendarPlus size={14} />{tr('Add', 'إضافة')}</Button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

function WeekPlan({ id, timezone, onDone }: { id: string; timezone: string; onDone: (text?: string) => void }) {
    const { tr, label, lang } = useWords();
    const at = usePlace(timezone);
    const { busy, run } = useRun();
    const [plan, setPlan] = useState<Row | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [left, setLeft] = useState<string[]>([]);
    useEffect(() => { axios.get<Row>(`/api/time/planner/weeks/${id}`).then((r) => setPlan(r.data), (e: unknown) => setError(messageOf(e, lang))); }, [id, lang]);
    if (!plan) return <Loading error={error} />;
    const chosen = plan.blocks.filter((b: Row) => !left.includes(b.temp_id));
    const days = [...new Set<string>(plan.blocks.map((b: Row) => at.day(b.start_at)))];
    const approve = () => void run('yes', () => time('suggest_time_blocks', { mode: 'approve', proposal_id: id, temp_ids: chosen.map((b: Row) => b.temp_id) })).then((r) => r && onDone(r.failed.length ? tr(`${r.applied.length} added, ${r.failed.length} could not be.`, `أُضيف ${r.applied.length}، وتعذر ${r.failed.length}.`) : tr(`${r.applied.length} added to your calendar.`, `أُضيف ${r.applied.length} إلى تقويمك.`)));
    return (
        <div className="space-y-5">
            <p className="text-body-sm text-carbon-600">{tr('Nothing is in your calendar yet. Untick what you do not want.', 'لم يُضف شيء إلى تقويمك بعد. ألغِ تحديد ما لا تريده.')}</p>
            {days.map((day) => (
                <fieldset key={day}><legend className="mb-1 text-body-sm font-bold text-carbon-900">{day}</legend>
                    {plan.blocks.filter((b: Row) => at.day(b.start_at) === day).map((b: Row) => (
                        <label key={b.temp_id} className="flex min-h-10 cursor-pointer items-start gap-2.5 rounded-lg px-1 py-2 text-body-sm hover:bg-carbon-50">
                            <input type="checkbox" checked={!left.includes(b.temp_id)} onChange={(e) => setLeft(e.target.checked ? left.filter((x) => x !== b.temp_id) : [...left, b.temp_id])} className="mt-0.5 size-4 shrink-0 accent-pulse-600" />
                            <span className="min-w-0"><span dir="ltr" className="tabular-nums text-carbon-500">{at.span(b.start_at, b.end_at)}</span> · <span dir="auto" className="font-medium">{b.event_type === 'meetings_buffer' ? tr('Meetings', 'اجتماعات') : label(EVENT_TYPE, b.event_type)}</span>{b.reasoning && <span dir="auto" className="block text-xs text-carbon-500">{b.reasoning}</span>}</span>
                        </label>
                    ))}
                </fieldset>
            ))}
            <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" loading={busy === 'no'} onClick={() => void run('no', () => post(`/api/time/planner/weeks/${id}/dismiss`)).then((r) => r && onDone(tr('Dismissed.', 'رُفضت.')))}>{tr('Dismiss the plan', 'رفض الخطة')}</Button>
                <Button loading={busy === 'yes'} disabled={!chosen.length} onClick={approve}>{tr(`Add ${chosen.length} to the calendar`, `إضافة ${chosen.length} إلى التقويم`)}</Button>
            </div>
        </div>
    );
}

/** The days somebody works, and from when to when. */
function WorkHours({ value, onChange }: { value: Record<string, { start: string; end: string }>; onChange: (value: unknown) => void }) {
    const { tr, say } = useWords();
    const set = (day: string, hours: { start: string; end: string } | null) => { const { [day]: _old, ...rest } = value; onChange(hours ? { ...rest, [day]: hours } : rest); };
    return (
        <ul className="space-y-2">
            {DAYS.map(([key, words]) => {
                const hours = value[key];
                return (
                    <li key={key} className="flex min-h-10 flex-wrap items-center gap-2 text-body-sm">
                        <label className="flex w-28 items-center gap-2"><input type="checkbox" checked={Boolean(hours)} onChange={(e) => set(key, e.target.checked ? { start: '09:00', end: '17:00' } : null)} className="size-4 accent-pulse-600" />{say(words)}</label>
                        {hours ? (['start', 'end'] as const).map((side) => <input key={side} type="time" required aria-label={`${say(words)}: ${side === 'start' ? tr('from', 'من') : tr('to', 'إلى')}`} value={hours[side]} onChange={(e) => set(key, { ...hours, [side]: e.target.value })} className={cn(inputClass, 'h-9 w-28')} />) : <span className="text-carbon-500">{tr('Off', 'عطلة')}</span>}
                    </li>
                );
            })}
        </ul>
    );
}

function useSettingsForm(onDone: () => void) {
    const { tr } = useWords();
    const dialogs = useDialogs();
    const { run } = useRun();
    const number = (name: string, label: Words): Field => ({ name, label, type: 'number', step: '1', half: true });
    return () => void run('settings', () => axios.get<Row>('/api/time/planner/settings').then((r) => r.data)).then((s) => s && dialogs.form(tr('Calendar settings', 'إعدادات التقويم'), {
        initial: { ...s, ...s.target_ratios, dashboard: s.reminder_channels_enabled.dashboard, email: s.reminder_channels_enabled.email, whatsapp: s.reminder_channels_enabled.whatsapp, offsets: s.default_reminder_offsets_min.join(', '), default_provider: s.default_provider ?? '' },
        keepEmpty: true,
        fields: [
            { name: 'working_hours', label: ['Working hours', 'ساعات العمل'], type: 'custom', render: (v, set) => <WorkHours value={v} onChange={set} /> },
            number('min_deep_work_block_min', ['Shortest block, minutes', 'أقصر فترة بالدقائق']), number('max_deep_work_block_min', ['Longest focused block, minutes', 'أطول فترة تركيز بالدقائق']),
            number('preferred_break_length_min', ['Break, minutes', 'الاستراحة بالدقائق']), number('buffer_minutes_default', ['Pause around events, minutes', 'الفاصل حول المواعيد بالدقائق']),
            ...SHARES.map(([name, words]) => number(name, [`${words[0]}, %`, `${words[1]}، %`])),
            { name: 'default_provider', label: ['Add new events to', 'إضافة المواعيد الجديدة إلى'], type: 'select', options: [['', ['The first connected calendar', 'أول تقويم مرتبط']], ...PROVIDER] },
            { name: 'offsets', label: ['Remind before, minutes', 'التذكير قبل الموعد بالدقائق'], hint: ['For example 60, 30, 10', 'مثال: 60, 30, 10'] },
            { name: 'dashboard', label: ['Remind me here', 'ذكّرني هنا'], type: 'switch' }, { name: 'email', label: ['Remind me by email', 'ذكّرني بالبريد'], type: 'switch' }, { name: 'whatsapp', label: ['Remind me on WhatsApp', 'ذكّرني على واتساب'], type: 'switch' },
            { name: 'owner_phone', label: ['My WhatsApp number', 'رقم واتساب الخاص بي'], type: 'tel', when: (v) => Boolean(v.whatsapp) },
            { name: 'notify_attendees_on_change', label: ['Tell the guests when an event changes', 'إبلاغ المدعوين عند تغيير الموعد'], type: 'switch' },
            { name: 'ai_auto', label: ['Let the AI write the reminders, the weekly review and the report', 'يكتب الذكاء الاصطناعي التذكيرات والمراجعة والتقرير الأسبوعي'], type: 'switch', hint: ['It uses your AI credit by itself. Off, they are made without it.', 'يستهلك رصيد الذكاء الاصطناعي تلقائيًا. عند إيقافه تُعد بدونه.'] },
        ],
        save: ({ dashboard, email, whatsapp, offsets, ...v }) => axios.put('/api/time/planner/settings', {
            ...Object.fromEntries(['working_hours', 'min_deep_work_block_min', 'max_deep_work_block_min', 'preferred_break_length_min', 'buffer_minutes_default', 'default_provider', 'notify_attendees_on_change', 'ai_auto', 'owner_phone'].filter((k) => v[k] !== undefined).map((k) => [k, v[k]])),
            target_ratios: Object.fromEntries(SHARES.map(([k]) => [k, v[k] ?? 0])), reminder_channels_enabled: { dashboard, email, whatsapp }, default_reminder_offsets_min: String(offsets ?? '').split(/[,،\s]+/).filter(Boolean).map(Number),
        }),
        onDone,
    }));
}

function nextMonday(timezone: string): string {
    const [today] = dayAndTime(new Date().toISOString(), timezone);
    return nextDay(today, (8 - new Date(`${today}T00:00:00Z`).getUTCDay()) % 7 || 7);
}

export function Planner() {
    const { tr, say, label, num, day, moment, lang } = useWords();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const [data, setData] = useState<Row | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [back, setBack] = useState<string | null>(null);
    const load = useCallback(() => time('get_dashboard').then((r) => { setData(r); setError(null); }, (e: unknown) => setError(messageOf(e, lang))), [lang]);
    useEffect(() => { void load(); }, [load]);
    // Google and Microsoft send the owner back here with the answer in the address.
    useEffect(() => {
        const answer = new URLSearchParams(window.location.search).get('calendar');
        if (!answer) return;
        setBack(answer);
        history.replaceState(null, '', `${window.location.pathname}#planner`);
    }, []);
    const timezone = data?.timezone ?? 'UTC';
    const at = usePlace(timezone);
    const event = useEventForm(timezone, () => void load());
    const settings = useSettingsForm(() => void load());
    if (!data) return <Loading error={error} reload={() => void load()} />;

    const connect = (provider: string) => void run(provider, () => time('connect_calendar', { provider })).then((r) => { if (r) window.location.assign(r.authorization_url); });
    const said = (text?: string) => { dialogs.close(); if (text) notice(text); void load(); };
    const decide = (p: Row, yes: boolean) => void run(p.proposal_id, () => time(yes ? 'apply_reschedule_proposal' : 'reject_reschedule_proposal', { proposal_id: p.proposal_id }), yes ? tr('Your calendar was changed.', 'تم تعديل تقويمك.') : tr('Dismissed.', 'رُفض الاقتراح.')).then(() => load());
    const plan = () => void run('plan', () => time('suggest_time_blocks', { week_start: nextMonday(timezone), language: lang })).then((r) => {
        if (!r) return;
        void load();
        if (!r.proposal_id) notice(tr('Next week has no free time left to plan.', 'لا يوجد وقت فارغ في الأسبوع القادم للتخطيط.'), false);
        else openPlan(r.proposal_id);
    });
    const openPlan = (id: string) => dialogs.open(tr('Planned week', 'خطة الأسبوع'), <WeekPlan id={id} timezone={timezone} onDone={said} />, true);
    const sync = () => void run('sync', () => time('sync_calendars')).then((r) => { if (r) notice(r.status === 'ok' ? tr('Your calendar is up to date.', 'تقويمك محدّث.') : tr('One of your calendars could not be read. See it below.', 'تعذرت قراءة أحد تقاويمك. التفاصيل بالأسفل.'), r.status === 'ok'); void load(); });
    const review = () => void run('review', () => time('auto_reschedule')).then((r) => { if (r) notice(r.issues_detected ? tr(`Found ${r.issues_detected} things to look at.`, `وُجد ${r.issues_detected} مما يستحق النظر.`) : tr('This week looks balanced.', 'هذا الأسبوع متوازن.')); void load(); });
    const report = () => void run('report', () => time('generate_time_report')).then(() => load());
    const linked = data.connections.map((c: Row) => c.provider);
    const choices = (all: Row[]) => all.map((s) => (s.ready
        ? <Button key={s.provider} variant="secondary" loading={busy === s.provider} onClick={() => connect(s.provider)}>{tr('Connect', 'ربط')} {label(PROVIDER, s.provider)}</Button>
        : <p key={s.provider} className="text-body-sm text-carbon-500">{label(PROVIDER, s.provider)}: {tr('needs to be set up on the server first.', 'يحتاج إلى إعداد على الخادم أولًا.')}</p>));
    const banner = back && (
        <p role="status" className={cn('rounded-lg px-3 py-2 text-body-sm', back === 'connected' ? 'bg-success-bg text-green-800 dark:text-green-300' : 'bg-error-bg text-red-800 dark:text-red-300')}>{back === 'connected' ? tr('Your calendar is connected. Its events are on their way.', 'تم ربط تقويمك، ويجري جلب المواعيد.') : say(FAILED[back] ?? ['The calendar could not be connected. Please try again.', 'تعذر ربط التقويم. حاول مرة أخرى.'])}</p>
    );
    if (!linked.length) {
        return (
            <div className="space-y-4">
                {banner}
                <Empty text={tr('Connect Google or Outlook to see your events here, find free time, plan your week and be reminded in time.', 'اربط تقويم Google أو Outlook لترى مواعيدك هنا، وتجد الأوقات الفارغة، وتخطط أسبوعك، وتصلك التذكيرات في وقتها.')} action={<div className="flex flex-col items-center gap-3">{choices(data.setup)}<Button variant="ghost" onClick={settings}><Settings2 size={16} />{tr('Settings', 'الإعدادات')}</Button></div>} />
            </div>
        );
    }
    const { today, week_ahead: week, latest_report: last } = data;
    const long = (minutes: number) => (minutes >= 60 ? tr(`${num(minutes / 60, 1)} h`, `${num(minutes / 60, 1)} س`) : tr(`${num(minutes)} min`, `${num(minutes)} د`));
    const weekday = (d: string) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', { weekday: 'short', timeZone: 'UTC' }).format(new Date(d));
    const status = (c: Row): [Tone, string] => (c.needs_reconnect ? ['bad', tr('Connect again', 'يحتاج إلى إعادة الربط')] : c.sync_status === 'ok' ? ['good', tr('Working', 'يعمل')] : c.sync_status === 'syncing' ? ['info', tr('Reading', 'جارٍ القراءة')] : ['warn', tr('Had a problem', 'حدثت مشكلة')]);
    const suggestion = (p: Row): ReactNode => (
        <li key={p.proposal_id} className="space-y-2 border-t border-carbon-100 py-3 first:border-0 first:pt-0">
            <p className="flex flex-wrap items-center gap-2 text-body-sm font-medium text-carbon-900"><Badge tone={TONE[p.severity]}>{label(SEVERITY, p.severity)}</Badge>{label(ISSUE, p.issue_type)}</p>
            {p.events.length > 0 && <p dir="auto" className="text-body-sm text-carbon-700">{p.events.join(' · ')}</p>}
            {p.reasoning && <p dir="auto" className="text-xs text-carbon-500">{localize(p.reasoning, lang)}</p>}
            {p.start_at && <p className="text-xs text-carbon-600">{tr('New time:', 'الموعد الجديد:')} {at.day(p.start_at)} <span dir="ltr" className="tabular-nums">{p.end_at ? at.span(p.start_at, p.end_at) : at.clock(p.start_at)}</span></p>}
            <div className="flex gap-2">
                {(p.start_at || p.action === 'add_break') && <Button size="sm" loading={busy === p.proposal_id} onClick={() => decide(p, true)}>{tr('Apply', 'تطبيق')}</Button>}
                <Button size="sm" variant="ghost" disabled={busy === p.proposal_id} onClick={() => decide(p, false)}>{tr('Dismiss', 'رفض')}</Button>
            </div>
        </li>
    );
    return (
        <div className="space-y-5">
            {banner}
            <div className="flex flex-wrap items-center gap-2">
                <Button onClick={event.add}><CalendarPlus size={16} />{tr('Add an event', 'إضافة موعد')}</Button>
                <Button variant="secondary" onClick={() => dialogs.open(tr('Find free time', 'البحث عن وقت فارغ'), <Slots timezone={timezone} onAdded={() => said(tr('Added to your calendar.', 'أُضيف إلى تقويمك.'))} />)}><CalendarSearch size={16} />{tr('Find free time', 'وقت فارغ')}</Button>
                <Button variant="secondary" loading={busy === 'plan'} onClick={plan}><Wand2 size={16} />{tr('Plan next week', 'خطط الأسبوع القادم')}</Button>
                <span className="flex gap-1 sm:ms-auto">
                    <Button variant="ghost" className="px-3" loading={busy === 'sync'} aria-label={tr('Read the calendars now', 'تحديث التقاويم الآن')} onClick={sync}><RefreshCw size={16} /></Button>
                    <Button variant="ghost" className="px-3" loading={busy === 'settings'} aria-label={tr('Calendar settings', 'إعدادات التقويم')} onClick={settings}><Settings2 size={16} /></Button>
                </span>
            </div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                <div className="space-y-5 lg:col-span-2">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <KpiCard accent="neutral" icon={Clock} label={tr('Free today', 'الفراغ اليوم')} value={long(today.free_time_remaining_min)} hint={tr('left in the working hours', 'متبقٍ من ساعات العمل')} />
                        <KpiCard accent="neutral" icon={Target} label={tr('Focused work today', 'عمل بتركيز اليوم')} value={long(today.focus_time_scheduled_min)} />
                        <KpiCard accent="neutral" icon={Users} label={tr('Meetings today', 'اجتماعات اليوم')} value={long(today.meetings_time_min)} />
                    </div>
                    <Panel title={tr('Today', 'اليوم')} sub={day(today.date)}>
                        {!today.events.length ? <p className="text-body-sm text-carbon-500">{tr('Nothing planned today.', 'لا شيء مخطط اليوم.')}</p> : (
                            <ul className="divide-y divide-carbon-100">
                                {today.events.map((e: Row) => (
                                    <li key={e.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                                        <div className="min-w-0"><button type="button" dir="auto" onClick={() => void run('open', () => event.open(e.id, e.start_at))} className="rounded text-start text-body-sm font-medium text-carbon-900 underline-offset-4 [overflow-wrap:anywhere] hover:underline">{e.title}</button><p className="text-xs text-carbon-500">{label(EVENT_TYPE, e.event_type)} · {e.all_day ? tr('the whole day', 'اليوم كله') : <span dir="ltr" className="tabular-nums">{at.span(e.start_at, e.end_at)}</span>}{e.location && <span dir="auto"> · {e.location}</span>}</p></div>
                                        {e.has_conflict && <Badge tone="bad">{tr('Overlaps', 'متداخل')}</Badge>}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Panel>
                    <Panel title={tr('Next 7 days', 'الأيام السبعة القادمة')} sub={tr(`${num(week.total_scheduled_hours, 1)} h planned, ${num(week.total_free_hours, 1)} h free`, `${num(week.total_scheduled_hours, 1)} س مخططة، ${num(week.total_free_hours, 1)} س فارغة`)}>
                        <Columns title={tr('Next 7 days', 'الأيام السبعة القادمة')} series={[tr('Planned hours', 'الساعات المخططة')]} rows={week.days.map((d: Row) => ({ name: weekday(d.date), values: [d.scheduled_hours] }))} format={(n) => num(n, 1)} />
                    </Panel>
                </div>
                <div className="space-y-5">
                    <Panel title={tr('Suggestions', 'الاقتراحات')} action={<Button size="sm" variant="ghost" loading={busy === 'review'} onClick={review}>{tr('Check this week', 'راجع هذا الأسبوع')}</Button>}>
                        {!data.pending_reschedule_proposals.length && !data.pending_block_proposals.length && <p className="text-body-sm text-carbon-500">{tr('Nothing to change now. Every Monday the week is looked at again.', 'لا شيء يحتاج إلى تغيير الآن. تُراجع مواعيد الأسبوع كل يوم اثنين.')}</p>}
                        <ul>{data.pending_reschedule_proposals.map(suggestion)}
                            {data.pending_block_proposals.map((p: Row) => <li key={p.proposal_id} className="flex flex-wrap items-center justify-between gap-2 border-t border-carbon-100 py-3 first:border-0 first:pt-0 last:pb-0"><span className="flex items-center gap-2 text-body-sm"><Layers size={15} className="text-carbon-500" />{tr(`Week of ${day(p.week_start)}: ${p.blocks_count} blocks`, `أسبوع ${day(p.week_start)}: ${p.blocks_count} فترة`)}</span><Button size="sm" variant="secondary" onClick={() => openPlan(p.proposal_id)}>{tr('Look at it', 'اعرضها')}</Button></li>)}
                        </ul>
                    </Panel>
                    <Panel title={tr('Calendars', 'التقاويم')}>
                        <ul className="space-y-4">
                            {data.connections.map((c: Row) => {
                                const [tone, text] = status(c);
                                return (
                                    <li key={c.connection_id} className="space-y-1.5 text-body-sm">
                                        <p className="flex items-center justify-between gap-2"><b className="font-medium text-carbon-900">{label(PROVIDER, c.provider)}</b><Badge tone={tone}>{text}</Badge></p>
                                        <p dir="ltr" className="truncate text-start text-xs text-carbon-500">{c.email ?? c.name}</p>
                                        <p className="text-xs text-carbon-500">{c.last_synced_at ? `${tr('Last read', 'آخر قراءة')} ${moment(c.last_synced_at)}` : tr('Not read yet', 'لم يُقرأ بعد')}</p>
                                        {c.last_sync_error && <details className="text-xs text-carbon-500"><summary className="cursor-pointer">{tr('What went wrong', 'سبب المشكلة')}</summary><p dir="ltr" className="mt-1 text-start [overflow-wrap:anywhere]">{c.last_sync_error}</p></details>}
                                        <div className="flex gap-2">
                                            {c.needs_reconnect && <Button size="sm" loading={busy === c.provider} onClick={() => connect(c.provider)}>{tr('Connect again', 'إعادة الربط')}</Button>}
                                            <Button size="sm" variant="ghost" onClick={() => dialogs.confirm(tr('Disconnect', 'فصل التقويم'), tr('Your events leave this page and the reminders stop. Nothing is deleted in the calendar itself.', 'تختفي مواعيدك من هذه الصفحة وتتوقف التذكيرات، ولا يُحذف شيء من التقويم نفسه.'), tr('Disconnect', 'فصل'), () => axios.delete(`/api/time/planner/connections/${c.connection_id}`), () => void load())}>{tr('Disconnect', 'فصل')}</Button>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                        <div className="mt-4 space-y-2 border-t border-carbon-100 pt-4 empty:hidden">{choices(data.setup.filter((s: Row) => !linked.includes(s.provider)))}</div>
                    </Panel>
                    <Panel title={tr('Weekly report', 'التقرير الأسبوعي')} sub={last ? tr(`Week of ${day(last.week_start)}`, `أسبوع ${day(last.week_start)}`) : undefined}>
                        {!last ? <div className="space-y-3"><p className="text-body-sm text-carbon-500">{tr('It is written every Sunday. You can have the one of last week now.', 'يُكتب كل يوم أحد، ويمكنك طلب تقرير الأسبوع الماضي الآن.')}</p><Button size="sm" variant="secondary" loading={busy === 'report'} onClick={report}>{tr('Write it now', 'اكتبه الآن')}</Button></div> : (
                            <div className="space-y-4">
                                <Bars of={100} rows={SHARES.map(([k, words]) => ({ name: say(words), value: last.report.ratios[k] ?? 0, text: `${num(last.report.ratios[k] ?? 0)}%` }))} empty={tr('Nothing was planned in that week.', 'لم يكن هناك شيء مخطط في ذلك الأسبوع.')} />
                                {last.report.qualitative_summary && <p dir="auto" className="text-pretty text-body-sm text-carbon-700">{localize(last.report.qualitative_summary, lang)}</p>}
                                {last.report.recommendations.length > 0 && <ul dir="auto" className="list-disc space-y-1 ps-5 text-body-sm text-carbon-700">{last.report.recommendations.map((r: string) => <li key={r}>{r}</li>)}</ul>}
                            </div>
                        )}
                    </Panel>
                </div>
            </div>
        </div>
    );
}
