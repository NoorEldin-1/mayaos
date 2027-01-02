'use client';

import { askFirst } from '@components/UI/Ask';
import { FlaskConical, Pencil, Plus, RotateCw, Trash2, Workflow } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import KpiCard from '@components/UI/KpiCard';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Badge, Empty, type Field, Form, Loading, type Option, type Row, type Tone, useDialogs, useIsAdmin, useRun, useWords } from '../kit';
import { localize, messageOf } from '../messages';
import { PRIORITY } from '../shared';
import { automations } from './flow';

const TRIGGERS: readonly Option[] = [['message_received', ['A customer writes', 'كتب عميل']], ['invoice_overdue', ['An invoice is overdue', 'تأخر سداد فاتورة']], ['negative_review', ['A negative review arrives', 'وصل رأي سلبي']], ['scheduled', ['At a set time', 'في موعد متكرر']], ['manual', ['Only when I press Run', 'عندما أضغط تشغيل فقط']]];
const ACTIONS: readonly Option[] = [['notify', ['Notify the admins', 'تنبيه المديرين']], ['create_task', ['Create a task', 'إنشاء مهمة']], ['send_reply', ['Send a reply', 'إرسال رد']], ['send_reminder', ['Send a reminder', 'إرسال تذكير']], ['route_to_support', ['Hand it to support', 'تحويلها إلى الدعم']]];
const CHECKS: readonly Option[] = [['always', ['Always', 'دائمًا']], ['keyword', ['The message has this word', 'الرسالة فيها هذه الكلمة']], ['amount_gte', ['The amount is at least', 'المبلغ لا يقل عن']], ['amount_lte', ['The amount is at most', 'المبلغ لا يزيد عن']], ['days_overdue_gte', ['Late by this many days or more', 'متأخرة بهذا العدد من الأيام أو أكثر']]];
const EVERY: readonly Option[] = [['hourly', ['Every hour', 'كل ساعة']], ['daily', ['Every day', 'كل يوم']], ['weekly', ['Every week', 'كل أسبوع']], ['once', ['Once', 'مرة واحدة']]];
const OUTCOME: readonly Option[] = [['dispatched', ['Done', 'تمت']], ['simulated', ['Tried only', 'تجربة فقط']], ['skipped', ['Did not fit', 'لم تنطبق']], ['failed', ['Failed', 'فشلت']]];
/** What the server notes about a check, in words people use. */
const REASONS: [RegExp, en: string, ar: string][] = [
    [/^keyword \[(.*)\] not found$/s, 'the message does not have “$1”', 'الرسالة ليس فيها «$1»'], [/^empty keyword/, 'the word is empty', 'الكلمة فارغة'], [/^amount (below|above) threshold$/, 'the amount does not fit', 'المبلغ لا ينطبق'], [/^not overdue enough$/, 'it is not late enough', 'لم تتأخر بما يكفي'],
    [/^(failed|unknown|malformed|NOT group|OR:)/, 'the check is not true', 'الشرط غير متحقق'], [/^notification created$/, 'the admins were told', 'نُبّه المديرون'], [/^task .+ created$/, 'a task was made', 'أُنشئت مهمة'], [/^routed to support/, 'handed to support', 'حُوّلت إلى الدعم'],
    [/^sent (via|in) .+$/, 'sent', 'أُرسلت'], [/^send blocked: .+$/, 'the message was held back', 'لم تُرسل الرسالة'], [/^message_template is empty$/, 'there is no text to send', 'لا يوجد نص للإرسال'], [/^no recipient resolved for send$/, 'there is nobody to send it to', 'لا يوجد من تُرسل إليه'],
];
const reasonOf = (text: string, lang: 'en' | 'ar'): string => {
    const found = REASONS.find(([pattern]) => pattern.test(text));
    return found ? found[lang === 'ar' ? 2 : 1].replace('$1', () => found[0].exec(text)?.[1] ?? '') : localize(text, lang);
};
const TONE: Record<string, Tone> = { dispatched: 'good', simulated: 'info', skipped: 'neutral', failed: 'bad' };

