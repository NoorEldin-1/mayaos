'use client';

import axios from 'axios';
import { ArrowDown, ArrowUp, Pencil, Play, Plus, RotateCw, Trash2, Workflow } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Back, Badge, Empty, inputClass, Loading, Option, Picker, post, Row, Section, Tone, useApi, useDialogs, useIsAdmin, useRun, useWords, Words } from './kit';
import { messageOf } from './messages';

const TRIGGERS: readonly Option[] = [
    ['message.received', ['A customer writes in the inbox', 'عميل كتب في صندوق الوارد']], ['lead.created', ['A new lead arrives', 'وصل عميل محتمل جديد']], ['deal.won', ['A deal is won', 'كُسبت صفقة']], ['ticket.created', ['A support ticket is opened', 'فُتحت تذكرة دعم']],
    ['order.confirmed', ['An order is confirmed', 'تأكد طلب']], ['stock.low', ['A product runs low', 'انخفض مخزون منتج']], ['invoice.overdue', ['An invoice becomes overdue', 'تأخر سداد فاتورة']], ['contract.ending', ['A contract is about to end', 'اقترب انتهاء عقد']],
    ['review.negative', ['A negative review arrives', 'وصل رأي سلبي']], ['schedule', ['At a set time', 'في وقت محدد']], ['manual', ['Only when I press Run', 'عندما أضغط تشغيل فقط']],
];
const STEPS: readonly Option[] = [
    ['ai_text', ['Write a text with AI', 'كتابة نص بالذكاء الاصطناعي']], ['ai_image', ['Make a picture with AI', 'إنشاء صورة بالذكاء الاصطناعي']], ['post', ['Create a post', 'إنشاء منشور']], ['reply', ['Reply to the customer', 'الرد على العميل']], ['label', ['Label the conversation', 'وضع تصنيف للمحادثة']],
    ['task', ['Create a task', 'إنشاء مهمة']], ['contact', ['Save as a contact', 'حفظ كعميل']], ['ticket', ['Open a ticket', 'فتح تذكرة']], ['notify', ['Notify the admins', 'تنبيه المديرين']],
];
const LABELS: readonly Option[] = [
    ['lead', ['Lead', 'عميل محتمل']], ['interested', ['Interested', 'مهتم']], ['not_interested', ['Not interested', 'غير مهتم']], ['customer', ['Customer', 'عميل']], ['vip', ['VIP', 'مميز']], ['follow_up', ['Follow up', 'متابعة']], ['closed', ['Closed', 'مغلق']], ['spam', ['Spam', 'مزعج']],
];
const DAYS: readonly Option[] = [['', ['Every day', 'كل يوم']], ['0', ['Sunday', 'الأحد']], ['1', ['Monday', 'الاثنين']], ['2', ['Tuesday', 'الثلاثاء']], ['3', ['Wednesday', 'الأربعاء']], ['4', ['Thursday', 'الخميس']], ['5', ['Friday', 'الجمعة']], ['6', ['Saturday', 'السبت']]];
const RUN: readonly Option[] = [['queued', ['Waiting', 'بالانتظار']], ['running', ['Running', 'جارية']], ['done', ['Done', 'تمت']], ['failed', ['Failed', 'فشلت']]];
const RUN_TONE: Record<string, Tone> = { queued: 'neutral', running: 'info', done: 'good', failed: 'bad' };
const FROM_CUSTOMER = ['message.received', 'ticket.created', 'lead.created'];
const BLANK: Record<string, Row> = {
    ai_text: { prompt: '' }, ai_image: { prompt: '' }, post: { integration_id: '', content: '{{ai_text}}', publish: false, use_image: false }, reply: { text: '' }, label: { label: 'lead' },
    task: { title: '', assignee_id: '', due_days: 1 }, contact: {}, ticket: { title: '{{title}}' }, notify: { text: '' },
};
/** What a step may insert; the event fills it in. */
const VARIABLES: [string, Words][] = [['name', ['Name', 'الاسم']], ['text', ['What they wrote', 'نص الرسالة']], ['title', ['Subject', 'الموضوع']], ['amount', ['Amount', 'المبلغ']], ['ai_text', ['Text written by AI', 'النص المكتوب بالذكاء']]];

