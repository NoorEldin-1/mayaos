'use client';

import { askFirst } from '@components/UI/Ask';
import { Check, NumberInput, Select, type NumberInputProps, TextArea } from '@components/Controls';
import axios from 'axios';
import { ArrowDown, ArrowUp, Pencil, Play, Plus, RotateCw, Trash2, Workflow } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Back, Badge, Empty, inputClass, Loading, Option, Picker, post, Row, Section, useApi, useDialogs, useIsAdmin, useRun, useWords, Words } from './kit';
import { messageOf } from './messages';
import { FLOW_TEMPLATES } from '@shared/flows';
import { automations, detailOf, errorOf, RUN, RUN_TONE, STARTED, toolName } from './automations/flow';
import { ChainScene, RunScene } from '@/scenes/system';
import Rules from './automations/rules';

/** The drawing brings a library of its own, so it is fetched when it is opened. */
const FlowEditor = dynamic(() => import('./automations/editor'), { loading: () => <Loading /> });

const TRIGGERS: readonly Option[] = [
    ['message.received', ['A customer writes in the inbox', 'عميل كتب في صندوق الوارد']], ['lead.created', ['A new lead arrives', 'وصل عميل محتمل جديد']], ['deal.won', ['A deal is won', 'كُسبت صفقة']], ['ticket.created', ['A support ticket is opened', 'فُتحت تذكرة دعم']],
    ['order.confirmed', ['An order is placed', 'سُجل طلب جديد']], ['order.paid', ['An order is paid', 'دُفع طلب بالكامل']], ['invoice.sent', ['An invoice is sent', 'أُرسلت فاتورة']], ['stock.low', ['A product runs low', 'انخفض مخزون منتج']], ['invoice.overdue', ['An invoice becomes overdue', 'تأخر سداد فاتورة']], ['contract.ending', ['A contract is about to end', 'اقترب انتهاء عقد']],
    ['customer.converted', ['A lead becomes a customer', 'أصبح العميل المحتمل عميلًا']], ['review.negative', ['A negative review arrives', 'وصل رأي سلبي']], ['appointment.booked', ['An appointment is booked', 'حُجز موعد']], ['invoice.paid', ['An invoice is paid in full', 'سُددت فاتورة بالكامل']], ['deal.lost', ['A deal is lost', 'خُسرت صفقة']], ['ticket.solved', ['A ticket is solved', 'حُلّت تذكرة']], ['site.down', ['A watched website stops opening', 'توقف موقع مراقَب']],
    ['conversation.created', ['A new conversation starts', 'بدأت محادثة جديدة']], ['task.created', ['A task is added', 'أُضيفت مهمة']],
    ['schedule', ['At a set time', 'في وقت محدد']], ['manual', ['Only when I press Run', 'عندما أضغط تشغيل فقط']],
];
const STEPS: readonly Option[] = [
    ['ai_text', ['Write a text with AI', 'كتابة نص بالذكاء الاصطناعي']], ['ai_image', ['Make a picture with AI', 'إنشاء صورة بالذكاء الاصطناعي']], ['post', ['Create a post', 'إنشاء منشور']], ['reply', ['Reply to the customer', 'الرد على العميل']], ['label', ['Label the conversation', 'وضع تصنيف للمحادثة']],
    ['task', ['Create a task', 'إنشاء مهمة']], ['contact', ['Save as a contact', 'حفظ كعميل']], ['ticket', ['Open a ticket', 'فتح تذكرة']], ['notify', ['Notify the admins', 'تنبيه المديرين']],
    ['deal', ['Create a deal', 'إنشاء صفقة']], ['wait', ['Wait', 'انتظار']], ['only_if', ['Go on only if', 'المتابعة فقط إذا']], ['webhook', ['Send to another system (webhook)', 'الإرسال إلى نظام آخر (webhook)']],
];
const FIELDS: readonly Option[] = [['name', ['Name', 'الاسم']], ['text', ['What they wrote', 'نص الرسالة']], ['title', ['Subject', 'الموضوع']], ['amount', ['Amount', 'المبلغ']], ['phone', ['Phone', 'الهاتف']], ['email', ['Email', 'البريد']], ['channel', ['Channel', 'القناة']], ['ai_text', ['Text written by AI', 'النص المكتوب بالذكاء']]];
const OPS: readonly Option[] = [['contains', ['has one of these words', 'يحتوي على إحدى الكلمات']], ['not_contains', ['has none of these words', 'لا يحتوي على أي من الكلمات']], ['equals', ['is exactly', 'يساوي']], ['more', ['is more than', 'أكبر من']], ['less', ['is less than', 'أقل من']], ['filled', ['is known', 'معروف']], ['empty', ['is not known', 'غير معروف']]];
const UNITS: readonly Option[] = [['1', ['minutes', 'دقيقة']], ['60', ['hours', 'ساعة']], ['1440', ['days', 'يوم']]];
const unitOf = (minutes: number) => (minutes && minutes % 1440 === 0 ? 1440 : minutes && minutes % 60 === 0 ? 60 : 1);
const LABELS: readonly Option[] = [
    ['lead', ['Lead', 'عميل محتمل']], ['interested', ['Interested', 'مهتم']], ['not_interested', ['Not interested', 'غير مهتم']], ['customer', ['Customer', 'عميل']], ['vip', ['VIP', 'مميز']], ['follow_up', ['Follow up', 'متابعة']], ['closed', ['Closed', 'مغلق']], ['spam', ['Spam', 'مزعج']],
];
const DAYS: readonly Option[] = [['', ['Every day', 'كل يوم']], ['0', ['Sunday', 'الأحد']], ['1', ['Monday', 'الاثنين']], ['2', ['Tuesday', 'الثلاثاء']], ['3', ['Wednesday', 'الأربعاء']], ['4', ['Thursday', 'الخميس']], ['5', ['Friday', 'الجمعة']], ['6', ['Saturday', 'السبت']]];
/** A drawing can also be started from outside. */
const STARTS: readonly Option[] = [...TRIGGERS, ['webhook', ['When another system calls', 'عندما يتصل نظام آخر']]];
const FROM_CUSTOMER = ['message.received', 'ticket.created', 'lead.created'];
const BLANK: Record<string, Row> = {
    ai_text: { prompt: '' }, ai_image: { prompt: '' }, post: { integration_id: '', content: '{{ai_text}}', publish: false, use_image: false }, reply: { text: '' }, label: { label: 'lead' },
    task: { title: '', assignee_id: '', due_days: 1 }, contact: {}, ticket: { title: '{{title}}' }, notify: { text: '' },
    deal: { title: '{{name}}', value: '{{amount}}' }, wait: { minutes: 1440 }, only_if: { condition: { field: 'text', op: 'contains', value: '' } }, webhook: { url: '' },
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
    {
        name: ['New lead → deal and a follow-up after two days', 'عميل محتمل ← صفقة ومتابعة بعد يومين'], about: ['Opens a deal at once, waits two days, then reminds the team to call.', 'يفتح صفقة فورًا، وينتظر يومين، ثم يذكّر الفريق بالاتصال.'],
        make: (ar) => ({ trigger: 'lead.created', config: {}, steps: [{ type: 'deal', title: ar ? 'صفقة {{name}}' : 'Deal with {{name}}', value: '' }, { type: 'wait', minutes: 2880 }, { type: 'task', title: ar ? 'تابع مع {{name}}' : 'Follow up with {{name}}', assignee_id: '', due_days: 0 }] }),
    },
    {
        name: ['Large payment → tell the admins', 'دفعة كبيرة ← تنبيه المديرين'], about: ['Only invoices above the amount you set.', 'للفواتير الأكبر من المبلغ الذي تحدده فقط.'],
        make: (ar) => ({ trigger: 'invoice.paid', config: { conditions: [{ field: 'amount', op: 'more', value: '1000' }] }, steps: [{ type: 'notify', text: ar ? 'سدد {{name}} الفاتورة {{title}} بمبلغ {{amount}}' : '{{name}} paid invoice {{title}}: {{amount}}' }] }),
    },
    {
        name: ['Appointment booked → prepare for it', 'حجز موعد ← التحضير له'], about: ['Gives the team a task with the name and the time of the appointment.', 'ينشئ مهمة للفريق باسم صاحب الموعد ووقته.'],
        make: (ar) => ({ trigger: 'appointment.booked', config: {}, steps: [{ type: 'task', title: ar ? 'التحضير لموعد {{name}} في {{title}}' : 'Prepare for {{name}} at {{title}}', assignee_id: '', due_days: 0 }] }),
    },
    {
        name: ['Website down → urgent task', 'توقف الموقع ← مهمة عاجلة'], about: ['The moment a watched website stops opening, someone gets a task.', 'بمجرد توقف موقع مراقَب، تُنشأ مهمة لإصلاحه.'],
        make: (ar) => ({ trigger: 'site.down', config: {}, steps: [{ type: 'task', title: ar ? 'الموقع {{name}} لا يفتح' : '{{name}} does not open', assignee_id: '', due_days: 0 }] }),
    },
];