const FIELDS: Field[] = [
    { name: 'name', label: ['Name', 'الاسم'], required: true },
    { name: 'trigger_type', label: ['When', 'عندما'], type: 'select', options: TRIGGERS },
    { name: 'frequency', label: ['How often', 'كل متى'], type: 'select', options: EVERY, when: (v) => v.trigger_type === 'scheduled' },
    { name: 'check', label: ['Only if', 'فقط إذا'], type: 'select', options: CHECKS, half: true, when: (v) => v.trigger_type !== 'scheduled' },
    { name: 'check_value', label: ['Word or number', 'الكلمة أو الرقم'], half: true, required: true, when: (v) => v.trigger_type !== 'scheduled' && v.check !== 'always' },
    { name: 'action_type', label: ['Do this', 'نفّذ هذا'], type: 'select', options: ACTIONS },
    { name: 'title', label: ['Title', 'العنوان'], hint: ['Empty takes the name of the rule.', 'اتركه فارغًا لاستخدام اسم القاعدة.'], when: (v) => v.action_type !== 'route_to_support' },
    { name: 'content', label: ['Text', 'النص'], type: 'textarea', hint: ['{{contact_name}} is the name of the person and {{content}} what they wrote.', '{{contact_name}} اسم الشخص و{{content}} ما كتبه.'], when: (v) => v.action_type !== 'route_to_support' },
    { name: 'priority', label: ['Priority', 'الأولوية'], type: 'select', options: PRIORITY, when: (v) => v.action_type === 'create_task' },
    { name: 'is_test_mode', label: ['Test mode: write down what it would do, and do nothing', 'وضع التجربة: تسجيل ما كانت ستفعله دون تنفيذه'], type: 'switch' },
];
const toForm = (r: Row): Row => ({ ...r, frequency: r.trigger_config?.frequency ?? 'daily', check: r.conditions?.[0]?.type ?? 'always', check_value: r.conditions?.[0]?.value ?? '', title: r.action_config?.title, content: r.action_config?.content, priority: r.action_config?.priority ?? 'normal' });
const toRule = ({ frequency, check, check_value, title, content, priority, ...v }: Row, old: Row = {}): Row => ({
    name: v.name, trigger_type: v.trigger_type, action_type: v.action_type, is_test_mode: v.is_test_mode ?? false, trigger_config: frequency ? { frequency } : null,
    // The first check is the one asked about; a rule made elsewhere may have more.
    conditions: check && check !== 'always' ? [{ type: check, value: check_value }, ...(old.conditions ?? []).slice(1)] : [], action_config: { ...(old.action_config?.channel ? { channel: old.action_config.channel } : {}), ...(title ? { title } : {}), ...(content ? { content } : {}), ...(priority ? { priority } : {}) },
});

/** What the rule would do with an example. */
function Trial({ rule }: { rule: Row }) {
    const { tr, lang } = useWords();
    const [answer, setAnswer] = useState<Row | null>(null);
    const fields: Field[] = [{ name: 'contact_name', label: ['Name', 'الاسم'], half: true }, { name: 'amount', label: ['Amount', 'المبلغ'], type: 'number', half: true }, { name: 'days_overdue', label: ['Days late', 'أيام التأخير'], type: 'number', half: true }, { name: 'content', label: ['What they wrote', 'نص الرسالة'], type: 'textarea', rows: 2 }];
    return (
        <Form fields={fields} submit={tr('Show what happens', 'اعرض ما سيحدث')} save={(v) => automations('test_run', { automation_id: rule.automation_id, ...v })} onDone={(r) => setAnswer(r.preview)}>
            {answer && (
                <div aria-live="polite" className="rounded-lg bg-carbon-50 p-3 text-body-sm">
                    <p className="font-medium">{answer.would_match ? tr('It would start.', 'ستعمل القاعدة.') : `${tr('It would not start:', 'لن تعمل القاعدة:')} ${reasonOf(answer.reason, lang)}`}</p>
                    {answer.would_match && answer.rendered_message && <p dir="auto" className="mt-1 whitespace-pre-wrap text-carbon-600">{answer.rendered_message}</p>}
                </div>
            )}
        </Form>
    );
}