const TEMPLATES: { name: Words; about: Words; make: (ar: boolean) => Row }[] = [
    {
        name: ['New customer message → lead and task', 'رسالة عميل جديدة ← عميل محتمل ومهمة'], about: ['When a message mentions price, save the person and remind the team to call.', 'عندما تذكر الرسالة السعر، يُحفظ الشخص ويُذكَّر الفريق بالتواصل معه.'],
        make: (ar) => ({ trigger: 'message.received', config: { contains: ar ? 'سعر, بكام, كم' : 'price, cost, how much' }, steps: [{ type: 'contact' }, { type: 'label', label: 'interested' }, { type: 'task', title: ar ? 'تواصل مع {{name}}' : 'Contact {{name}}', assignee_id: '', due_days: 0 }] }),
    },
    {
        name: ['Weekly post: picture + text', 'منشور أسبوعي: صورة ونص'], about: ['Every Sunday writes a post with a picture and leaves it as a draft for you.', 'يكتب كل أحد منشورًا بصورة ويتركه مسودة لك.'],
        make: (ar) => ({ trigger: 'schedule', config: { hour: 9, weekday: 0 }, steps: [{ type: 'ai_text', prompt: ar ? 'اكتب منشورًا قصيرًا بنصيحة مفيدة لعملائنا' : 'Write a short post with one useful tip for our customers' }, { type: 'ai_image', prompt: ar ? 'صورة بسيطة تناسب هذا المنشور: {{ai_text}}' : 'A simple picture that fits this post: {{ai_text}}' }, { type: 'post', integration_id: '', content: '{{ai_text}}', publish: false, use_image: true }] }),
    },
    {
        name: ['Negative review → urgent task', 'رأي سلبي ← مهمة عاجلة'], about: ['Tells the admins and gives someone a task to answer today.', 'ينبه المديرين وينشئ مهمة للرد اليوم.'],
        make: (ar) => ({ trigger: 'review.negative', config: {}, steps: [{ type: 'notify', text: ar ? 'رأي سلبي من {{name}}: {{text}}' : 'Negative review from {{name}}: {{text}}' }, { type: 'task', title: ar ? 'الرد على رأي {{name}}' : 'Answer the review of {{name}}', assignee_id: '', due_days: 0 }] }),
    },
    {
        name: ['Low stock → order more', 'مخزون منخفض ← إعادة الطلب'], about: ['Creates a purchasing task as soon as a product runs low.', 'ينشئ مهمة شراء فور انخفاض منتج.'],
        make: (ar) => ({ trigger: 'stock.low', config: {}, steps: [{ type: 'task', title: ar ? 'إعادة طلب {{name}} (المتبقي {{amount}})' : 'Reorder {{name}} ({{amount}} left)', assignee_id: '', due_days: 1 }] }),
    },
    {
        name: ['Overdue invoice → follow up', 'فاتورة متأخرة ← متابعة'], about: ['Creates a task to call the customer the day an invoice becomes overdue.', 'ينشئ مهمة للاتصال بالعميل يوم تأخر الفاتورة.'],
        make: (ar) => ({ trigger: 'invoice.overdue', config: {}, steps: [{ type: 'task', title: ar ? 'متابعة سداد {{title}} من {{name}}' : 'Chase payment of {{title}} from {{name}}', assignee_id: '', due_days: 0 }] }),
    },
];