/** A value that is a number in some rules and words in others. */
const Typed = ({ number, ...props }: NumberInputProps & { number: boolean }) => (number ? <NumberInput step="any" {...props} /> : <input dir="auto" {...props} value={props.value ?? ''} />);

/** One question about what happened. */
function Condition({ value, onChange }: { value: Row; onChange: (part: Row) => void }) {
    const { tr, say } = useWords();
    const pick = (name: string, label: string, options: readonly Option[]) => <Select aria-label={label} value={value[name]} onChange={(e) => onChange({ [name]: e.target.value })} className={cn(inputClass, 'h-10')}>{options.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>;
    return (
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-3">
            {pick('field', tr('What to look at', 'ما يُفحص'), FIELDS)}
            {pick('op', tr('Comparison', 'المقارنة'), OPS)}
            {!['filled', 'empty'].includes(value.op) && <Typed number={['more', 'less'].includes(value.op)} required maxLength={500} aria-label={tr('Value', 'القيمة')} placeholder={['contains', 'not_contains'].includes(value.op) ? tr('price, cost', 'سعر, بكام') : tr('Value', 'القيمة')} value={value.value ?? ''} onChange={(e) => onChange({ value: e.target.value })} className={cn(inputClass, 'h-10')} />}
        </div>
    );
}

/** What the steps would do with an example, without doing it. */
function Trial({ body }: { body: () => Row }) {
    const { tr, label, lang } = useWords();
    const [sample, setSample] = useState<Row>({ name: tr('Sara Adel', 'سارة عادل'), text: tr('What is the price please?', 'لو سمحت السعر كام؟'), title: tr('Example', 'مثال'), amount: 1500 });
    const [result, setResult] = useState<Row | null>(null);
    const [error, setError] = useState('');
    const { busy, run } = useRun();
    const go = () => void run('try', async () => {
        setError('');
        const { config, steps } = body();
        try { setResult(await post('/api/automations/preview', { config, steps, sample })); } catch (e) { setResult(null); setError(messageOf(e, lang)); }
    });
    const names: Option[] = [['name', ['Name', 'الاسم']], ['text', ['What they wrote', 'نص الرسالة']], ['title', ['Subject', 'الموضوع']], ['amount', ['Amount', 'المبلغ']]];
    return (
        <Panel className="mt-4" title={tr('Try it without doing anything', 'جرّبها دون تنفيذ أي شيء')} sub={tr('Nothing is sent, saved or paid for.', 'لا يُرسل شيء ولا يُحفظ ولا يُدفع ثمنه.')}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {names.map(([k]) => <label key={k} className="space-y-1 text-xs text-carbon-500">{label(names, k)}<Typed number={k === 'amount'} aria-label={`${tr('Example', 'مثال')}: ${label(names, k)}`} value={sample[k]} onChange={(e) => setSample({ ...sample, [k]: k === 'amount' ? (e.target.value === '' ? null : e.target.value) : e.target.value })} className={cn(inputClass, 'h-10')} /></label>)}
            </div>
            <Button type="button" size="sm" variant="secondary" className="mt-3" loading={busy === 'try'} onClick={go}>{tr('Show what happens', 'اعرض ما سيحدث')}</Button>
            {error && <p role="alert" className="mt-3 text-body-sm text-error">{error}</p>}
            {result && (
                <div aria-live="polite" className="mt-4 border-t border-carbon-100 pt-4 text-body-sm">
                    {!result.starts ? <p className="font-medium">{tr('It would not start: the conditions are not met.', 'لن تبدأ: الشروط غير متحققة.')}</p> : (
                        <ol className="space-y-2">{result.steps.map((s: Row, i: number) => <li key={i} className={cn(s.skipped && 'text-carbon-400')}><span className="font-medium">{i + 1}. {label(STEPS, s.type)}{s.skipped && ` · ${tr('not reached', 'لا يصل إليها')}`}</span>{s.text && !s.skipped && <p dir="auto" className="text-carbon-600 [overflow-wrap:anywhere]">{s.type === 'wait' ? <Wait minutes={Number(s.text)} /> : s.text}</p>}</li>)}</ol>
                    )}
                </div>
            )}
        </Panel>
    );
}

function Wait({ minutes }: { minutes: number }) {
    const { num, label } = useWords();
    const unit = unitOf(minutes);
    return <>{num(minutes / unit)} {label(UNITS, String(unit))}</>;
}

function Step({ step, trigger, channels, onChange }: { step: Row; trigger: string; channels: Row[]; onChange: (part: Row) => void }) {
    const { tr, say } = useWords();
    const key = { ai_text: 'prompt', ai_image: 'prompt', post: 'content', reply: 'text', task: 'title', ticket: 'title', notify: 'text', deal: 'title' }[step.type as string];
    const ask: Record<string, string> = {
        ai_text: tr('What should it write?', 'ماذا يكتب؟'), ai_image: tr('Describe the picture', 'صف الصورة'), post: tr('Post text', 'نص المنشور'), reply: tr('Reply text', 'نص الرد'), task: tr('Task', 'المهمة'), ticket: tr('Subject', 'الموضوع'), notify: tr('Message', 'الرسالة'), deal: tr('Deal name', 'اسم الصفقة'),
    };
    const [unit, setUnit] = useState(() => unitOf(Number(step.minutes)));
    const customer = ['reply', 'label'].includes(step.type) && !FROM_CUSTOMER.includes(trigger);
    return (
        <div className="space-y-3">
            {step.type === 'post' && (
                <Select required aria-label={tr('Channel', 'القناة')} value={step.integration_id} onChange={(e) => onChange({ integration_id: e.target.value })} className={cn(inputClass, 'h-10')}>
                    <option value="">{tr('Choose a channel', 'اختر قناة')}</option>
                    {channels.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.identifier}</option>)}
                </Select>
            )}
            {key && (
                <>
                    <TextArea required dir="auto" rows={['task', 'ticket', 'deal'].includes(step.type) ? 2 : 4} aria-label={ask[step.type]} placeholder={ask[step.type]} value={step[key]} onChange={(e) => onChange({ [key]: e.target.value })} className={cn(inputClass, 'py-2 leading-relaxed')} />
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-carbon-500">
                        {tr('Insert:', 'أدرج:')}
                        {VARIABLES.map(([v, name]) => <button key={v} type="button" onClick={() => onChange({ [key]: `${step[key]}{{${v}}}` })} className="rounded-md border border-carbon-200 bg-card px-2 py-1 text-carbon-700 hover:border-carbon-300">{say(name)}</button>)}
                    </div>
                </>
            )}
            {step.type === 'post' && (
                <div className="space-y-2 text-sm">
                    <label className="flex items-center gap-2.5"><Check type="checkbox" checked={step.use_image} onChange={(e) => onChange({ use_image: e.target.checked })} />{tr('Use the picture made before', 'استخدم الصورة التي أُنشئت قبلها')}</label>
                    <label className="flex items-center gap-2.5"><Check type="checkbox" checked={step.publish} onChange={(e) => onChange({ publish: e.target.checked })} />{tr('Publish at once (otherwise it stays a draft)', 'انشر فورًا (وإلا يبقى مسودة)')}</label>
                </div>
            )}
            {step.type === 'label' && <Select aria-label={tr('Label', 'التصنيف')} value={step.label} onChange={(e) => onChange({ label: e.target.value })} className={cn(inputClass, 'h-10')}>{LABELS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>}
            {step.type === 'task' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-xs text-carbon-500">{tr('Assigned to', 'مسندة إلى')}<Picker from="member" value={step.assignee_id ?? ''} onChange={(v) => onChange({ assignee_id: v })} /></label>
                    <label className="space-y-1 text-xs text-carbon-500">{tr('Due after (days)', 'الموعد بعد (أيام)')}<NumberInput required min={0} max={365} value={step.due_days} onChange={(e) => onChange({ due_days: e.target.value })} className={cn(inputClass, 'h-10')} /></label>
                </div>
            )}
            {step.type === 'deal' && <label className="block space-y-1 text-xs text-carbon-500">{tr('Value (a number, or the amount of the event)', 'القيمة (رقم أو مبلغ الحدث)')}<input dir="ltr" maxLength={100} value={step.value ?? ''} onChange={(e) => onChange({ value: e.target.value })} className={cn(inputClass, 'h-10')} /></label>}
            {step.type === 'wait' && (
                <div className="grid grid-cols-2 gap-3">
                    <NumberInput required min={1} max={43_200 / unit} step={1} aria-label={tr('How long', 'المدة')} value={step.minutes === '' ? '' : Number(step.minutes) / unit} onChange={(e) => onChange({ minutes: e.target.value === '' ? '' : Number(e.target.value) * unit })} className={cn(inputClass, 'h-10')} />
                    <Select aria-label={tr('Unit', 'الوحدة')} value={String(unit)} onChange={(e) => { const next = Number(e.target.value); onChange({ minutes: step.minutes === '' ? '' : (Number(step.minutes) / unit) * next }); setUnit(next); }} className={cn(inputClass, 'h-10')}>{UNITS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>
                </div>
            )}
            {step.type === 'only_if' && <><Condition value={step.condition} onChange={(part) => onChange({ condition: { ...step.condition, ...part } })} /><p className="text-xs text-carbon-500">{tr('Otherwise the run ends here, without an error.', 'وإلا تنتهي العملية هنا دون خطأ.')}</p></>}
            {step.type === 'webhook' && <label className="block space-y-1 text-xs text-carbon-500">{tr('Address that receives it', 'العنوان المستقبِل')}<input required type="url" dir="ltr" maxLength={2048} placeholder="https://" value={step.url ?? ''} onChange={(e) => onChange({ url: e.target.value })} className={cn(inputClass, 'h-10')} /><span className="block">{tr('Gets the name of the automation and what happened, as JSON.', 'يستقبل اسم الأتمتة وما حدث بصيغة JSON.')}</span></label>}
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
    const conditions: Row[] = value.config.conditions ?? [];
    const ask = (next: Row[]) => set({ config: { ...value.config, conditions: next } });
    const made = () => {
        const c = value.config;
        return {
            name: value.name, trigger: value.trigger, active: value.active,
            config: { contains: value.trigger === 'message.received' ? c.contains || null : null, hour: value.trigger === 'schedule' ? Number(c.hour ?? 9) : null, weekday: value.trigger === 'schedule' && c.weekday !== '' && c.weekday !== null && c.weekday !== undefined ? Number(c.weekday) : null, conditions: conditions.length ? conditions : null },
            steps: steps.map((s) => (s.type === 'task' ? { ...s, assignee_id: s.assignee_id || null } : s)),
        };
    };
    const save = async () => {
        setBusy(true);
        setError('');
        const body = made();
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
                <label className="block space-y-1.5 text-sm font-medium">{tr('When', 'عندما')}<Select value={value.trigger} onChange={(e) => set({ trigger: e.target.value })} className={cn(inputClass, 'h-10 font-normal')}>{TRIGGERS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select></label>
                {value.trigger === 'message.received' && <label className="block space-y-1.5 text-sm font-medium">{tr('Only if the message has one of these words', 'فقط إذا احتوت الرسالة على إحدى هذه الكلمات')}<input dir="auto" value={value.config.contains ?? ''} onChange={(e) => set({ config: { ...value.config, contains: e.target.value } })} placeholder={tr('price, cost', 'سعر, بكام')} className={cn(inputClass, 'h-10 font-normal')} /><span className="block text-xs font-normal text-carbon-500">{tr('Separate them with commas. Empty means every message.', 'افصل بينها بفاصلة. تركها فارغة يعني كل الرسائل.')}</span></label>}
                {value.trigger === 'schedule' && (
                    <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1.5 text-sm font-medium">{tr('Day', 'اليوم')}<Select value={String(value.config.weekday ?? '')} onChange={(e) => set({ config: { ...value.config, weekday: e.target.value } })} className={cn(inputClass, 'h-10 font-normal')}>{DAYS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select></label>
                        <label className="space-y-1.5 text-sm font-medium">{tr('Hour', 'الساعة')}<Select value={String(value.config.hour ?? 9)} onChange={(e) => set({ config: { ...value.config, hour: e.target.value } })} className={cn(inputClass, 'h-10 font-normal')}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</Select></label>
                    </div>
                )}
                {!['schedule', 'manual'].includes(value.trigger) && (
                    <fieldset className="space-y-3">
                        <legend className="text-sm font-medium">{tr('Only if all of these are true', 'فقط إذا تحقق كل ما يلي')}</legend>
                        {conditions.map((c, i) => <div key={i} className="flex items-start gap-1"><Condition value={c} onChange={(part) => ask(conditions.map((x, n) => (n === i ? { ...x, ...part } : x)))} /><Button type="button" size="sm" variant="ghost" className="mt-1 px-2" aria-label={`${tr('Remove condition', 'حذف الشرط')} ${i + 1}`} onClick={() => ask(conditions.filter((_, n) => n !== i))}><Trash2 size={15} /></Button></div>)}
                        <Button type="button" size="sm" variant="secondary" disabled={conditions.length >= 5} onClick={() => ask([...conditions, { field: 'text', op: 'contains', value: '' }])}><Plus size={14} />{tr('Add a condition', 'إضافة شرط')}</Button>
                    </fieldset>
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
                <Select aria-label={tr('Add a step', 'إضافة خطوة')} value="" disabled={steps.length >= 10} onChange={(e) => e.target.value && set({ steps: [...steps, { type: e.target.value, ...BLANK[e.target.value] }] })} className={cn(inputClass, 'h-10 w-auto')}>
                    <option value="">{tr('+ Add a step', '+ إضافة خطوة')}</option>
                    {STEPS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}
                </Select>
                <label className="flex items-center gap-2.5 text-sm font-medium"><Check type="checkbox" checked={Boolean(value.active)} onChange={(e) => set({ active: e.target.checked })} />{tr('Turned on', 'مفعّلة')}</label>
                <Button type="submit" className="ms-auto" loading={busy} disabled={!steps.length}>{tr('Save', 'حفظ')}</Button>
            </div>
            {error && <p role="alert" className="mt-3 rounded-lg bg-error-bg px-3 py-2 text-body-sm text-error">{error}</p>}
            {steps.length > 0 && <Trial body={made} />}
        </form>
    );
}

function List({ onEdit, onDraw }: { onEdit: (row: Row) => void; onDraw: (flow: Row) => void }) {
    const { tr, say, label, moment, lang } = useWords();
    const admin = useIsAdmin();
    const { data, error, reload } = useApi<Row>('/api/automations');
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    if (!data) return <Loading error={error} reload={reload} />;
    const nameOf = (type: string) => (STEPS.some(([v]) => v === type) ? label(STEPS, type) : toolName(type, lang === 'ar'));
    const draw = (id: string) => void run(`${id}draw`, () => automations('get_flow', { flow_id: id })).then((r) => r && onDraw(r.flow));
    return (
        <ChainScene rows={data.automations} nameOf={nameOf} startOf={(trigger) => label(STARTS, trigger)} onOpen={admin ? (a) => (a.kind === 'graph' ? draw(a.id) : onEdit(a)) : undefined}><div className="space-y-6">
            {data.automations.length > 0 && (
                <ul className="space-y-3">
                    {data.automations.map((a: Row) => (
                        <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-carbon-200 bg-card p-4">
                            <div className="min-w-0 flex-1 basis-56">
                                <p dir="auto" className="font-semibold [overflow-wrap:anywhere]">{a.name}</p>
                                <p className="mt-0.5 text-body-sm text-carbon-600">{[label(STARTS, a.trigger), a.steps.map((s: Row) => nameOf(s.type)).join(tr(', ', '، '))].filter(Boolean).join(' · ')}</p>
                                <p className="mt-0.5 text-xs text-carbon-500">{tr(`${a.done} done`, `${a.done} تمت`)}{a.failed > 0 && ` · ${tr(`${a.failed} failed`, `${a.failed} فشلت`)}`}{a.waiting > 0 && ` · ${tr(`${a.waiting} waiting`, `${a.waiting} بالانتظار`)}`}{a.last_run_at && ` · ${moment(a.last_run_at)}`}</p>
                            </div>
                            {a.kind === 'graph' && <Badge>{tr('Flow', 'مسار')}</Badge>}
                            {a.is_test_mode && <Badge tone="info">{tr('Test mode', 'وضع التجربة')}</Badge>}
                            <Badge tone={a.active ? 'good' : 'neutral'}>{a.active ? tr('On', 'مفعّلة') : tr('Off', 'متوقفة')}</Badge>
                            {admin && (
                                <div className="flex items-center gap-1">
                                    <Button size="sm" variant="secondary" loading={busy === `${a.id}on`} onClick={() => void (a.active ? askFirst({ title: tr(`Turn off “${a.name}”?`, `إيقاف «${a.name}»؟`), text: tr('It no longer starts by itself, and what it did for you has to be done by hand until you turn it on.', 'لن تبدأ من نفسها، وستحتاج إلى القيام بعملها يدويًا حتى تفعّلها من جديد.'), action: tr('Turn off', 'إيقاف') }) : Promise.resolve(true)).then((yes) => (yes ? run(`${a.id}on`, () => post(`/api/automations/${a.id}/active`, { active: !a.active })).then(reload) : undefined))}>{a.active ? tr('Turn off', 'إيقاف') : tr('Turn on', 'تفعيل')}</Button>
                                    <Button size="sm" variant="ghost" className="px-2" loading={busy === `${a.id}run`} aria-label={`${tr('Run now', 'تشغيل الآن')}: ${a.name}`} title={tr('Run now', 'تشغيل الآن')} onClick={() => void askFirst({ title: tr(`Run “${a.name}” now?`, `تشغيل «${a.name}» الآن؟`), text: tr('Its steps are carried out for real at once, also those that write to customers.', 'تُنفَّذ خطواتها فعليًا وفورًا، بما فيها ما يراسل العملاء.'), action: tr('Run now', 'تشغيل الآن'), calm: true }).then((yes) => (yes ? run(`${a.id}run`, () => post(`/api/automations/${a.id}/run`), tr('Started. See Runs for the result.', 'بدأت. تابع النتيجة في السجل.')).then(reload) : undefined))}><Play size={15} /></Button>
                                    <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Edit', 'تعديل')}: ${a.name}`} loading={busy === `${a.id}draw`} onClick={() => (a.kind === 'graph' ? draw(a.id) : onEdit(a))}><Pencil size={15} /></Button>
                                    {a.kind !== 'graph' && <Button size="sm" variant="ghost" className="px-2" loading={busy === `${a.id}draw`} aria-label={`${tr('Open as a drawing', 'فتح كرسم')}: ${a.name}`} title={tr('Open as a drawing', 'فتح كرسم')} onClick={() => draw(a.id)}><Workflow size={15} /></Button>}
                                    <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Delete', 'حذف')}: ${a.name}`} onClick={() => dialogs.remove(`/api/automations/${a.id}`, a.name, reload)}><Trash2 size={15} /></Button>
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {admin && (
                <section>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="text-body font-bold">{tr('Draw a flow', 'ارسم مسارًا')}</h2><Button onClick={() => onDraw({})}><Workflow size={16} />{tr('New flow', 'مسار جديد')}</Button></div>
                    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {FLOW_TEMPLATES.map((x) => <li key={x.key}><button type="button" onClick={() => onDraw({ name: say(x.name), trigger_type: x.trigger_type, trigger_config: x.trigger_config, graph: x.graph })} className="flex size-full flex-col rounded-2xl border border-carbon-200 bg-card p-4 text-start hover:border-carbon-300 hover:bg-carbon-50"><span className="font-semibold">{say(x.name)}</span><span className="mt-1 text-body-sm text-carbon-600">{say(x.description)}</span></button></li>)}
                    </ul>
                </section>
            )}
            {admin ? (
                <section>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="text-body font-bold">{data.automations.length ? tr('Start from an example', 'ابدأ من مثال') : tr('No automations yet. Start from an example', 'لا توجد أتمتة بعد. ابدأ من مثال')}</h2><Button onClick={() => onEdit({ name: '', trigger: 'message.received', config: {}, steps: [], active: true })}><Plus size={16} />{tr('Empty automation', 'أتمتة فارغة')}</Button></div>
                    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {TEMPLATES.map((x) => <li key={x.name[0]}><button type="button" onClick={() => onEdit({ ...x.make(lang === 'ar'), name: say(x.name), active: true })} className="flex size-full flex-col rounded-2xl border border-carbon-200 bg-card p-4 text-start hover:border-carbon-300 hover:bg-carbon-50"><span className="font-semibold">{say(x.name)}</span><span className="mt-1 text-body-sm text-carbon-600">{say(x.about)}</span></button></li>)}
                    </ul>
                </section>
            ) : !data.automations.length && <Empty icon={<Workflow size={20} />} text={tr('No automations yet. An admin can add them.', 'لا توجد أتمتة بعد. يمكن للمدير إضافتها.')} />}
        </div></ChainScene>
    );
}

function Runs() {
    const { tr, label, moment, lang } = useWords();
    const admin = useIsAdmin();
    const { data, error, reload } = useApi<Row>('/api/automations/runs');
    const { busy, run } = useRun();
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.runs.length) return <Empty text={tr('Nothing has run yet. Each run and its steps are listed here.', 'لم يعمل شيء بعد. تُعرض هنا كل عملية وخطواتها.')} />;
    return (
        <RunScene runs={data.runs} states={RUN} tones={RUN_TONE} startedBy={STARTED}><div className="space-y-3">
            <div className="flex justify-end"><Button size="sm" variant="secondary" onClick={reload}><RotateCw size={14} />{tr('Refresh', 'تحديث')}</Button></div>
            {data.runs.map((r: Row) => (
                <details key={r.id} id={`run-${r.id}`} className="rounded-2xl border border-carbon-200 bg-card p-4">
                    <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-body-sm"><Badge tone={RUN_TONE[r.status]}>{label(RUN, r.status)}</Badge><b dir="auto" className="min-w-0 flex-1 basis-40">{r.name ?? tr('Deleted automation', 'أتمتة محذوفة')}</b><span className="text-xs text-carbon-500">{label(STARTED, r.started_by)} · <time>{moment(r.created_at)}</time></span></summary>
                    <ol className="mt-4 space-y-3 border-t border-carbon-100 pt-4 text-body-sm">
                        {r.log.map((s: Row, i: number) => <li key={i}><span className={cn('font-medium', !s.ok && 'text-error')}>{i + 1}. {s.type === 'filter' ? label(STEPS, 'only_if') : STEPS.some(([v]) => v === s.type) ? label(STEPS, s.type) : toolName(s.type, lang === 'ar')}{!s.ok && ` · ${tr('failed', 'فشلت')}`}{s.stopped && ` · ${s.type === 'filter' || s.type === 'only_if' ? tr('not true, so it ended here', 'غير متحقق فانتهت هنا') : tr('not reached', 'لم تصل إليها')}`}</span><p dir="auto" className="whitespace-pre-wrap text-carbon-600 [overflow-wrap:anywhere]">{s.type === 'wait' ? <Wait minutes={Number(s.detail)} /> : detailOf(s.detail, s.type, lang)}</p></li>)}
                        {!r.log.length && <li className="text-carbon-500">{r.error ? errorOf(r.error, lang) : tr('No steps yet.', 'لا توجد خطوات بعد.')}</li>}
                    </ol>
                    {r.status === 'waiting' && <p className="mt-3 text-body-sm text-carbon-600">{tr('Goes on at', 'تكمل في')} {moment(r.resume_at)}</p>}
                    {admin && ['waiting', 'queued'].includes(r.status) && <Button size="sm" variant="secondary" className="mt-3" loading={busy === r.id} onClick={() => void askFirst({ title: tr('Cancel this run?', 'إلغاء هذه العملية؟'), text: tr('The steps that are left will not happen. The ones already done stay done.', 'لن تُنفذ الخطوات المتبقية، وما تم منها يبقى كما هو.'), action: tr('Cancel the run', 'إلغاء العملية') }).then((yes) => (yes ? run(r.id, () => post(`/api/automations/runs/${r.id}/cancel`), tr('Cancelled.', 'أُلغيت.')).then(reload) : undefined))}>{tr('Cancel this run', 'إلغاء هذه العملية')}</Button>}
                    {admin && r.status === 'failed' && <Button size="sm" variant="secondary" className="mt-4" loading={busy === r.id} onClick={() => void askFirst({ title: tr('Run it again?', 'إعادة التشغيل؟'), text: tr('It starts from the first step, so what was already done may happen twice.', 'تبدأ من أول خطوة، فقد يتكرر ما تم من قبل.'), action: tr('Run again', 'إعادة التشغيل'), calm: true }).then((yes) => (yes ? run(r.id, () => post(`/api/automations/runs/${r.id}/retry`), tr('Started again from the first step.', 'بدأت من جديد من أول خطوة.')).then(reload) : undefined))}>{tr('Run again', 'إعادة التشغيل')}</Button>}
                </details>
            ))}
        </div></RunScene>
    );
}

export default function Automations() {
    const [edit, setEdit] = useState<Row | null>(null);
    const [flow, setFlow] = useState<Row | null>(null);
    return (
        <Section module="smart-automations" tabs={[{ key: 'automations', label: ['Automations', 'الأتمتة'] }, { key: 'rules', label: ['Simple rules', 'قواعد بسيطة'] }, { key: 'runs', label: ['Runs', 'السجل'] }]}>
            {(tab) => (tab === 'runs' ? <Runs /> : tab === 'rules' ? <Rules /> : flow ? <FlowEditor flow={flow} onDone={() => setFlow(null)} /> : edit ? <Editor initial={edit} onDone={() => setEdit(null)} /> : <List onEdit={setEdit} onDraw={setFlow} />)}
        </Section>
    );
}
