'use client';

/** Questions about the stock, asked only on a press. The AI may warn; buying and moving stay with people. */
import { Select } from '@components/Controls';
import { Send, Sparkles } from 'lucide-react';
import { FormEvent, ReactNode, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, inputClass, Option, Row, useRun, useWords, Words } from '../kit';
import { aiNote } from '../leads';
import { places } from '../products/store';
import { Code } from '../products/table';

const ANALYSES: readonly Option[] = [['demand_prediction', ['What will sell', 'توقع الطلب']], ['anomaly_detection', ['What looks wrong', 'ما يبدو غير طبيعي']], ['space_optimization', ['Better use of space', 'استغلال المساحة']], ['reorder_suggestions', ['What to buy', 'ما يجب شراؤه']]];
const ACTIONS: readonly Option[] = [['alert', ['Alert', 'تنبيه']], ['expiry_warning', ['Expiry', 'صلاحية']], ['reorder', ['Buy again', 'إعادة طلب']], ['redistribute', ['Move stock', 'نقل مخزون']], ['price_adjust', ['Change a price', 'تعديل سعر']]];

function List({ title, items }: { title: Words; items?: ReactNode[] }) {
    const { say } = useWords();
    if (!items?.length) return null;
    return <div className="space-y-1"><h3 className="text-xs font-semibold text-carbon-500">{say(title)}</h3><ul dir="auto" className="list-disc space-y-1 ps-5 text-body-sm text-carbon-700 [overflow-wrap:anywhere]">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></div>;
}

function Answer({ r }: { r: Row }) {
    const { tr, num, label } = useWords();
    const { result = {} } = r;
    const score = (text: string, value: unknown) => value !== undefined && <p className="text-body-sm text-carbon-600">{text} <b className="tabular-nums text-carbon-900">{num(value as number)} / 100</b></p>;
    return (
        <div className="space-y-4">
            {r.summary && <p dir="auto" className="whitespace-pre-line text-body-sm text-carbon-900">{r.summary}</p>}
            {score(tr('Health of the warehouse:', 'حالة المستودع:'), r.health_score)}{score(tr('Risk:', 'المخاطر:'), result.risk_score)}{score(tr('Use of space:', 'استغلال المساحة:'), result.overall_efficiency)}
            <List title={['Next 30 days', 'الثلاثون يومًا القادمة']} items={result.predictions?.map((p: Row) => <><Code>{p.sku}</Code> · {num(p.predicted_demand)} ({num(Math.round(p.confidence * 100))}%)</>)} />
            <List title={['Found', 'ما وُجد']} items={result.anomalies?.map((a: Row) => a.description || a.type)} />
            <List title={['To buy', 'للشراء']} items={result.reorder_list?.map((l: Row) => <><Code>{l.sku}</Code> · {num(l.quantity)}{l.reason && ` · ${l.reason}`}</>)} />
            <List title={['Ideas', 'أفكار']} items={result.suggestions} />
            <List title={['Already told the team', 'تم تنبيه الفريق']} items={r.executed?.map((a: Row) => a.reason)} />
            <List title={['Highlights', 'أبرز النقاط']} items={r.highlights} /><List title={['Critical', 'عاجل']} items={r.critical_issues} /><List title={['To do', 'المطلوب']} items={r.action_items} /><List title={['Risks', 'المخاطر']} items={r.risks} />
            <List title={['Recommended', 'التوصيات']} items={r.recommendations?.map((x: string | Row) => (typeof x === 'string' ? x : <><Badge>{label(ACTIONS, x.type)}</Badge> {x.reason}</>))} />
        </div>
    );
}