function Step({ step, trigger, channels, onChange }: { step: Row; trigger: string; channels: Row[]; onChange: (part: Row) => void }) {
    const { tr, say } = useWords();
    const key = { ai_text: 'prompt', ai_image: 'prompt', post: 'content', reply: 'text', task: 'title', ticket: 'title', notify: 'text' }[step.type as string];
    const ask: Record<string, string> = {
        ai_text: tr('What should it write?', 'ماذا يكتب؟'), ai_image: tr('Describe the picture', 'صف الصورة'), post: tr('Post text', 'نص المنشور'), reply: tr('Reply text', 'نص الرد'), task: tr('Task', 'المهمة'), ticket: tr('Subject', 'الموضوع'), notify: tr('Message', 'الرسالة'),
    };
    const customer = ['reply', 'label'].includes(step.type) && !FROM_CUSTOMER.includes(trigger);
    return (
        <div className="space-y-3">
            {step.type === 'post' && (
                <select required aria-label={tr('Channel', 'القناة')} value={step.integration_id} onChange={(e) => onChange({ integration_id: e.target.value })} className={cn(inputClass, 'h-10')}>
                    <option value="">{tr('Choose a channel', 'اختر قناة')}</option>
                    {channels.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.identifier}</option>)}
                </select>
            )}
            {key && (
                <>
                    <textarea required dir="auto" rows={step.type === 'task' || step.type === 'ticket' ? 1 : 3} aria-label={ask[step.type]} placeholder={ask[step.type]} value={step[key]} onChange={(e) => onChange({ [key]: e.target.value })} className={cn(inputClass, 'py-2 leading-relaxed')} />
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-carbon-500">
                        {tr('Insert:', 'أدرج:')}
                        {VARIABLES.map(([v, name]) => <button key={v} type="button" onClick={() => onChange({ [key]: `${step[key]}{{${v}}}` })} className="rounded-md border border-carbon-200 bg-card px-2 py-1 text-carbon-700 hover:border-carbon-300">{say(name)}</button>)}
                    </div>
                </>
            )}
            {step.type === 'post' && (
                <div className="space-y-2 text-sm">
                    <label className="flex items-center gap-2.5"><input type="checkbox" className="size-4 accent-pulse-600" checked={step.use_image} onChange={(e) => onChange({ use_image: e.target.checked })} />{tr('Use the picture made before', 'استخدم الصورة التي أُنشئت قبلها')}</label>
                    <label className="flex items-center gap-2.5"><input type="checkbox" className="size-4 accent-pulse-600" checked={step.publish} onChange={(e) => onChange({ publish: e.target.checked })} />{tr('Publish at once (otherwise it stays a draft)', 'انشر فورًا (وإلا يبقى مسودة)')}</label>
                </div>
            )}
            {step.type === 'label' && <select aria-label={tr('Label', 'التصنيف')} value={step.label} onChange={(e) => onChange({ label: e.target.value })} className={cn(inputClass, 'h-10')}>{LABELS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</select>}
            {step.type === 'task' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-xs text-carbon-500">{tr('Assigned to', 'مسندة إلى')}<Picker from="member" value={step.assignee_id ?? ''} onChange={(v) => onChange({ assignee_id: v })} /></label>
                    <label className="space-y-1 text-xs text-carbon-500">{tr('Due after (days)', 'الموعد بعد (أيام)')}<input required type="number" min={0} max={365} value={step.due_days} onChange={(e) => onChange({ due_days: e.target.value })} className={cn(inputClass, 'h-10')} /></label>
                </div>
            )}
            {step.type === 'contact' && <p className="text-body-sm text-carbon-500">{tr('Adds the person to Sales once, with their conversation.', 'يضيف الشخص إلى المبيعات مرة واحدة مع محادثته.')}</p>}
            {customer && <p className="text-xs text-error">{tr('This step needs a trigger that comes from a customer.', 'هذه الخطوة تحتاج إلى حدث قادم من عميل.')}</p>}
        </div>
    );
}

