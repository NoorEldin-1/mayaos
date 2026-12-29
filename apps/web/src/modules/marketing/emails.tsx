'use client';

import { Mail, Plus, Send, Sparkles, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Back, Badge, Empty, FieldBox, inputClass, Loading, Option, patch, post, Records, Row, Tone, useApi, useDialogs, useIsAdmin, useRun, useWords } from '../kit';
import { CONTACT_STATUS, SOURCES } from '../shared';
import { fieldErrors } from '../messages';
import { ReadyPrompts } from '../ready';

const STATUS: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['scheduled', ['Scheduled', 'مجدولة']], ['sending', ['Sending', 'جارٍ الإرسال']], ['sent', ['Sent', 'أُرسلت']], ['stopped', ['Stopped', 'أُوقفت']]];
const TONE: Record<string, Tone> = { draft: 'neutral', scheduled: 'info', sending: 'warn', sent: 'good', stopped: 'bad' };
const LANGUAGES: readonly Option[] = [['ar', ['Arabic', 'العربية']], ['en', ['English', 'الإنجليزية']]];
const EMPTY = { name: '', subject: '', preview: '', body: '', campaign_id: '', audience: {} };

function Choices({ title, options, value, onChange }: { title: string; options: readonly Option[]; value: string[]; onChange: (v: string[]) => void }) {
    const { say } = useWords();
    return (
        <fieldset><legend className="mb-2 text-sm font-medium text-carbon-800">{title}</legend>
            <div className="flex flex-wrap gap-2">{options.map(([v, text]) => {
                const on = value.includes(v);
                return <button key={v} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== v) : [...value, v])} className={cn('rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30', on ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 text-carbon-600 hover:border-carbon-300')}>{say(text)}</button>;
            })}</div>
        </fieldset>
    );
}

function AudiencePanel({ value, onChange, campaigns }: { value: Row; onChange: (v: Row) => void; campaigns: Row[] }) {
    const { tr, num } = useWords();
    const [found, setFound] = useState<Row | null>(null);
    const asked = JSON.stringify(value);
    useEffect(() => {
        let live = true;
        const wait = setTimeout(() => void post('/api/marketing/email/audience', JSON.parse(asked)).then((r) => live && setFound(r), () => live && setFound(null)), 300);
        return () => { live = false; clearTimeout(wait); };
    }, [asked]);
    const left = found?.left ?? {};
    return (
        <Panel title={tr('Who gets it', 'من يستلمها')} sub={tr('From your customers in Sales. Nothing chosen means everyone.', 'من عملائك في المبيعات. عدم الاختيار يعني الجميع.')}>
            <div className="space-y-5">
                <Choices title={tr('Status', 'الحالة')} options={CONTACT_STATUS} value={value.status ?? []} onChange={(status) => onChange({ ...value, status })} />
                <Choices title={tr('Where they came from', 'مصدرهم')} options={SOURCES} value={value.source ?? []} onChange={(source) => onChange({ ...value, source })} />
                {campaigns.length > 0 && (
                    <label className="block space-y-1.5 text-sm font-medium text-carbon-800">{tr('Came through a campaign', 'جاؤوا من حملة')}
                        <select value={value.campaign_id ?? ''} onChange={(e) => onChange({ ...value, campaign_id: e.target.value || null })} className={cn(inputClass, 'h-10 font-normal')}><option value="">{tr('Any', 'أي حملة')}</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                    </label>
                )}
                <div role="status" className="rounded-xl bg-carbon-50 p-4 text-body-sm">
                    <p className="font-semibold">{found ? tr(`${num(found.count)} people will get it`, `سيستلمها ${num(found.count)} شخص`) : tr('Counting…', 'جارٍ العد…')}</p>
                    {found && (left.no_email > 0 || left.stopped > 0 || left.repeated > 0) && <p className="mt-1 text-xs text-carbon-500">{tr(`Left out: ${num(left.no_email)} without an email, ${num(left.stopped)} unsubscribed, ${num(left.repeated)} repeated.`, `مستبعدون: ${num(left.no_email)} بلا بريد، ${num(left.stopped)} ألغوا الاشتراك، ${num(left.repeated)} مكرر.`)}</p>}
                </div>
            </div>
        </Panel>
    );
}

