'use client';

import { askFirst } from '@components/UI/Ask';
import { Select, TextArea } from '@components/Controls';
import { Mail, Plus, Send, Sparkles, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Back, Badge, Empty, FieldBox, inputClass, Loading, Option, patch, post, Records, Row, Tone, useApi, useDialogs, useIsAdmin, useRun, useWords, Words } from '../kit';
import { CONTACT_STATUS, SOURCES } from '../shared';
import { fieldErrors } from '../messages';
import { ReadyPrompts } from '../ready';

const STATUS: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['scheduled', ['Scheduled', 'مجدولة']], ['sending', ['Sending', 'جارٍ الإرسال']], ['sent', ['Sent', 'أُرسلت']], ['stopped', ['Stopped', 'أُوقفت']]];
const TONE: Record<string, Tone> = { draft: 'neutral', scheduled: 'info', sending: 'warn', sent: 'good', stopped: 'bad' };
const LANGUAGES: readonly Option[] = [['ar', ['Arabic', 'العربية']], ['en', ['English', 'الإنجليزية']]];
/** Who it goes to: everybody in Sales narrowed down by hand, a group of customers, or one address. */
const GROUPS: readonly Option[] = [['all', ['All customers', 'كل العملاء']], ['active', ['Active customers (last 30 days)', 'العملاء النشطون (آخر 30 يومًا)']], ['new', ['New customers (last 30 days)', 'العملاء الجدد (آخر 30 يومًا)']], ['vip', ['VIP customers', 'كبار العملاء']]];
const READY: readonly { name: Words; subject: Words; body: Words }[] = [
    { name: ['Weekly newsletter', 'نشرة أسبوعية'], subject: ['This week at [your business]', 'جديدنا هذا الأسبوع في [اسم نشاطك]'], body: ['Hi {{name}},\n\nHere is what is new this week:\n\n- [First piece of news]\n- [Second piece of news]\n- [Third piece of news]\n\nReply to this email if you have a question. We read every one.', 'مرحبًا {{name}}،\n\nإليك جديدنا هذا الأسبوع:\n\n- [الخبر الأول]\n- [الخبر الثاني]\n- [الخبر الثالث]\n\nإذا كان لديك سؤال فرد على هذه الرسالة. نحن نقرأ كل الردود.'] },
    { name: ['Flash sale', 'عرض سريع'], subject: ['[Discount] off until [day]', 'خصم [النسبة] حتى [اليوم]'], body: ['Hi {{name}},\n\nUntil [day] you get [discount] off [what is on sale].\n\nUse the code [CODE] when you order.\n\n[Shop now](https://example.com)', 'مرحبًا {{name}}،\n\nحتى يوم [اليوم] لك خصم [النسبة] على [ما يشمله العرض].\n\nاستخدم الكود [الكود] عند الطلب.\n\n[تسوق الآن](https://example.com)'] },
    { name: ['Welcome', 'ترحيب'], subject: ['Welcome to [your business]', 'أهلًا بك في [اسم نشاطك]'], body: ['Hi {{name}},\n\nThank you for choosing us. Here is how to start:\n\n1. [First step]\n2. [Second step]\n3. [Third step]\n\nIf anything is unclear, reply to this email.', 'مرحبًا {{name}}،\n\nشكرًا لاختيارك لنا. هكذا تبدأ:\n\n1. [الخطوة الأولى]\n2. [الخطوة الثانية]\n3. [الخطوة الثالثة]\n\nإذا كان هناك شيء غير واضح فرد على هذه الرسالة.'] },
    { name: ['New product', 'منتج جديد'], subject: ['New: [product]', 'جديدنا: [المنتج]'], body: ['Hi {{name}},\n\n[Product] is here. [What it does for the customer, in one sentence.]\n\nIt costs [price] and is ready to order.\n\n[See it](https://example.com)', 'مرحبًا {{name}}،\n\nوصل [المنتج]. [فائدته للعميل في جملة واحدة.]\n\nسعره [السعر] ويمكنك طلبه الآن.\n\n[شاهده](https://example.com)'] },
    { name: ['We miss you', 'اشتقنا إليك'], subject: ['It has been a while, {{name}}', 'مر وقت طويل يا {{name}}'], body: ['Hi {{name}},\n\nWe have not seen you for a while. Since your last visit we added [what is new].\n\nCome back before [day] and get [offer].\n\n[Have a look](https://example.com)', 'مرحبًا {{name}}،\n\nلم نرك منذ فترة. منذ زيارتك الأخيرة أضفنا [الجديد].\n\nعد إلينا قبل [اليوم] واحصل على [العرض].\n\n[ألق نظرة](https://example.com)'] },
    { name: ['Order confirmation', 'تأكيد طلب'], subject: ['We have your order [number]', 'استلمنا طلبك رقم [الرقم]'], body: ['Hi {{name}},\n\nWe have your order [number] and are getting it ready.\n\nTotal: [amount]\nIt should arrive by: [day]\n\nReply to this email if you want to change something.', 'مرحبًا {{name}}،\n\nاستلمنا طلبك رقم [الرقم] ونحن نجهزه الآن.\n\nالإجمالي: [المبلغ]\nموعد الوصول المتوقع: [اليوم]\n\nإذا أردت تغيير شيء فرد على هذه الرسالة.'] },
];
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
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

