'use client';

import axios from 'axios';
import { Link2, Pencil, Phone, Plus, Trash2 } from 'lucide-react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Badge, Field, Loading, Option, patch, post, Row, useApi, useDialogs, useIsAdmin, useIsManager, useRun, useWords } from '../kit';

export const callCenter = (action: string, input: object = {}): Promise<Row> => post('/api/app/call-center/run', { action, input }) as Promise<Row>;

const TONGUES: readonly Option[] = [['auto', ['The language of the workspace', 'لغة مساحة العمل']], ['ar', ['Arabic', 'العربية']], ['en', ['English', 'الإنجليزية']]];
const PERSONA: Field[] = [
    { name: 'name', label: ['Name', 'الاسم'], required: true, half: true },
    { name: 'business_name', label: ['Business name it says', 'اسم النشاط الذي يذكره'], half: true },
    { name: 'language', label: ['Language', 'اللغة'], type: 'select', options: TONGUES, required: true },
    { name: 'greeting', label: ['Greeting', 'التحية'], hint: ['Left empty, it welcomes callers with the business name.', 'إذا تُركت فارغة يرحب باسم النشاط.'] },
    { name: 'system_prompt', label: ['How it should talk', 'كيف يتحدث'], type: 'textarea', rows: 5, hint: ['It also knows your products, articles and the business description.', 'يعرف أيضًا منتجاتك ومقالاتك ووصف نشاطك.'] },
    { name: 'temperature', label: ['Freedom of words, 0 to 2', 'حرية التعبير من 0 إلى 2'], type: 'number', step: '0.1', half: true },
    { name: 'max_tokens', label: ['Longest answer, in tokens', 'أقصى طول للرد بالتوكن'], type: 'number', step: '1', half: true },
    { name: 'is_active', label: ['Answers calls', 'يرد على المكالمات'], type: 'switch' },
    { name: 'autopilot', label: ['Talks by itself', 'يتحدث بنفسه'], type: 'switch', hint: ['Off: it only takes a message, and the team calls back.', 'عند الإيقاف يسجل الرسالة فقط، ويعاود الفريق الاتصال.'] },
    { name: 'record_calls', label: ['Record the calls', 'تسجيل المكالمات'], type: 'switch', hint: ['Callers hear that the call is recorded. Twilio charges for recordings.', 'يسمع المتصل أن المكالمة مسجلة. تويليو تحاسب على التسجيل.'] },
    { name: 'live_sentiment', label: ['Watch the mood during the call', 'متابعة شعور المتصل أثناء المكالمة'], type: 'switch', hint: ['Managers are told when a caller is unhappy. Uses the AI once more for every sentence.', 'يصل تنبيه للمديرين عند انزعاج المتصل. يستهلك الذكاء الاصطناعي مرة إضافية مع كل جملة.'] },
];
const FRESH = { language: 'auto', temperature: 0.7, max_tokens: 300, is_active: true, autopilot: true, record_calls: false, live_sentiment: false };