function Editor({ email, campaigns, ready, onBack, onSaved }: { email: Row | null; campaigns: Row[]; ready: boolean; onBack: () => void; onSaved: (id: string) => void }) {
    const { tr, lang } = useWords();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const [form, setForm] = useState<Row>(() => ({ ...EMPTY, language: lang, ...Object.fromEntries(Object.entries(email ?? {}).map(([k, v]) => [k, v ?? (EMPTY as Row)[k] ?? ''])) }));
    const [saved, setSaved] = useState<string | null>(email ? JSON.stringify(form) : null);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [html, setHtml] = useState('');
    const [brief, setBrief] = useState('');
    const set = (part: Row) => setForm((f) => ({ ...f, ...part }));
    const shown = JSON.stringify({ subject: form.subject, preview: form.preview, body: form.body, language: form.language });
    useEffect(() => {
        let live = true;
        const wait = setTimeout(() => void post('/api/marketing/email/preview', JSON.parse(shown)).then((r) => live && setHtml(r.html), () => undefined), 400);
        return () => { live = false; clearTimeout(wait); };
    }, [shown]);

    const save = async (): Promise<Row | undefined> => {
        setErrors({});
        const body = { name: form.name || form.subject, subject: form.subject, preview: form.preview || null, body: form.body, language: form.language, campaign_id: form.campaign_id || null, audience: form.audience ?? {} };
        return run('save', async () => {
            try {
                const row = email ? await patch(`/api/records/emails/${email.id}`, body) : await post('/api/records/emails', body);
                setSaved(JSON.stringify(form));
                return row;
            } catch (e) {
                setErrors(fieldErrors(e, lang));
                throw e;
            }
        });
    };
    const then = async (work: (id: string) => Promise<unknown>) => {
        const row = email && saved === JSON.stringify(form) ? email : await save();
        if (row) await work(row.id);
    };
    const test = () => void then(async (id) => { await run('test', () => post(`/api/marketing/email/${id}/test`), tr('A test is on its way to your own email', 'أُرسلت نسخة تجريبية إلى بريدك')); if (!email) onSaved(id); });
    const send = () => void then(async (id) => dialogs.form(tr('Send the email', 'إرسال الرسالة'), {
        fields: [{ name: 'at', label: ['Send at', 'موعد الإرسال'], type: 'moment', hint: ['Leave it empty to send now.', 'اتركه فارغًا للإرسال الآن.'] }], submit: tr('Send', 'إرسال'),
        save: (body) => post(`/api/marketing/email/${id}/send`, body), onDone: () => onSaved(id),
    }));
    const write = () => void run('write', () => post('/api/marketing/email/write', { brief, language: form.language })).then((r) => r && set({ subject: r.subject, preview: r.preview, body: r.body, name: form.name || r.subject }));

    return (
        <div className="space-y-5">
            <Back onClick={onBack} />
            <div className="grid gap-5 xl:grid-cols-2 [&>*]:min-w-0">
                <div className="space-y-5">
                    <Panel title={tr('Write it with AI', 'اكتبها بالذكاء الاصطناعي')}>
                        <div className="space-y-3">
                            <ReadyPrompts feature="marketing" onPick={setBrief} />
                            <textarea dir="auto" rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} aria-label={tr('What is the email about?', 'عمّ تتحدث الرسالة؟')} placeholder={tr('What is the email about? For example: we open on Fridays from next week.', 'عمّ تتحدث الرسالة؟ مثال: سنعمل أيام الجمعة ابتداءً من الأسبوع القادم.')} className={cn(inputClass, 'py-2')} />
                            <Button variant="secondary" size="sm" loading={busy === 'write'} disabled={brief.trim().length < 3} onClick={write}><Sparkles size={14} />{tr('Write a draft', 'كتابة مسودة')}</Button>
                        </div>
                    </Panel>
                    <Panel title={tr('The email', 'الرسالة')}>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <FieldBox field={{ name: 'name', label: ['Name (only you see it)', 'الاسم (يظهر لك فقط)'], half: true }} value={form.name} onChange={(name) => set({ name })} error={errors.name} />
                            <FieldBox field={{ name: 'language', label: ['Language', 'اللغة'], type: 'select', options: LANGUAGES, half: true }} value={form.language} onChange={(language) => set({ language })} error={errors.language} />
                            <FieldBox field={{ name: 'subject', label: ['Subject', 'العنوان'], required: true }} value={form.subject} onChange={(subject) => set({ subject })} error={errors.subject} />
                            <FieldBox field={{ name: 'preview', label: ['Line shown after the subject', 'السطر الظاهر بعد العنوان'] }} value={form.preview} onChange={(preview) => set({ preview })} error={errors.preview} />
                            <FieldBox field={{ name: 'body', label: ['Text', 'النص'], type: 'textarea', rows: 12, required: true, hint: ['{{name}} becomes the first name. [Words](https://address) alone on a line becomes a button.', '{{name}} تتحول إلى الاسم الأول. و[كلمات](https://address) في سطر وحدها تتحول إلى زر.'] }} value={form.body} onChange={(body) => set({ body })} error={errors.body} />
                            {campaigns.length > 0 && <FieldBox field={{ name: 'campaign_id', label: ['Part of campaign', 'ضمن حملة'], type: 'select', options: [['', ['None', 'بدون']], ...campaigns.map((c) => [c.id, [c.name, c.name]] as Option)] }} value={form.campaign_id} onChange={(campaign_id) => set({ campaign_id })} />}
                        </div>
                    </Panel>
                    <AudiencePanel value={form.audience ?? {}} onChange={(audience) => set({ audience })} campaigns={campaigns} />
                </div>
                <div className="space-y-5 xl:sticky xl:top-32 xl:self-start">
                    <Panel title={tr('Preview', 'معاينة')} bodyClassName="p-0"><iframe title={tr('Preview of the email', 'معاينة الرسالة')} sandbox="" srcDoc={html} className="h-[520px] w-full rounded-b-2xl bg-white" /></Panel>
                </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
                {!ready && <p className="me-auto max-w-md text-pretty text-xs text-carbon-500">{tr('Sending opens once your mail server is added in Settings. Until then your drafts are kept here.', 'يُتاح الإرسال بعد إضافة خادم بريدك من الإعدادات. وحتى ذلك الحين تُحفظ مسوداتك هنا.')}</p>}
                <Button variant="secondary" loading={busy === 'save'} disabled={!form.subject.trim() || !form.body.trim()} onClick={() => void save().then((r) => r && onSaved(r.id))}>{tr('Save draft', 'حفظ المسودة')}</Button>
                <Button variant="secondary" loading={busy === 'test'} disabled={!ready || !form.subject.trim() || !form.body.trim()} onClick={test}>{tr('Send me a test', 'أرسل لي نسخة تجريبية')}</Button>
                <Button disabled={!ready || !form.subject.trim() || !form.body.trim()} onClick={send}><Send size={16} />{tr('Send', 'إرسال')}</Button>
            </div>
        </div>
    );
}