function AudiencePanel({ value, onChange, campaigns, segments }: { value: Row; onChange: (v: Row) => void; campaigns: Row[]; segments: Record<string, number> }) {
    const { tr, num, say } = useWords();
    const kind = value.to_email !== undefined && value.to_email !== null ? 'one' : (value.segment ?? '');
    const pick = (to: string) => onChange(to === 'one' ? { to_email: '' } : to ? { segment: to } : {});
    const [found, setFound] = useState<Row | null>(null);
    const asked = JSON.stringify(value);
    useEffect(() => {
        let live = true;
        const wait = setTimeout(() => void (kind === 'one' && !ADDRESS.test(value.to_email) ? Promise.resolve({ count: 0, left: { no_email: 0, stopped: 0, repeated: 0 } }) : post('/api/marketing/email/audience', JSON.parse(asked))).then((r) => live && setFound(r), () => live && setFound(null)), 300);
        return () => { live = false; clearTimeout(wait); };
    }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
    const left = found?.left ?? {};
    return (
        <Panel title={tr('Who gets it', 'من يستلمها')} sub={tr('From your customers in Sales. Nothing chosen means everyone.', 'من عملائك في المبيعات. عدم الاختيار يعني الجميع.')}>
            <div className="space-y-5">
                <label className="block space-y-1.5 text-sm font-medium text-carbon-800">{tr('Send to', 'إرسال إلى')}
                    <Select aria-label={tr('Send to', 'إرسال إلى')} value={kind} onChange={(e) => pick(e.target.value)} className={cn(inputClass, 'h-10 font-normal')}>
                        <option value="">{tr('Everyone in Sales, or some of them', 'كل من في المبيعات أو بعضهم')}</option>
                        {GROUPS.map(([v, text]) => <option key={v} value={v}>{say(text)} ({num(segments[v] ?? 0)})</option>)}
                        <option value="one">{tr('One email address', 'عنوان بريد واحد')}</option>
                    </Select>
                </label>
                {kind === 'one' && (
                    <div className="grid gap-4 sm:grid-cols-2">
                        <FieldBox field={{ name: 'to_email', label: ['Email address', 'عنوان البريد'], type: 'email', required: true }} value={value.to_email ?? ''} onChange={(to_email) => onChange({ ...value, to_email: String(to_email ?? '') })} />
                        <FieldBox field={{ name: 'to_name', label: ['Their name', 'اسم المستلم'] }} value={value.to_name ?? ''} onChange={(to_name) => onChange({ ...value, to_name })} />
                    </div>
                )}
                {kind === '' && <>
                <Choices title={tr('Status', 'الحالة')} options={CONTACT_STATUS} value={value.status ?? []} onChange={(status) => onChange({ ...value, status })} />
                <Choices title={tr('Where they came from', 'مصدرهم')} options={SOURCES} value={value.source ?? []} onChange={(source) => onChange({ ...value, source })} />
                {campaigns.length > 0 && (
                    <label className="block space-y-1.5 text-sm font-medium text-carbon-800">{tr('Came through a campaign', 'جاؤوا من حملة')}
                        <Select value={value.campaign_id ?? ''} onChange={(e) => onChange({ ...value, campaign_id: e.target.value || null })} className={cn(inputClass, 'h-10 font-normal')}><option value="">{tr('Any', 'أي حملة')}</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
                    </label>
                )}
                </>}
                <div role="status" className="rounded-xl bg-carbon-50 p-4 text-body-sm">
                    <p className="font-semibold">{found ? tr(`${num(found.count)} ${found.count === 1 ? 'person' : 'people'} will get it`, `سيستلمها ${num(found.count)} شخص`) : tr('Counting…', 'جارٍ العد…')}</p>
                    {found && (left.no_email > 0 || left.stopped > 0 || left.repeated > 0) && <p className="mt-1 text-xs text-carbon-500">{tr(`Left out: ${num(left.no_email)} without an email, ${num(left.stopped)} unsubscribed, ${num(left.repeated)} repeated.`, `مستبعدون: ${num(left.no_email)} بلا بريد، ${num(left.stopped)} ألغوا الاشتراك، ${num(left.repeated)} مكرر.`)}</p>}
                </div>
            </div>
        </Panel>
    );
}

function Editor({ email, campaigns, ready, segments, onBack, onSaved }: { email: Row | null; campaigns: Row[]; ready: boolean; segments: Record<string, number>; onBack: () => void; onSaved: (id: string) => void }) {
    const { tr, say, lang } = useWords();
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

    // Without the address it would go to everybody.
    const nobody = form.audience?.to_email !== undefined && form.audience.to_email !== null && !ADDRESS.test(form.audience.to_email);
    const incomplete = nobody || !form.subject.trim() || !form.body.trim();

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
                    <Panel title={tr('Start from a ready email', 'ابدأ من رسالة جاهزة')} sub={tr('Change what is between the brackets.', 'غيّر ما بين الأقواس.')}>
                        <div className="flex flex-wrap gap-2">{READY.map((t) => (
                            <Button key={t.name[0]} type="button" size="sm" variant="secondary" onClick={() => {
                                const use = () => set({ subject: t.subject[form.language === 'ar' ? 1 : 0], body: t.body[form.language === 'ar' ? 1 : 0], name: form.name && !READY.some((r) => (r.name as readonly string[]).includes(form.name)) ? form.name : say(t.name) });
                                if (form.body.trim()) dialogs.confirm(say(t.name), tr('This replaces what is written now.', 'سيحل هذا محل المكتوب الآن.'), tr('Replace', 'استبدال'), async () => use(), () => undefined); else use();
                            }}>{say(t.name)}</Button>
                        ))}</div>
                    </Panel>
                    <Panel title={tr('Write it with AI', 'اكتبها بالذكاء الاصطناعي')}>
                        <div className="space-y-3">
                            <ReadyPrompts feature="marketing" onPick={setBrief} />
                            <TextArea dir="auto" rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} aria-label={tr('What is the email about?', 'عمّ تتحدث الرسالة؟')} placeholder={tr('What is the email about? For example: we open on Fridays from next week.', 'عمّ تتحدث الرسالة؟ مثال: سنعمل أيام الجمعة ابتداءً من الأسبوع القادم.')} className={cn(inputClass, 'py-2')} />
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
                    <AudiencePanel value={form.audience ?? {}} onChange={(audience) => set({ audience })} campaigns={campaigns} segments={segments} />
                </div>
                <div className="space-y-5 xl:sticky xl:top-32 xl:self-start">
                    <Panel title={tr('Preview', 'معاينة')} bodyClassName="p-0"><iframe title={tr('Preview of the email', 'معاينة الرسالة')} sandbox="" srcDoc={html} className="h-[520px] w-full rounded-b-2xl bg-white" /></Panel>
                </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
                {!ready && <p className="me-auto max-w-md text-pretty text-xs text-carbon-500">{tr('Sending opens once your mail server is added in Settings. Until then your drafts are kept here.', 'يُتاح الإرسال بعد إضافة خادم بريدك من الإعدادات. وحتى ذلك الحين تُحفظ مسوداتك هنا.')}</p>}
                <Button variant="secondary" loading={busy === 'save'} disabled={incomplete} onClick={() => void save().then((r) => r && onSaved(r.id))}>{tr('Save draft', 'حفظ المسودة')}</Button>
                <Button variant="secondary" loading={busy === 'test'} disabled={!ready || incomplete} onClick={test}>{tr('Send me a test', 'أرسل لي نسخة تجريبية')}</Button>
                <Button disabled={!ready || incomplete} onClick={send}><Send size={16} />{tr('Send', 'إرسال')}</Button>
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
                {moving && <Button variant="secondary" loading={busy === 'stop'} onClick={() => void askFirst({ title: tr('Stop this email?', 'إيقاف هذه الرسالة؟'), text: tr('Whoever did not get it yet will not get it. What already left cannot be taken back.', 'من لم تصله بعد لن تصله، وما خرج بالفعل لا يمكن سحبه.'), action: tr('Stop sending', 'إيقاف الإرسال') }).then((yes) => (yes ? run('stop', () => post(`/api/marketing/email/${id}/stop`)).then((r) => r && (r.status === 'draft' ? onBack() : reload())) : undefined))}><Square size={14} />{tr('Stop', 'إيقاف')}</Button>}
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
    if (open === 'new' || (open && open.status === 'draft')) return <Editor key={open === 'new' ? 'new' : open.id} email={open === 'new' ? null : open} campaigns={campaigns} ready={status.ready} segments={status.segments ?? {}} onBack={back} onSaved={back} />;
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
