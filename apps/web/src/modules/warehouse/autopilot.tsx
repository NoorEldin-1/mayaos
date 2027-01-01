'use client';

/** What the system may do in the warehouse by itself, and how far it may go. */
import { Check, DateInput } from '@components/Controls';
import { Play } from 'lucide-react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Field, Form, inputClass, Loading, Row, useRun, useWords, Words } from '../kit';
import { useAction } from '../products/list';
import { places } from '../products/store';

const MODES: readonly (readonly [string, Words, Words])[] = [
    ['off', ['Off', 'مغلق'], ['Nothing happens by itself.', 'لا يحدث شيء من تلقاء نفسه.']],
    ['semi_auto', ['Suggest', 'اقتراح'], ['Prepares purchases and warns. You approve.', 'يجهّز أوامر الشراء وينبّه، وأنت توافق.']],
    ['autopilot', ['Full autopilot', 'آلي بالكامل'], ['Approves purchases itself and sets expired goods aside.', 'يوافق على أوامر الشراء بنفسه ويعزل المنتهي.']],
];
const CHANNELS: readonly (readonly [string, Words])[] = [['whatsapp', ['WhatsApp', 'واتساب']], ['email', ['Email', 'البريد']], ['sms', ['SMS', 'رسالة نصية']]];
const n = (name: string, label: Words, hint?: Words): Field => ({ name, label, hint, type: 'number', step: '1', half: true, required: true });
const FIELDS: Field[] = [
    { name: 'mode', label: ['How much it does', 'مستوى العمل'], type: 'custom', render: (v, set) => <Modes value={v} onChange={set} /> },
    { name: 'auto_reorder_enabled', label: ['Prepare purchases for what ran low', 'تجهيز أوامر شراء لما قارب النفاد'], type: 'switch' }, { name: 'auto_redistribute_enabled', label: ['Warn when one warehouse is full and another has room', 'التنبيه عند امتلاء مستودع ووجود مكان في آخر'], type: 'switch' },
    { name: 'auto_move_expiring', label: ['Set expired goods aside (full autopilot only)', 'عزل المنتهي (في الوضع الآلي فقط)'], type: 'switch' }, { name: 'daily_briefing_enabled', label: ['Write a report every morning with AI', 'كتابة تقرير كل صباح بالذكاء الاصطناعي'], type: 'switch' },
    { name: 'briefing_time', label: ['Time of the report', 'موعد التقرير'], type: 'custom', half: true, when: (all) => Boolean(all.daily_briefing_enabled), render: (v, set) => <Clock value={v} onChange={set} /> },
    { name: 'briefing_channels', label: ['Also offer the report by', 'إتاحة التقرير أيضًا عبر'], type: 'custom', half: true, when: (all) => Boolean(all.daily_briefing_enabled), render: (v, set) => <Channels value={v || []} onChange={set} /> },
    n('expiry_alert_days', ['Warn before expiry (days)', 'التنبيه قبل الانتهاء (أيام)']), n('redistribute_threshold', ['A warehouse is full at (%)', 'يُعد المستودع ممتلئًا عند (%)']),
    n('confidence', ['How sure the AI must be (%)', 'درجة تأكد الذكاء الاصطناعي (%)'], ['Below this it only suggests.', 'أقل من ذلك يقترح فقط.']), n('max_notifications_per_day', ['Most alerts in a day', 'أقصى تنبيهات في اليوم']), n('max_actions_per_hour', ['Most alerts in an hour', 'أقصى تنبيهات في الساعة']),
];

function Modes({ value, onChange }: { value: string; onChange: (v: string) => void }) {
    const { say } = useWords();
    return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{MODES.map(([key, name, hint]) => (
            <label key={key} className={cn('flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5', value === key ? 'border-carbon-900' : 'border-carbon-200 hover:bg-carbon-50')}>
                <Check type="radio" name="mode" aria-label={say(name)} checked={value === key} onChange={() => onChange(key)} className="mt-1" />
                <span className="text-sm"><span className="font-medium text-carbon-900">{say(name)}</span><span className="block text-xs text-carbon-500">{say(hint)}</span></span>
            </label>
        ))}</div>
    );
}
function Clock({ value, onChange }: { value: string; onChange: (v: string) => void }) {
    const { tr } = useWords();
    return <DateInput type="time" required aria-label={tr('Time of the report', 'موعد التقرير')} value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-10')} />;
}
function Channels({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
    const { say } = useWords();
    return <div className="flex min-h-10 flex-wrap items-center gap-4">{CHANNELS.map(([key, name]) => <label key={key} className="flex items-center gap-2 text-sm"><Check type="checkbox" checked={value.includes(key)} onChange={(e) => onChange(e.target.checked ? [...value, key] : value.filter((v) => v !== key))} />{say(name)}</label>)}</div>;
}

const RESULT: readonly (readonly [string, Words])[] = [['reorder_items', ['Items put on a purchase', 'أصناف أُضيفت لأوامر شراء']], ['expiry_flagged', ['Items that expire soon', 'أصناف تقترب من الانتهاء']], ['quarantined', ['Items set aside', 'أصناف معزولة']], ['velocity_updated', ['Items whose speed was counted', 'أصناف حُسبت سرعتها']]];

export function Autopilot() {
    const { tr, say, num, moment } = useWords();
    const { busy, run, notice } = useRun();
    const { data, error, reload } = useAction('autopilot_settings_get', {});
    if (!data) return <Loading error={error} reload={reload} />;
    const s: Row = data.settings;
    // A round changes only its own results. The form starts again when the settings themselves changed.
    const { last_run_at, last_run_results, last_health_score, ...saved } = s; // eslint-disable-line @typescript-eslint/no-unused-vars
    const now = () => void run('now', () => places('automation_engine')).then((r) => {
        if (!r) return;
        notice(!r.skipped ? tr('The round is done.', 'انتهت الجولة.') : r.reason === 'already running' ? tr('A round is already running.', 'هناك جولة تعمل الآن.') : tr('Switch the autopilot on first.', 'شغّل الطيار الآلي أولًا.'));
        reload();
    });
    return (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-3">
            <Panel className="xl:col-span-2" title={tr('Settings', 'الإعدادات')}>
                <Form
                    key={JSON.stringify(saved)} fields={FIELDS} initial={{ ...s, confidence: Math.round(s.min_confidence_to_execute * 100) }}
                    save={({ confidence, ...body }) => places('autopilot_settings_update', { ...body, min_confidence_to_execute: confidence / 100 })}
                    onDone={() => { reload(); notice(tr('Saved.', 'تم الحفظ.')); }}
                />
            </Panel>
            <Panel title={tr('Last round', 'آخر جولة')} sub={s.last_run_at ? moment(s.last_run_at) : tr('It has not run yet. When it is on, it runs every half hour.', 'لم يعمل بعد. عند تشغيله يعمل كل نصف ساعة.')} action={<Button size="sm" variant="secondary" loading={busy === 'now'} disabled={s.mode === 'off'} onClick={now}><Play size={14} />{tr('Run now', 'تشغيل الآن')}</Button>}>
                {s.last_run_results ? <dl className="space-y-2 text-body-sm">{RESULT.map(([key, name]) => <div key={key} className="flex justify-between gap-4"><dt className="text-carbon-600">{say(name)}</dt><dd className="font-medium tabular-nums">{num(s.last_run_results[key] ?? 0)}</dd></div>)}</dl> : <p className="text-body-sm text-carbon-500">{tr('What it did appears here.', 'يظهر هنا ما قام به.')}</p>}
            </Panel>
        </div>
    );
}