function Results({ id, onBack }: { id: string; onBack: () => void }) {
    const { tr, num, label, moment } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/marketing/email/${id}`);
    const { busy, run } = useRun();
    const moving = ['scheduled', 'sending'].includes(data?.status);
    useEffect(() => {
        if (!moving) return;
        const timer = setInterval(reload, 5000);
        return () => clearInterval(timer);
    }, [moving, reload]);
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const { counts } = data;
    return (
        <div className="space-y-5">
            <Back onClick={onBack} />
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><h2 dir="auto" className="text-xl font-bold">{data.name}</h2><p className="mt-1 flex flex-wrap items-center gap-2 text-body-sm text-carbon-500"><Badge tone={TONE[data.status]}>{label(STATUS, data.status)}</Badge><span>{moment(data.finished_at ?? data.started_at ?? data.scheduled_at)}</span></p></div>
                {moving && <Button variant="secondary" loading={busy === 'stop'} onClick={() => void run('stop', () => post(`/api/marketing/email/${id}/stop`)).then((r) => r && (r.status === 'draft' ? onBack() : reload()))}><Square size={14} />{tr('Stop', 'إيقاف')}</Button>}
            </div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard accent="neutral" label={tr('Sent', 'أُرسلت')} value={num(counts.sent)} hint={counts.waiting ? tr(`${num(counts.waiting)} waiting`, `${num(counts.waiting)} في الانتظار`) : undefined} />
                <KpiCard accent="neutral" label={tr('Clicked a link', 'نقروا رابطًا')} value={num(counts.clicked)} hint={counts.sent ? `${num((counts.clicked / counts.sent) * 100, 1)}%` : undefined} />
                <KpiCard accent="neutral" label={tr('Unsubscribed', 'ألغوا الاشتراك')} value={num(counts.stopped)} />
                <KpiCard accent="neutral" label={tr('Not delivered', 'لم تصل')} value={num(counts.failed)} />
            </div>
            {data.problems.length > 0 && <Panel title={tr('Not delivered', 'لم تصل')}><ul className="space-y-2 text-body-sm">{data.problems.map((p: Row) => <li key={p.id}><bdi>{p.email}</bdi> <span dir="auto" className="text-xs text-carbon-500">{p.error}</span></li>)}</ul></Panel>}
            <Panel title={tr('The email', 'الرسالة')}><p dir="auto" className="font-semibold">{data.subject}</p><p dir="auto" className="mt-3 whitespace-pre-line text-body-sm text-carbon-700">{data.body}</p></Panel>
        </div>
    );
}

export default function Emails() {
    const { tr, num, moment, label } = useWords();
    const admin = useIsAdmin();
    const [open, setOpen] = useState<Row | 'new' | null>(null);
    const { data: status, error, reload } = useApi<Row>(admin ? '/api/marketing/email/status' : null);
    const campaigns = (useApi<Row>(admin ? '/api/records/campaigns?all=1' : null).data?.data ?? []) as Row[];
    if (!admin) return <Empty icon={<Mail size={20} />} text={tr('Only admins of this workspace can send emails to customers.', 'إرسال الرسائل للعملاء متاح لمديري مساحة العمل فقط.')} />;
    if (!status) return <Loading error={error} reload={reload} />;
    const back = () => { setOpen(null); reload(); };
    if (open === 'new' || (open && open.status === 'draft')) return <Editor key={open === 'new' ? 'new' : open.id} email={open === 'new' ? null : open} campaigns={campaigns} ready={status.ready} onBack={back} onSaved={back} />;
    if (open) return <Results id={open.id} onBack={back} />;
    return (
        <div className="space-y-5">
            {!status.ready && <p role="note" className="rounded-xl border border-warning-border bg-warning-bg px-4 py-3 text-body-sm">{tr('Email sending is not set up yet. You can write emails and choose who gets them; the send button opens as soon as it is set up.', 'إرسال البريد غير مُعد بعد. يمكنك كتابة الرسائل واختيار من يستلمها، ويُفتح زر الإرسال فور إعداده.')} <Link href="/settings#email" className="font-medium underline underline-offset-2">{tr('Add your mail server', 'أضف خادم بريدك')}</Link></p>}
            {status.ready && !status.has_address && <p role="note" className="rounded-xl border border-carbon-200 bg-card px-4 py-3 text-body-sm text-carbon-600">{tr('Many countries want the address of the business in every marketing email. Add it in Google Scoring, under business details.', 'تشترط دول كثيرة ذكر عنوان النشاط في كل رسالة تسويقية. أضفه من تقييم جوجل ضمن بيانات النشاط.')}</p>}
            <div className="grid grid-cols-2 gap-3">
                <KpiCard accent="neutral" label={tr('Customers you can write to', 'عملاء يمكن مراسلتهم')} value={num(status.reachable)} />
                <KpiCard accent="neutral" label={tr('Unsubscribed', 'ألغوا الاشتراك')} value={num(status.stopped)} hint={tr('They never get another email from you.', 'لن تصلهم رسائل أخرى منك.')} />
            </div>
            <Records
                resource="emails" fields={[]} onOpen={setOpen}
                empty={['No emails yet. Write the first one to your customers.', 'لا توجد رسائل بعد. اكتب أول رسالة لعملائك.']}
                toolbar={() => <Button onClick={() => setOpen('new')}><Plus size={16} />{tr('New email', 'رسالة جديدة')}</Button>}
                filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATUS }]} canDelete={(r) => !['scheduled', 'sending'].includes(r.status)} onChanged={reload}
                columns={[
                    { key: 'name', label: ['Name', 'الاسم'] }, { key: 'subject', label: ['Subject', 'العنوان'] },
                    { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={TONE[r.status]}>{label(STATUS, r.status)}</Badge> },
                    { key: 'at', label: ['Date', 'التاريخ'], render: (r) => moment(r.finished_at ?? r.scheduled_at ?? r.created_at) },
                ]}
            />
        </div>
    );
}
