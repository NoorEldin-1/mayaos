'use client';

/** Meetings: recorded, written down, planned, or brought by Zoom and Google. What was said becomes a summary and tasks. */
import axios from 'axios';
import { AlignLeft, CalendarClock, Check, Download, FileText, ListChecks, ListTodo, Loader2, LucideIcon, Mic, MonitorUp, Presentation, Quote, Radio, RotateCcw, Trash2, TriangleAlert, Upload, Wand2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { canShareScreen, SAVED_EVENT, startRecording, useRecorder } from '@stores/useRecorder';
import { Badge, inputClass, Loading, Option, post, Row, Tone, useApi, useDialogs, useIsManager, useRun, useWords } from './kit';
import { aiNote } from './leads';

const BASE = '/api/operations/meetings';
const POLL_MS = 4000;
const run = (action: string, input: object) => post<Row>('/api/app/operations-hub/run', { action, input });

const SOURCE: Record<string, { icon: LucideIcon; label: Option }> = {
    recorded: { icon: MonitorUp, label: ['recorded', ['Recording', 'تسجيل']] }, upload: { icon: Upload, label: ['upload', ['Uploaded file', 'ملف مرفوع']] }, mic: { icon: Mic, label: ['mic', ['Voice note', 'ملاحظة صوتية']] },
    notes: { icon: FileText, label: ['notes', ['Notes', 'ملاحظات']] }, scheduled: { icon: CalendarClock, label: ['scheduled', ['Planned here', 'مخطط هنا']] }, integration: { icon: Radio, label: ['integration', ['Brought in', 'وارد من تطبيق']] },
};
const PROVIDER: readonly Option[] = [['zoom', ['Zoom', 'Zoom']], ['google', ['Google Meet', 'Google Meet']]];
const STATUS: Record<string, { tone: Tone; label: [string, string] }> = {
    analyzed: { tone: 'good', label: ['Ready', 'جاهز'] }, failed: { tone: 'bad', label: ['Failed', 'فشل'] }, scheduled: { tone: 'info', label: ['Scheduled', 'مجدول'] }, working: { tone: 'warn', label: ['Being read', 'جارٍ قراءته'] },
};
const statusOf = (m: Row) => STATUS[m.status] ?? STATUS.working;
const working = (m: Row): boolean => ['pending', 'fetching', 'analyzing'].includes(m.status);
const WHY: readonly Option[] = [
    ['no_transcript', ['Nobody could be heard in this recording.', 'لم يُسمع أي كلام في هذا التسجيل.']], ['audio_unavailable', ['The recording is not here any more.', 'التسجيل لم يعد موجودًا.']],
    ['recording_unavailable', ['The provider did not give us the recording. Check that it is still connected.', 'لم نحصل على التسجيل من مزود الخدمة. تأكد أن الربط ما زال يعمل.']], ['recording_fetch_failed', ['The recording could not be downloaded.', 'تعذر تنزيل التسجيل.']],
    ['transcription_failed', ['The AI could not write down what was said.', 'لم يتمكن الذكاء الاصطناعي من كتابة ما قيل.']], ['intake_failed', ['The words are written down, but the AI did not read them.', 'كُتب الكلام لكن الذكاء الاصطناعي لم يقرأه.']],
];
const WRITES: { type: string; icon: LucideIcon; label: [string, string] }[] = [
    { type: 'short_summary', icon: AlignLeft, label: ['Short summary', 'ملخص قصير'] }, { type: 'detailed_summary', icon: FileText, label: ['Detailed summary', 'ملخص مفصل'] },
    { type: 'detailed_summary_citation', icon: Quote, label: ['Detailed summary with quotes', 'ملخص مفصل باقتباسات'] }, { type: 'summary_action_items', icon: ListChecks, label: ['Summary and action items', 'ملخص وبنود عمل'] },
    { type: 'smart_advice', icon: Wand2, label: ['Advice', 'نصائح'] }, { type: 'generate_tasks', icon: ListTodo, label: ['Add tasks to the board', 'إضافة مهام للوحة'] }, { type: 'prepare_slides', icon: Presentation, label: ['Prepare slides', 'تجهيز عرض'] },
];

/** A planned meeting is shown at the time of the place it was planned for. */
function useTimes() {
    const { lang, tr, num } = useWords();
    const show = (at: string, zone: string | null, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { ...options, ...(zone ? { timeZone: zone } : {}) }).format(new Date(at));
    return {
        start: (m: Row) => (m.started_at ? show(m.started_at, m.timezone, { dateStyle: 'medium', timeStyle: 'short' }) : ''),
        end: (m: Row) => (m.ended_at ? show(m.ended_at, m.timezone, { timeStyle: 'short' }) : ''),
        length: (m: Row) => {
            if (!m.started_at || !m.ended_at) return '';
            const minutes = Math.round((Date.parse(m.ended_at) - Date.parse(m.started_at)) / 60_000);
            return tr(`${num(minutes)} min`, `${num(minutes)} دقيقة`);
        },
    };
}

export default function Meetings() {
    const { tr, say, num } = useWords();
    const manager = useIsManager();
    const dialogs = useDialogs();
    const times = useTimes();
    const { notice } = useRun();
    const { data, error, reload } = useApi<Row>(BASE);
    const [chosen, setChosen] = useState('');
    const recording = useRecorder((s) => ['asking', 'recording', 'saving'].includes(s.status));
    const [screen, setScreen] = useState(true);
    useEffect(() => setScreen(canShareScreen()), []);
    const busy = Boolean(data?.meetings.some(working));
    useEffect(() => {
        if (!busy) return;
        const timer = setInterval(() => { if (!document.hidden) reload(); }, POLL_MS);
        return () => clearInterval(timer);
    }, [busy, reload]);
    const added = (id: string) => {
        setChosen(id);
        reload();
    };
    useEffect(() => {
        const onSaved = (e: Event) => { setChosen((e as CustomEvent<string>).detail); reload(); };
        window.addEventListener(SAVED_EVENT, onSaved);
        return () => window.removeEventListener(SAVED_EVENT, onSaved);
    }, [reload]);
    if (!data) return <Loading error={error} reload={reload} />;
    const meetings: Row[] = data.meetings;
    const selected = meetings.find((m) => m.id === chosen) ?? meetings[0];

    const notes = () => dialogs.form(tr('Add notes', 'إضافة ملاحظات'), {
        fields: [
            { name: 'title', label: ['Name of the meeting', 'اسم الاجتماع'], required: true },
            { name: 'notes', label: ['Notes or transcript', 'الملاحظات أو نص الاجتماع'], type: 'textarea', rows: 10, required: true, hint: ['Paste what was said, at least 12 characters.', 'الصق ما قيل، 12 حرفًا على الأقل.'] },
        ],
        save: (body) => post(`${BASE}/notes`, body), onDone: (r) => { notice(tr('Saved.', 'تم الحفظ.')); added(r.meeting); },
    });
    const upload = () => dialogs.form(tr('Upload a recording', 'رفع تسجيل'), {
        fields: [
            { name: 'title', label: ['Name of the meeting', 'اسم الاجتماع'] },
            {
                name: 'audio', label: ['File', 'الملف'], type: 'custom', hint: ['MP3, M4A, WAV, OGG, WebM or MP4, up to 500 MB. Only the sound is used.', 'MP3 أو M4A أو WAV أو OGG أو WebM أو MP4 حتى 500 ميجابايت. يُستخدم الصوت فقط.'],
                render: (_value, onChange) => <input type="file" required aria-label={tr('File', 'الملف')} accept="audio/*,video/mp4,video/webm,.m4a,.mkv" onChange={(e) => onChange(e.target.files?.[0] ?? '')} className={cn(inputClass, 'py-2 file:me-3 file:rounded-md file:border-0 file:bg-carbon-100 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-carbon-800')} />,
            },
        ],
        submit: tr('Upload', 'رفع'),
        save: ({ title, audio }) => {
            const form = new FormData();
            form.append('source', 'upload');
            if (title) form.append('title', title);
            form.append('audio', audio);
            return axios.post(`${BASE}/record`, form).then((r) => r.data);
        },
        onDone: (r) => { notice(tr('Uploaded. The AI is reading it now.', 'تم الرفع. الذكاء الاصطناعي يقرؤه الآن.')); added(r.meeting); },
    });
    const schedule = () => {
        const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const zones = Intl.supportedValuesOf('timeZone');
        dialogs.form(tr('Schedule a meeting', 'جدولة اجتماع'), {
            initial: { timezone: here, start_time: '10:00', end_time: '10:30' },
            fields: [
                { name: 'title', label: ['Name of the meeting', 'اسم الاجتماع'], required: true },
                { name: 'host', label: ['Host', 'المضيف'], half: true }, { name: 'date', label: ['Day', 'اليوم'], type: 'date', required: true, half: true },
                { name: 'start_time', label: ['Starts at', 'يبدأ'], type: 'time', required: true, half: true }, { name: 'end_time', label: ['Ends at', 'ينتهي'], type: 'time', required: true, half: true },
                { name: 'timezone', label: ['Time zone', 'المنطقة الزمنية'], type: 'select', options: (zones.includes(here) ? zones : [here, ...zones]).map((z) => [z, [z, z]] as const) },
            ],
            submit: tr('Schedule', 'جدولة'), save: (body) => post(`${BASE}/schedule`, body), onDone: (r) => { notice(tr('Scheduled.', 'تمت الجدولة.')); added(r.meeting); },
        });
    };
    const ways: { icon: LucideIcon; name: string; hint: string; go: () => void; off?: boolean }[] = [
        { icon: MonitorUp, name: tr('Record a meeting', 'تسجيل اجتماع'), hint: screen ? tr('Its sound and your voice, no picture', 'صوته وصوتك بدون صورة') : tr('Only in a browser on a computer', 'من متصفح على كمبيوتر فقط'), go: () => void startRecording('screen'), off: recording || !screen },
        { icon: Mic, name: tr('Voice note', 'ملاحظة صوتية'), hint: tr('Up to five minutes', 'حتى خمس دقائق'), go: () => void startRecording('mic'), off: recording },
        { icon: Upload, name: tr('Upload a recording', 'رفع تسجيل'), hint: tr('Sound or video', 'صوت أو فيديو'), go: upload },
        { icon: FileText, name: tr('Add notes', 'إضافة ملاحظات'), hint: tr('Paste or type', 'الصق أو اكتب'), go: notes },
        { icon: CalendarClock, name: tr('Schedule a meeting', 'جدولة اجتماع'), hint: tr('Day, time and place', 'اليوم والوقت والمنطقة'), go: schedule },
    ];
    return (
        <div className="space-y-5">
            {manager && (
                <Panel title={tr('Capture or plan a meeting', 'التقاط اجتماع أو التخطيط له')} sub={tr('The AI writes down what was said and takes out the tasks and the decisions.', 'يكتب الذكاء الاصطناعي ما قيل ويستخرج المهام والقرارات.')}>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                        {ways.map(({ icon: Icon, name, hint, go, off }) => (
                            <button key={name} type="button" onClick={go} disabled={off} className="flex items-center gap-3 rounded-xl border border-carbon-200 p-3.5 text-start transition-colors hover:border-carbon-400 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-carbon-200 lg:flex-col lg:items-start">
                                <Icon size={18} className="shrink-0 text-carbon-600" aria-hidden />
                                <span className="min-w-0"><span className="block text-sm font-semibold text-carbon-900">{name}</span><span className="block text-xs text-carbon-500">{hint}</span></span>
                            </button>
                        ))}
                    </div>
                </Panel>
            )}
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                <Panel className="min-w-0 lg:col-span-2" title={tr('What was said', 'ما قيل في الاجتماع')}>
                    {selected ? <Meeting key={selected.id} meeting={selected} reload={reload} /> : <p className="py-8 text-center text-body-sm text-carbon-500">{manager ? tr('No meetings yet. Capture one above.', 'لا توجد اجتماعات بعد. ابدأ بواحد من الأعلى.') : tr('No meetings yet.', 'لا توجد اجتماعات بعد.')}</p>}
                </Panel>
                <Panel title={tr('Library', 'المكتبة')} sub={tr(`The latest ${num(meetings.length)}`, `أحدث ${num(meetings.length)}`)} bodyClassName="p-2">
                    <ul className="space-y-1">
                        {meetings.map((m) => {
                            const { icon: Icon } = SOURCE[m.source] ?? SOURCE.notes;
                            const name = m.title ?? tr('Meeting', 'اجتماع');
                            return (
                                <li key={m.id} className={cn('flex items-center gap-1 rounded-xl', m.id === selected?.id ? 'bg-carbon-100' : 'hover:bg-carbon-50')}>
                                    <button type="button" onClick={() => setChosen(m.id)} aria-pressed={m.id === selected?.id} className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-start">
                                        <Icon size={16} className="shrink-0 text-carbon-500" aria-hidden />
                                        <span className="min-w-0 flex-1">
                                            <span dir="auto" className="block truncate text-sm font-medium text-carbon-900">{name}</span>
                                            <span className="block text-xs text-carbon-500">{[times.start(m), times.length(m)].filter(Boolean).join(' · ')}</span>
                                            <span className="mt-1 block"><Badge tone={statusOf(m).tone}>{say(statusOf(m).label)}</Badge></span>
                                        </span>
                                    </button>
                                    {manager && <button type="button" onClick={() => dialogs.remove(`${BASE}/${m.id}`, name, reload)} aria-label={tr(`Delete ${name}`, `حذف ${name}`)} className="me-1 grid size-9 shrink-0 place-items-center rounded-lg text-carbon-400 hover:bg-error-bg hover:text-error"><Trash2 size={15} /></button>}
                                </li>
                            );
                        })}
                    </ul>
                    <p className="px-3 pb-2 pt-3 text-pretty text-xs text-carbon-500">
                        {data.connected.includes('zoom') ? tr('Zoom recordings arrive here by themselves.', 'تسجيلات Zoom تصل هنا تلقائيًا.') : tr('Zoom is not connected. Until it is, record the meeting here or upload its file.', 'حساب Zoom غير مربوط. حتى يتم الربط، سجّل الاجتماع من هنا أو ارفع ملفه.')}{' '}
                        {data.connected.includes('google') ? tr('Google Meet recordings arrive within an hour after they are saved in Drive.', 'تسجيلات Google Meet تصل خلال ساعة من حفظها في Drive.') : tr('Google Meet is not connected either: record it here, or download its recording from Drive and upload it.', 'وGoogle Meet غير مربوط أيضًا: سجّله من هنا، أو نزّل تسجيله من Drive ثم ارفعه.')}
                    </p>
                </Panel>
            </div>
        </div>
    );
}

function Meeting({ meeting: m, reload }: { meeting: Row; reload: () => void }) {
    const { tr, say, label, num } = useWords();
    const times = useTimes();
    const manager = useIsManager();
    const { busy, run: work, notice } = useRun();
    const saved = m.outputs as Record<string, { text: string; created?: number; skipped?: number }>;
    const [open, setOpen] = useState<string | null>(() => WRITES.find((w) => saved[w.type])?.type ?? null);
    const { icon: Icon, label: source } = SOURCE[m.source] ?? SOURCE.notes;
    const status = statusOf(m);

    const write = (type: string) => void work(type, () => run('meeting_action', { meeting_id: m.id, action_type: type })).then((r) => {
        if (!r) return;
        if (r.status !== 'ok') return notice(aiNote(tr, r), false);
        setOpen(type);
        reload();
    });
    const extract = () => void work('extract', () => run('intake_meeting', { meeting_id: m.id })).then((r) => {
        if (!r) return;
        if (r.status !== 'completed') return notice(aiNote(tr, r), false);
        const [made, had] = [r.tasks_created.length, r.tasks_skipped.length];
        notice(made ? tr(`Tasks added to the board: ${num(made)}`, `مهام أُضيفت للوحة: ${num(made)}`) : had ? tr('Everything is already on the board.', 'كل البنود موجودة على اللوحة بالفعل.') : tr('No tasks were found.', 'لم توجد مهام.'));
        reload();
    });
    const again = () => void work('retry', () => post(`${BASE}/${m.id}/retry`)).then(reload);
    const heading = 'mb-1.5 text-xs font-semibold text-carbon-500';
    const recording = m.recording && manager && `${BASE}/${m.id}/recording`;
    const shown = open ? saved[open] : undefined;
    return (
        <div className="space-y-5">
            <div className="flex items-start gap-3">
                <Icon size={18} className="mt-1 shrink-0 text-carbon-500" aria-hidden />
                <div className="min-w-0 flex-1">
                    <h3 dir="auto" className="text-body font-semibold text-carbon-900 [overflow-wrap:anywhere]">{m.title ?? tr('Meeting', 'اجتماع')}</h3>
                    <p className="text-xs text-carbon-500">{[m.source === 'integration' ? label(PROVIDER, m.provider) : say(source[1]), m.host, times.start(m), times.length(m)].filter(Boolean).join(' · ')}</p>
                </div>
                <Badge tone={status.tone}>{say(status.label)}</Badge>
            </div>
            {m.status === 'scheduled' ? (
                <div className="rounded-xl bg-carbon-50 p-4 text-body-sm text-carbon-700">
                    <p className="font-medium">{[times.start(m), times.end(m)].filter(Boolean).join(' – ') || tr('No time yet', 'بلا موعد بعد')}</p>
                    {m.timezone && <p className="text-xs text-carbon-500">{m.timezone}</p>}
                    <p className="mt-2 text-pretty text-xs text-carbon-500">{tr('Record it when it happens, or add notes afterwards, to get its tasks.', 'سجّله وقت حدوثه أو أضف ملاحظات بعده لاستخراج مهامه.')}</p>
                </div>
            ) : working(m) ? (
                <div role="status" className="flex flex-col items-center gap-2 rounded-xl bg-carbon-50 px-4 py-10 text-center text-body-sm text-carbon-600">
                    <Loader2 size={20} className="animate-spin" />
                    {m.error === 'deferred_quota' ? tr('The AI allowance is used up for now. This is read as soon as there is some again.', 'انتهى رصيد الذكاء الاصطناعي حاليًا. سيُقرأ هذا الاجتماع فور توفر رصيد.') : tr('Writing down what was said. A long meeting takes a few minutes.', 'جارٍ كتابة ما قيل. الاجتماع الطويل يستغرق بضع دقائق.')}
                </div>
            ) : m.status === 'failed' ? (
                <div className="flex flex-col items-center gap-3 rounded-xl bg-carbon-50 px-4 py-8 text-center text-body-sm text-carbon-700">
                    <TriangleAlert size={20} className="text-error" aria-hidden />
                    <p className="text-pretty">{WHY.some(([key]) => key === m.error) ? label(WHY, m.error) : tr('This meeting could not be read.', 'تعذرت قراءة هذا الاجتماع.')}</p>
                    {recording && <audio src={recording} controls preload="none" className="w-full max-w-md" />}
                    {manager && m.retryable ? <Button size="sm" variant="secondary" loading={busy === 'retry'} onClick={again}><RotateCcw size={14} />{tr('Try again', 'إعادة المحاولة')}</Button> : <p className="text-xs text-carbon-500">{tr('Capture it again, or add notes.', 'سجّله مرة أخرى أو أضف ملاحظات.')}</p>}
                    {recording && <a href={recording} download className="inline-flex items-center gap-1.5 text-xs font-medium text-carbon-600 hover:text-carbon-900"><Download size={13} />{tr('Download the recording', 'تنزيل التسجيل')}</a>}
                </div>
            ) : (
                <>
                    <div>
                        <h4 className={heading}>{tr('Summary', 'الملخص')}</h4>
                        <p dir="auto" className="whitespace-pre-line text-body-sm leading-relaxed text-carbon-800 [overflow-wrap:anywhere]">{m.summary || tr('No summary yet.', 'لا يوجد ملخص بعد.')}</p>
                        {m.extracted && <p className="mt-2 text-xs text-carbon-500">{tr(`Tasks: ${num(m.tasks)}`, `المهام: ${num(m.tasks)}`)} · <Link href="/time#tasks" className="font-medium text-carbon-700 underline underline-offset-2 hover:text-carbon-900">{tr('Open the board', 'فتح اللوحة')}</Link></p>}
                    </div>
                    {m.decisions.length > 0 && <div><h4 className={heading}>{tr('Decisions', 'القرارات')}</h4><ul className="list-disc space-y-1 ps-5 text-body-sm text-carbon-800">{m.decisions.map((d: string, i: number) => <li key={i} dir="auto" className="[overflow-wrap:anywhere]">{d}</li>)}</ul></div>}
                    {m.transcript && <div><h4 className={heading}>{tr('Transcript', 'نص الاجتماع')}</h4><p dir="auto" tabIndex={0} className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl border border-carbon-200 px-4 py-3 text-xs leading-relaxed text-carbon-600 [overflow-wrap:anywhere]">{m.transcript}</p></div>}
                    {m.transcript && (manager || Object.keys(saved).length > 0) && (
                        <div>
                            <h4 className={heading}>{tr('Ask the AI', 'اطلب من الذكاء الاصطناعي')}</h4>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                {/* What was written once is only opened: writing it again is a separate choice, because it costs. */}
                                {WRITES.filter((w) => manager || saved[w.type]).map(({ type, icon: Mark, label: name }) => (
                                    <button key={type} type="button" disabled={Boolean(busy)} aria-pressed={open === type} onClick={() => (saved[type] ? setOpen(type) : write(type))} className={cn('flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-start text-sm text-carbon-800 hover:border-carbon-400 disabled:opacity-60', open === type && saved[type] ? 'border-carbon-900' : 'border-carbon-200')}>
                                        {busy === type ? <Loader2 size={15} className="shrink-0 animate-spin text-carbon-500" /> : <Mark size={15} className="shrink-0 text-carbon-500" aria-hidden />}
                                        <span className="min-w-0 flex-1">{say(name)}</span>
                                        {saved[type] && <Check size={14} className="shrink-0 text-success" aria-label={tr('Saved', 'محفوظ')} />}
                                    </button>
                                ))}
                            </div>
                            {open && shown && (
                                <div className="mt-3 rounded-xl border border-carbon-200 px-4 py-3">
                                    <p dir="auto" className="max-h-96 overflow-y-auto whitespace-pre-wrap text-body-sm leading-relaxed text-carbon-800 [overflow-wrap:anywhere]">{shown.text === 'No new tasks found.' ? tr(shown.text, 'لا توجد مهام جديدة.') : shown.text.replaceAll('(already on the board)', tr('(already on the board)', '(موجودة على اللوحة)'))}</p>
                                    {manager && <Button size="sm" variant="ghost" className="mt-2" loading={busy === open} disabled={Boolean(busy)} onClick={() => write(open)}><RotateCcw size={13} />{open === 'generate_tasks' ? tr('Look for new tasks', 'البحث عن مهام جديدة') : tr('Write it again', 'كتابته من جديد')}</Button>}
                                </div>
                            )}
                        </div>
                    )}
                    {manager && m.transcript && !m.extracted && <Button loading={busy === 'extract'} disabled={Boolean(busy)} onClick={extract}><ListChecks size={15} />{tr('Take out tasks and decisions', 'استخراج المهام والقرارات')}</Button>}
                </>
            )}
        </div>
    );
}