function Editor({ initial, onDone }: { initial: Row; onDone: (saved?: boolean) => void }) {
    const { tr, say, lang } = useWords();
    const { data: channels } = useApi<Row[]>('/api/integrations?organic=1');
    const [value, setValue] = useState<Row>(initial);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const set = (part: Row) => setValue((v) => ({ ...v, ...part }));
    const steps: Row[] = value.steps;
    const change = (i: number, part: Row) => set({ steps: steps.map((s, n) => (n === i ? { ...s, ...part } : s)) });
    const move = (i: number, to: number) => { const next = [...steps]; next.splice(to, 0, ...next.splice(i, 1)); set({ steps: next }); };
    const save = async () => {
        setBusy(true);
        setError('');
        const c = value.config;
        const body = {
            name: value.name, trigger: value.trigger, active: value.active,
            config: { contains: value.trigger === 'message.received' ? c.contains || null : null, hour: value.trigger === 'schedule' ? Number(c.hour ?? 9) : null, weekday: value.trigger === 'schedule' && c.weekday !== '' && c.weekday !== null && c.weekday !== undefined ? Number(c.weekday) : null },
            steps: steps.map((s) => (s.type === 'task' ? { ...s, assignee_id: s.assignee_id || null } : s)),
        };
        try {
            await (value.id ? axios.put(`/api/automations/${value.id}`, body) : axios.post('/api/automations', body));
            onDone(true);
        } catch (e) {
            setError(messageOf(e, lang));
            setBusy(false);
        }
    };
    const icon = 'px-2';
    return (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="mx-auto max-w-2xl">
            <Back onClick={() => onDone()} />
            <Panel bodyClassName="space-y-5 p-5">
                <label className="block space-y-1.5 text-sm font-medium">{tr('Name', 'الاسم')}<input required dir="auto" maxLength={255} value={value.name} onChange={(e) => set({ name: e.target.value })} className={cn(inputClass, 'h-10 font-normal')} /></label>
                <label className="block space-y-1.5 text-sm font-medium">{tr('When', 'عندما')}<select value={value.trigger} onChange={(e) => set({ trigger: e.target.value })} className={cn(inputClass, 'h-10 font-normal')}>{TRIGGERS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</select></label>
                {value.trigger === 'message.received' && <label className="block space-y-1.5 text-sm font-medium">{tr('Only if the message has one of these words', 'فقط إذا احتوت الرسالة على إحدى هذه الكلمات')}<input dir="auto" value={value.config.contains ?? ''} onChange={(e) => set({ config: { ...value.config, contains: e.target.value } })} placeholder={tr('price, cost', 'سعر, بكام')} className={cn(inputClass, 'h-10 font-normal')} /><span className="block text-xs font-normal text-carbon-500">{tr('Separate them with commas. Empty means every message.', 'افصل بينها بفاصلة. تركها فارغة يعني كل الرسائل.')}</span></label>}
                {value.trigger === 'schedule' && (
                    <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1.5 text-sm font-medium">{tr('Day', 'اليوم')}<select value={String(value.config.weekday ?? '')} onChange={(e) => set({ config: { ...value.config, weekday: e.target.value } })} className={cn(inputClass, 'h-10 font-normal')}>{DAYS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</select></label>
                        <label className="space-y-1.5 text-sm font-medium">{tr('Hour', 'الساعة')}<select value={String(value.config.hour ?? 9)} onChange={(e) => set({ config: { ...value.config, hour: e.target.value } })} className={cn(inputClass, 'h-10 font-normal')}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></label>
                    </div>
                )}
            </Panel>
            <ol className="mt-4 space-y-4">
                {steps.map((s, i) => (
                    <li key={i}>
                        <Panel
                            title={`${i + 1}. ${say(STEPS.find(([v]) => v === s.type)![1])}`}
                            action={<span className="flex shrink-0">
                                <Button type="button" size="sm" variant="ghost" className={icon} disabled={i === 0} aria-label={tr('Move up', 'نقل لأعلى')} onClick={() => move(i, i - 1)}><ArrowUp size={15} /></Button>
                                <Button type="button" size="sm" variant="ghost" className={icon} disabled={i === steps.length - 1} aria-label={tr('Move down', 'نقل لأسفل')} onClick={() => move(i, i + 1)}><ArrowDown size={15} /></Button>
                                <Button type="button" size="sm" variant="ghost" className={icon} aria-label={tr('Remove step', 'حذف الخطوة')} onClick={() => set({ steps: steps.filter((_, n) => n !== i) })}><Trash2 size={15} /></Button>
                            </span>}
                        ><Step step={s} trigger={value.trigger} channels={channels ?? []} onChange={(part) => change(i, part)} /></Panel>
                    </li>
                ))}
            </ol>
            <div className="mt-4 flex flex-wrap items-center gap-3">
                <select aria-label={tr('Add a step', 'إضافة خطوة')} value="" disabled={steps.length >= 10} onChange={(e) => e.target.value && set({ steps: [...steps, { type: e.target.value, ...BLANK[e.target.value] }] })} className={cn(inputClass, 'h-10 w-auto')}>
                    <option value="">{tr('+ Add a step', '+ إضافة خطوة')}</option>
                    {STEPS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}
                </select>
                <label className="flex items-center gap-2.5 text-sm font-medium"><input type="checkbox" className="size-4 accent-pulse-600" checked={Boolean(value.active)} onChange={(e) => set({ active: e.target.checked })} />{tr('Turned on', 'مفعّلة')}</label>
                <Button type="submit" className="ms-auto" loading={busy} disabled={!steps.length}>{tr('Save', 'حفظ')}</Button>
            </div>
            {error && <p role="alert" className="mt-3 rounded-lg bg-error-bg px-3 py-2 text-body-sm text-red-800 dark:text-red-300">{error}</p>}
        </form>
    );
}

function List({ onEdit }: { onEdit: (row: Row) => void }) {
    const { tr, say, label, moment, lang } = useWords();
    const admin = useIsAdmin();
    const { data, error, reload } = useApi<Row>('/api/automations');
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    if (!data) return <Loading error={error} reload={reload} />;
    return (
        <div className="space-y-6">
            {data.automations.length > 0 && (
                <ul className="space-y-3">
                    {data.automations.map((a: Row) => (
                        <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-carbon-200 bg-card p-4">
                            <div className="min-w-0 flex-1 basis-56">
                                <p dir="auto" className="font-semibold [overflow-wrap:anywhere]">{a.name}</p>
                                <p className="mt-0.5 text-body-sm text-carbon-600">{label(TRIGGERS, a.trigger)} · {a.steps.map((s: Row) => label(STEPS, s.type)).join('، ')}</p>
                                <p className="mt-0.5 text-xs text-carbon-500">{tr(`${a.done} done`, `${a.done} تمت`)}{a.failed > 0 && ` · ${tr(`${a.failed} failed`, `${a.failed} فشلت`)}`}{a.last_run_at && ` · ${moment(a.last_run_at)}`}</p>
                            </div>
                            <Badge tone={a.active ? 'good' : 'neutral'}>{a.active ? tr('On', 'مفعّلة') : tr('Off', 'متوقفة')}</Badge>
                            {admin && (
                                <div className="flex items-center gap-1">
                                    <Button size="sm" variant="secondary" loading={busy === `${a.id}on`} onClick={() => void run(`${a.id}on`, () => post(`/api/automations/${a.id}/active`, { active: !a.active })).then(reload)}>{a.active ? tr('Turn off', 'إيقاف') : tr('Turn on', 'تفعيل')}</Button>
                                    <Button size="sm" variant="ghost" className="px-2" loading={busy === `${a.id}run`} aria-label={`${tr('Run now', 'تشغيل الآن')}: ${a.name}`} title={tr('Run now', 'تشغيل الآن')} onClick={() => void run(`${a.id}run`, () => post(`/api/automations/${a.id}/run`), tr('Started. See Runs for the result.', 'بدأت. تابع النتيجة في السجل.')).then(reload)}><Play size={15} /></Button>
                                    <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Edit', 'تعديل')}: ${a.name}`} onClick={() => onEdit(a)}><Pencil size={15} /></Button>
                                    <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Delete', 'حذف')}: ${a.name}`} onClick={() => dialogs.remove(`/api/automations/${a.id}`, a.name, reload)}><Trash2 size={15} /></Button>
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {admin ? (
                <section>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="text-body font-bold">{data.automations.length ? tr('Start from an example', 'ابدأ من مثال') : tr('No automations yet. Start from an example', 'لا توجد أتمتة بعد. ابدأ من مثال')}</h2><Button onClick={() => onEdit({ name: '', trigger: 'message.received', config: {}, steps: [], active: true })}><Plus size={16} />{tr('Empty automation', 'أتمتة فارغة')}</Button></div>
                    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {TEMPLATES.map((x) => <li key={x.name[0]}><button type="button" onClick={() => onEdit({ ...x.make(lang === 'ar'), name: say(x.name), active: true })} className="flex size-full flex-col rounded-2xl border border-carbon-200 bg-card p-4 text-start hover:border-carbon-300 hover:bg-carbon-50"><span className="font-semibold">{say(x.name)}</span><span className="mt-1 text-body-sm text-carbon-600">{say(x.about)}</span></button></li>)}
                    </ul>
                </section>
            ) : !data.automations.length && <Empty icon={<Workflow size={20} />} text={tr('No automations yet. An admin can add them.', 'لا توجد أتمتة بعد. يمكن للمدير إضافتها.')} />}
        </div>
    );
}

function Runs() {
    const { tr, label, moment } = useWords();
    const admin = useIsAdmin();
    const { data, error, reload } = useApi<Row>('/api/automations/runs');
    const { busy, run } = useRun();
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.runs.length) return <Empty text={tr('Nothing has run yet. Each run and its steps are listed here.', 'لم يعمل شيء بعد. تُعرض هنا كل عملية وخطواتها.')} />;
    return (
        <div className="space-y-3">
            <div className="flex justify-end"><Button size="sm" variant="secondary" onClick={reload}><RotateCw size={14} />{tr('Refresh', 'تحديث')}</Button></div>
            {data.runs.map((r: Row) => (
                <details key={r.id} className="rounded-2xl border border-carbon-200 bg-card p-4">
                    <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-body-sm"><Badge tone={RUN_TONE[r.status]}>{label(RUN, r.status)}</Badge><b dir="auto" className="min-w-0 flex-1 basis-40">{r.name ?? tr('Deleted automation', 'أتمتة محذوفة')}</b><time className="text-xs text-carbon-500">{moment(r.created_at)}</time></summary>
                    <ol className="mt-4 space-y-3 border-t border-carbon-100 pt-4 text-body-sm">
                        {r.log.map((s: Row, i: number) => <li key={i}><span className={cn('font-medium', !s.ok && 'text-error')}>{i + 1}. {label(STEPS, s.type)}{!s.ok && ` · ${tr('failed', 'فشلت')}`}</span><p dir="auto" className="whitespace-pre-wrap text-carbon-600 [overflow-wrap:anywhere]">{s.detail}</p></li>)}
                        {!r.log.length && <li className="text-carbon-500">{r.error ?? tr('No steps yet.', 'لا توجد خطوات بعد.')}</li>}
                    </ol>
                    {admin && r.status === 'failed' && <Button size="sm" variant="secondary" className="mt-4" loading={busy === r.id} onClick={() => void run(r.id, () => post(`/api/automations/runs/${r.id}/retry`), tr('Started again from the first step.', 'بدأت من جديد من أول خطوة.')).then(reload)}>{tr('Run again', 'إعادة التشغيل')}</Button>}
                </details>
            ))}
        </div>
    );
}

export default function Automations() {
    const [edit, setEdit] = useState<Row | null>(null);
    return (
        <Section module="smart-automations" tabs={[{ key: 'automations', label: ['Automations', 'الأتمتة'] }, { key: 'runs', label: ['Runs', 'السجل'] }]}>
            {(tab) => (tab === 'runs' ? <Runs /> : edit ? <Editor initial={edit} onDone={() => setEdit(null)} /> : <List onEdit={setEdit} />)}
        </Section>
    );
}