/** Ordinary phone numbers: the account at Twilio, the numbers, and who answers them. */
export function PhoneSetup() {
    const { tr, say, label } = useWords();
    const admin = useIsAdmin();
    const manager = useIsManager();
    const { data, error, reload } = useApi<Row>('/api/calls/phone');
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    if (!data) return <Loading error={error} reload={reload} />;
    const people: readonly Option[] = data.configs.map((c: Row) => [c.config_id, [c.name, c.name]] as Option);
    const numberFields: Field[] = [
        { name: 'label', label: ['Label', 'وصف مختصر'], hint: ['For example: sales line.', 'مثل: خط المبيعات.'] },
        ...(people.length ? [{ name: 'agent_config_id', label: ['Who answers', 'من يرد'], type: 'select', options: people } as Field] : []),
    ];
    const connect = () => dialogs.form(tr('Twilio account', 'حساب تويليو'), {
        initial: { from: data.from },
        fields: [
            { name: 'account_sid', label: ['Account SID', 'معرّف الحساب (Account SID)'], required: true, hint: ['On the first page of your Twilio console.', 'تجده في الصفحة الأولى من لوحة تويليو.'] },
            { name: 'auth_token', label: ['Auth token', 'رمز الحساب (Auth Token)'], type: 'password', required: true, hint: ['Kept encrypted and never shown again.', 'يُحفظ مشفرًا ولا يظهر مرة أخرى.'] },
            { name: 'from', label: ['Number that calls customers', 'الرقم الذي يتصل بالعملاء'], type: 'tel' },
        ],
        save: (body) => callCenter('connect_provider', body), onDone: () => { reload(); notice(tr('Saved. The account is checked when you link a number.', 'تم الحفظ. يُفحص الحساب عند ربط رقم.')); },
    });
    const persona = (c?: Row) => dialogs.form(c ? tr('Edit the assistant', 'تعديل المساعد') : tr('New assistant', 'مساعد جديد'), { fields: PERSONA, initial: c ?? FRESH, keepEmpty: true, save: (body) => callCenter('save_agent_config', { ...body, ...(c ? { config_id: c.config_id } : {}) }), onDone: reload });
    const number = (n?: Row) => dialogs.form(n ? tr('Edit the number', 'تعديل الرقم') : tr('Add a number', 'إضافة رقم'), {
        fields: n ? [...numberFields, { name: 'is_active', label: ['Answers calls', 'يرد على المكالمات'], type: 'switch' }] : [{ name: 'phone_number', label: ['Phone number', 'رقم الهاتف'], type: 'tel', required: true, hint: ['With the country code, like +20 100 111 2222.', 'مع رمز الدولة، مثل ‎+20 100 111 2222.'] }, ...numberFields],
        initial: n, keepEmpty: Boolean(n), save: (body) => (n ? patch(`/api/calls/numbers/${n.id}`, body) : post('/api/calls/numbers', body)), onDone: reload,
    });
    const link = (n: Row) => void run(n.id, () => axios.post(`/api/calls/numbers/${n.id}/link`), tr('Linked. Call the number and try it.', 'تم الربط. اتصل بالرقم وجربه.')).then((r) => r && reload());
    const nameOf = (id: string | null) => data.configs.find((c: Row) => c.config_id === id)?.name;
    return (
        <>
            <Panel split title={tr('Phone numbers', 'أرقام الهاتف')} sub={tr('The assistant answers ordinary phone calls through your Twilio account.', 'يرد المساعد على المكالمات العادية من خلال حسابك في تويليو.')} action={admin && data.connected ? <Button size="sm" onClick={() => number()}><Plus size={14} />{tr('Add a number', 'إضافة رقم')}</Button> : undefined}>
                <div className="space-y-4 text-body-sm">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        {data.connected ? <span><Badge tone="good">{tr('Connected', 'متصل')}</Badge> <bdi dir="ltr" className="text-carbon-500">{data.account}</bdi></span> : <p className="text-carbon-700">{tr('Setup is needed: connect your Twilio account first.', 'يلزم الإعداد: اربط حسابك في تويليو أولًا.')}</p>}
                        {admin && <Button size="sm" variant={data.connected ? 'secondary' : 'primary'} onClick={connect}>{data.connected ? tr('Change the account', 'تغيير الحساب') : tr('Connect Twilio', 'ربط تويليو')}</Button>}
                    </div>
                    {data.numbers.length > 0 && (
                        <ul className="divide-y divide-carbon-100 border-t border-carbon-100">
                            {data.numbers.map((n: Row) => (
                                <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                                    <span className="min-w-0"><b dir="ltr" className="tabular-nums">{n.phone_number}</b> {!n.is_active ? <Badge>{tr('Off', 'متوقف')}</Badge> : n.linked_at ? <Badge tone="good">{tr('Linked', 'مربوط')}</Badge> : <Badge tone="warn">{tr('Not linked yet', 'غير مربوط بعد')}</Badge>}
                                        <span dir="auto" className="block text-xs text-carbon-500">{[n.label, nameOf(n.agent_config_id)].filter(Boolean).join(' · ') || tr('The newest assistant answers', 'يرد أحدث مساعد')}</span>
                                    </span>
                                    {admin && (
                                        <span className="flex flex-wrap gap-1">
                                            <Button size="sm" variant="secondary" aria-label={`${tr('Link', 'ربط')} ${n.phone_number}`} loading={busy === n.id} disabled={busy !== null} onClick={() => link(n)}><Link2 size={14} />{tr('Link', 'ربط')}</Button>
                                            <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Edit', 'تعديل')} ${n.phone_number}`} onClick={() => number(n)}><Pencil size={15} /></Button>
                                            <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Delete', 'حذف')} ${n.phone_number}`} onClick={() => dialogs.remove(`/api/calls/numbers/${n.id}`, n.phone_number, reload)}><Trash2 size={15} /></Button>
                                        </span>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                    {admin && data.numbers.length > 0 && (
                        <details className="text-xs text-carbon-500">
                            <summary className="cursor-pointer">{tr('Link by hand', 'الربط يدويًا')}</summary>
                            <p className="mt-2">{tr('In the settings of the number at Twilio, write these two addresses with the POST method.', 'في إعدادات الرقم داخل تويليو، اكتب هذين العنوانين بطريقة POST.')}</p>
                            <dl className="mt-2 space-y-1.5">
                                <dt>{tr('When a call comes in', 'عند ورود مكالمة')}</dt><dd dir="ltr" className="select-all [overflow-wrap:anywhere] text-carbon-900">{data.voice_url}</dd>
                                <dt>{tr('When the call status changes', 'عند تغير حالة المكالمة')}</dt><dd dir="ltr" className="select-all [overflow-wrap:anywhere] text-carbon-900">{data.status_url}</dd>
                            </dl>
                        </details>
                    )}
                </div>
            </Panel>
            <Panel split title={tr('Phone assistant', 'مساعد الهاتف')} sub={tr('Who answers your phone numbers, and how.', 'من يرد على أرقامك، وكيف.')} action={manager ? <Button size="sm" variant="secondary" onClick={() => persona()}><Plus size={14} />{tr('New assistant', 'مساعد جديد')}</Button> : undefined}>
                {!data.configs.length ? <p className="text-body-sm text-carbon-500">{tr('None yet. A simple assistant with your business name answers until you add one.', 'لا يوجد بعد. يرد مساعد بسيط باسم نشاطك حتى تضيف واحدًا.')}</p> : (
                    <ul className="divide-y divide-carbon-100 text-body-sm">
                        {data.configs.map((c: Row) => (
                            <li key={c.config_id} className="flex items-start justify-between gap-2 py-3 first:pt-0 last:pb-0">
                                <span className="min-w-0"><span className="flex flex-wrap items-center gap-2"><Phone size={14} aria-hidden /><b dir="auto" className="[overflow-wrap:anywhere]">{c.name}</b><Badge tone={c.is_active ? 'good' : 'neutral'}>{c.is_active ? tr('Active', 'يعمل') : tr('Off', 'متوقف')}</Badge></span>
                                    <span className="mt-1 block text-xs text-carbon-500">{[TONGUES.some(([k]) => k === c.language) ? label(TONGUES, c.language) : c.language, c.record_calls && say(['Records calls', 'يسجل المكالمات']), !c.autopilot && say(['Only takes messages', 'يستقبل الرسائل فقط'])].filter(Boolean).join(' · ')}</span>
                                    {c.greeting && <span dir="auto" className="mt-1 line-clamp-2 text-carbon-700">{c.greeting}</span>}
                                </span>
                                {manager && <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Edit', 'تعديل')} ${c.name}`} onClick={() => persona(c)}><Pencil size={15} /></Button>}
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>
        </>
    );
}