export function Assistant() {
    const { tr, say, lang } = useWords();
    const { busy, run } = useRun();
    const [text, setText] = useState('');
    const [talk, setTalk] = useState<{ q: string; a: string; bad?: boolean }[]>([]);
    const [kind, setKind] = useState('demand_prediction');
    const [answer, setAnswer] = useState<Record<string, Row>>({});
    const ask = (e: FormEvent) => {
        e.preventDefault();
        const q = text.trim();
        if (!q) return;
        void run('chat', () => places('ai_chat', { message: q, language: lang })).then((r) => { if (!r) return; setTalk((all) => [...all, { q, a: r.ai_failure ? aiNote(tr, r) : r.reply, bad: r.ai_failure }]); if (!r.ai_failure) setText(''); });
    };
    const get = (key: string, action: string, input: object = {}) => void run(key, () => places(action, { ...input, language: lang })).then((r) => r && setAnswer((all) => ({ ...all, [key]: r })));
    const shown = (key: string, empty: string) => {
        const r = answer[key];
        if (!r) return <p className="text-body-sm text-carbon-500">{empty}</p>;
        if (r.ai_failure) return <p role="alert" className="rounded-lg bg-warning-bg px-3 py-2 text-body-sm text-warning">{aiNote(tr, r)}</p>;
        if (r.skipped) return <p className="text-body-sm text-carbon-600">{tr('Today’s report was already sent. Look in the notifications.', 'أُرسل تقرير اليوم بالفعل. راجع الإشعارات.')}</p>;
        return <Answer r={r} />;
    };
    const go = (key: string, label: string, act: () => void) => <Button size="sm" variant="secondary" loading={busy === key} onClick={act}><Sparkles size={14} />{label}</Button>;
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <Panel title={tr('Ask about the stock', 'اسأل عن المخزون')}>
                <div className="space-y-4">
                    {talk.map((t, i) => <div key={i} className="space-y-1.5 text-body-sm"><p dir="auto" className="font-medium text-carbon-900 [overflow-wrap:anywhere]">{t.q}</p><p dir="auto" role={t.bad ? 'alert' : undefined} className="whitespace-pre-line text-carbon-600 [overflow-wrap:anywhere]">{t.a}</p></div>)}
                    <form onSubmit={ask} className="flex gap-2">
                        <input dir="auto" maxLength={2000} aria-label={tr('Your question', 'سؤالك')} placeholder={tr('What should I buy this week?', 'ماذا أشتري هذا الأسبوع؟')} value={text} onChange={(e) => setText(e.target.value)} className={cn(inputClass, 'h-10')} />
                        <Button type="submit" loading={busy === 'chat'} disabled={!text.trim()} aria-label={tr('Ask', 'اسأل')}><Send size={16} className="rtl:-scale-x-100" /></Button>
                    </form>
                </div>
            </Panel>
            <Panel title={tr('Analysis', 'تحليل')} action={go('analysis', tr('Analyse', 'حلّل'), () => get('analysis', 'ai_analysis', { analysis_type: kind }))}>
                <div className="space-y-4">
                    <Select aria-label={tr('Kind of analysis', 'نوع التحليل')} value={kind} onChange={(e) => setKind(e.target.value)} className={cn(inputClass, 'h-10')}>{ANALYSES.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</Select>
                    {shown('analysis', tr('Choose a question and press Analyse.', 'اختر السؤال واضغط حلّل.'))}
                </div>
            </Panel>
            <Panel title={tr('What needs doing now', 'المطلوب الآن')} sub={tr('It may warn your team. Buying and moving wait for you.', 'قد ينبّه فريقك. الشراء والنقل ينتظران قرارك.')} action={go('manage', tr('Check now', 'افحص الآن'), () => get('manage', 'ai_auto_manage'))}>{shown('manage', tr('Press Check now.', 'اضغط افحص الآن.'))}</Panel>
            <Panel title={tr('Daily report', 'التقرير اليومي')} action={go('report', tr('Write it', 'اكتبه'), () => get('report', 'daily_briefing'))}>{shown('report', tr('One report in twelve hours, also in the notifications of the admins.', 'تقرير واحد كل 12 ساعة، ويصل أيضًا إلى إشعارات المسؤولين.'))}</Panel>
        </div>
    );
}