/** The simple rules: one thing that happens, one check, one answer. */
export default function Rules() {
    const { tr, label, num, moment, lang } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const [data, setData] = useState<{ rules: Row[]; numbers: Row; log: Row[] } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const reload = useCallback(() => {
        Promise.all([automations('list_rules'), automations('get_dashboard'), automations('get_activity_log')]).then(([a, numbers, c]) => { setData({ rules: a.rules, numbers, log: c.log }); setError(null); }, (e: unknown) => setError(messageOf(e, lang)));
    }, [lang]);
    useEffect(reload, [reload]);
    if (!data) return <Loading error={error} reload={reload} />;
    const { rules, numbers, log } = data;
    const edit = (rule?: Row) => dialogs.form(rule ? tr('Edit rule', 'تعديل القاعدة') : tr('New rule', 'قاعدة جديدة'), { fields: FIELDS, initial: rule ? toForm(rule) : { is_test_mode: true }, save: (v) => automations(rule ? 'update_rule' : 'create_rule', { ...toRule(v, rule), ...(rule ? { automation_id: rule.automation_id } : {}) }), onDone: reload });
    const about = (r: Row) => [label(TRIGGERS, r.trigger_type), ...(r.trigger_type === 'scheduled' ? [label(EVERY, r.trigger_config?.frequency ?? 'daily')] : []), ...(r.conditions ?? []).filter((c: Row) => c.type !== 'always').map((c: Row) => `${label(CHECKS, c.type)} ${c.value ?? ''}`)].join(' · ');
    return (
        <div className="space-y-6">
            <p className="max-w-2xl text-pretty text-body-sm text-carbon-600">{tr('One thing that happens, one check and one answer. For more than that, draw a flow.', 'حدث واحد وشرط واحد ورد واحد. لأكثر من ذلك ارسم مسارًا.')}</p>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard label={tr('Rules', 'القواعد')} value={num(numbers.total_rules)} />
                <KpiCard label={tr('Turned on', 'المفعّلة')} value={num(numbers.active_rules)} />
                <KpiCard label={tr('In test mode', 'في وضع التجربة')} value={num(numbers.test_mode_rules)} />
                <KpiCard label={tr('Done in 24 hours', 'نُفّذت خلال 24 ساعة')} value={num(numbers.fired_24h)} />
            </div>
            {admin && <div className="flex flex-wrap justify-end gap-2">
                {!rules.length && <Button variant="secondary" loading={busy === 'seed'} onClick={() => void run('seed', () => automations('seed_default_rules'), tr('Five rules were added. They are off, and in test mode.', 'أُضيفت خمس قواعد. كلها متوقفة وفي وضع التجربة.')).then(reload)}>{tr('Add the usual rules', 'إضافة القواعد المعتادة')}</Button>}
                <Button onClick={() => edit()}><Plus size={16} />{tr('New rule', 'قاعدة جديدة')}</Button>
            </div>}
            {!rules.length ? <Empty icon={<Workflow size={20} />} text={tr('No rules yet.', 'لا توجد قواعد بعد.')} /> : (
                <ul className="space-y-3">
                    {rules.map((r) => (
                        <li key={r.automation_id} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-carbon-200 bg-card p-4">
                            <div className="min-w-0 flex-1 basis-56">
                                <p dir="auto" className="font-semibold [overflow-wrap:anywhere]">{r.name}</p>
                                <p className="mt-0.5 text-body-sm text-carbon-600">{about(r)}</p>
                                <p className="mt-0.5 text-body-sm text-carbon-600">{label(ACTIONS, r.action_type)}</p>
                                <p className="mt-0.5 text-xs text-carbon-500">{tr(`${r.success_count} of ${r.runs} arrived`, `نجح ${r.success_count} من ${r.runs}`)}{r.last_run_at && ` · ${moment(r.last_run_at)}`}</p>
                            </div>
                            {r.is_test_mode && <Badge tone="info">{tr('Test mode', 'وضع التجربة')}</Badge>}
                            <Badge tone={r.enabled ? 'good' : 'neutral'}>{r.enabled ? tr('On', 'مفعّلة') : tr('Off', 'متوقفة')}</Badge>
                            {admin && (
                                <div className="flex items-center gap-1">
                                    <Button size="sm" variant="secondary" loading={busy === r.automation_id} onClick={() => void (r.enabled ? askFirst({ title: tr(`Turn off “${r.name}”?`, `إيقاف «${r.name}»؟`), text: tr('It no longer starts by itself, and what it did for you has to be done by hand until you turn it on.', 'لن تبدأ من نفسها، وستحتاج إلى القيام بعملها يدويًا حتى تفعّلها من جديد.'), action: tr('Turn off', 'إيقاف') }) : Promise.resolve(true)).then((yes) => (yes ? run(r.automation_id, () => automations('toggle_rule', { automation_id: r.automation_id, enabled: !r.enabled })).then(reload) : undefined))}>{r.enabled ? tr('Turn off', 'إيقاف') : tr('Turn on', 'تفعيل')}</Button>
                                    <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Try', 'تجربة')}: ${r.name}`} onClick={() => dialogs.open(r.name, <Trial rule={r} />)}><FlaskConical size={15} /></Button>
                                    <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Edit', 'تعديل')}: ${r.name}`} onClick={() => edit(r)}><Pencil size={15} /></Button>
                                    <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Delete', 'حذف')}: ${r.name}`} onClick={() => dialogs.remove(() => automations('delete_rule', { automation_id: r.automation_id }), r.name, reload)}><Trash2 size={15} /></Button>
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {log.length > 0 && (
                <Panel title={tr('What the rules did', 'ما الذي فعلته القواعد')} action={<Button size="sm" variant="secondary" onClick={reload}><RotateCw size={14} />{tr('Refresh', 'تحديث')}</Button>}>
                    <ul className="divide-y divide-carbon-100">
                        {log.map((l) => <li key={l.run_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-body-sm"><Badge tone={TONE[l.status]}>{label(OUTCOME, l.status)}</Badge><span dir="auto" className="min-w-0 flex-1 basis-40 font-medium">{l.rule_name ?? tr('Deleted rule', 'قاعدة محذوفة')}</span>{l.reason && l.status !== 'simulated' && <span dir="auto" className="text-xs text-carbon-500 [overflow-wrap:anywhere]">{reasonOf(l.reason, lang)}</span>}<time className="text-xs text-carbon-500">{moment(l.ran_at)}</time></li>)}
                    </ul>
                </Panel>
            )}
        </div>
    );
}
