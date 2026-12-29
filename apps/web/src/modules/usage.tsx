'use client';

import axios from 'axios';
import { Coins, Cpu, Download, Image as ImageIcon, Sparkles } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import Tabs from '@components/UI/Tabs';
import { Bars, Columns, Form, Loading, Option, Row, saveCsv, Section, useApi, useRun, useWords } from './kit';

export const FEATURES: readonly Option[] = [
    ['content', ['Posts and strategy', 'المحتوى والاستراتيجية']], ['ads', ['Ads', 'الإعلانات']], ['marketing', ['Emails and reports', 'الرسائل والتقارير']], ['inbox', ['Inbox', 'صندوق الوارد']], ['sales', ['Sales CRM', 'المبيعات']], ['hr', ['HR', 'الموارد البشرية']], ['legal', ['Legal Advisor', 'المستشار القانوني']],
    ['support', ['Customer Support', 'دعم العملاء']], ['calls', ['AI Call Center', 'مركز الاتصال']], ['website', ['Website', 'الموقع']], ['google', ['Google Scoring', 'تقييم جوجل']], ['reputation', ['Reputation', 'السمعة']],
    ['automations', ['Automations', 'الأتمتة']], ['agent', ['AI Agent', 'الوكيل الذكي']], ['other', ['Other', 'أخرى']],
];

function Body() {
    const { tr, num, label, day, lang } = useWords();
    const [days, setDays] = useState<'7' | '30' | '90'>('30');
    const { data, error, reload } = useApi<Row>(`/api/usage?days=${days}`);
    const { busy, run, notice } = useRun();
    if (!data) return <Loading error={error} reload={reload} />;
    const usd = (n: number) => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: n < 1 ? 4 : 2 }).format(n);
    const calls = (n: number) => tr(`${num(n)} requests`, `${num(n)} طلب`);
    const w = data.workspace;
    const parts = [data.monthly_limit ? data.month_calls / data.monthly_limit : 0, data.monthly_budget ? data.month_cost / data.monthly_budget : 0];
    const share = Math.max(...parts);
    const save = () => void run('csv', async () => {
        const { rows } = (await axios.get<Row>(`/api/usage/rows?days=${days}`)).data;
        const head = ['day', 'person', 'section', 'model', 'requests', 'input_tokens', 'output_tokens', 'images', 'cost_usd'];
        saveCsv(`ai-usage-${days}-days`, [head, ...rows.map((r: Row) => head.map((h) => r[h]))]);
    });
    return (
        <div className="space-y-5">
            {share >= 0.8 && <p role="alert" className="rounded-xl bg-error-bg px-4 py-3 text-body-sm text-red-800 dark:text-red-300">{share >= 1 ? tr('This month’s limit is used up, so the AI has stopped. Raise the limit below to go on.', 'انتهى حد هذا الشهر فتوقف الذكاء الاصطناعي. ارفع الحد بالأسفل للمتابعة.') : tr(`${num(share * 100)}% of this month’s limit is used.`, `استُخدم ${num(share * 100)}% من حد هذا الشهر.`)}</p>}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <Tabs className="mb-0 min-w-56 flex-1" ariaLabel={tr('Period', 'الفترة')} active={days} onChange={setDays} tabs={(['7', '30', '90'] as const).map((d) => ({ key: d, label: tr(`${d} days`, `${d} يومًا`) }))} />
                <Button size="sm" variant="secondary" loading={busy === 'csv'} onClick={save}><Download size={14} />{tr('Save as CSV', 'حفظ CSV')}</Button>
            </div>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <KpiCard accent="neutral" icon={Sparkles} label={tr('AI requests', 'طلبات الذكاء الاصطناعي')} value={num(data.calls)} />
                <KpiCard accent="neutral" icon={Cpu} label={tr('Tokens', 'التوكنز')} value={new Intl.NumberFormat('en', { notation: 'compact' }).format(data.tokens)} />
                <KpiCard accent="neutral" icon={ImageIcon} label={tr('Images', 'الصور')} value={num(data.images)} />
                <KpiCard accent="neutral" icon={Coins} label={tr('Estimated cost', 'التكلفة التقديرية')} value={<span dir="ltr" className="block text-lg sm:text-2xl rtl:text-end">{usd(data.cost)}</span>} hint={data.unpriced ? tr(`${data.unpriced} requests without a known price`, `${data.unpriced} طلب بلا سعر معروف`) : undefined} />
            </div>
            <Panel title={tr('Requests by day', 'الطلبات يوميًا')}><Columns title={tr('Requests by day', 'الطلبات يوميًا')} series={[tr('Requests', 'الطلبات')]} rows={data.daily.map((d: Row) => ({ name: day(d.day), values: [d.calls] }))} format={(n) => num(n)} /></Panel>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                <Panel title={tr('By section', 'حسب القسم')}><Bars rows={data.by_feature.map((f: Row) => ({ name: label(FEATURES, f.name), value: f.calls, text: `${calls(f.calls)} · ${usd(f.cost)}` }))} empty={tr('No AI was used in this period.', 'لم يُستخدم الذكاء الاصطناعي في هذه الفترة.')} /></Panel>
                <Panel title={tr('By person', 'حسب الشخص')}><Bars rows={data.by_person.map((f: Row) => ({ name: f.name === '-' ? tr('Automatic', 'تلقائي') : f.name, value: f.calls, text: `${calls(f.calls)} · ${usd(f.cost)}` }))} empty="—" /></Panel>
                <Panel title={tr('By model', 'حسب النموذج')}><Bars rows={data.by_model.map((f: Row) => ({ name: f.name, value: f.calls, text: calls(f.calls) }))} empty="—" /></Panel>
            </div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('Monthly limit', 'الحد الشهري')} sub={data.monthly_limit === null ? tr(`${calls(data.month_calls)} this month, no limit.`, `${calls(data.month_calls)} هذا الشهر، بلا حد.`) : tr(`${num(data.month_calls)} of ${num(data.monthly_limit)} this month.`, `${num(data.month_calls)} من ${num(data.monthly_limit)} هذا الشهر.`)}>
                    <dl className="mb-5 space-y-2.5 text-body-sm">
                        {([[tr('Spent this month', 'أُنفق هذا الشهر'), usd(data.month_cost)], [tr('At this pace, by the end of the month', 'بهذا المعدل حتى نهاية الشهر'), `${calls(data.forecast.calls)} · ${usd(data.forecast.cost)}`]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-carbon-500">{k}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}
                    </dl>
                    <Form key={`${data.monthly_limit}-${data.monthly_budget}-${data.person_limit}`} keepEmpty initial={{ ai_monthly_limit: data.monthly_limit, ai_monthly_budget: data.monthly_budget, ai_person_limit: data.person_limit }} fields={[{ name: 'ai_monthly_limit', label: ['Stop AI after this many requests a month', 'أوقف الذكاء الاصطناعي بعد هذا العدد من الطلبات شهريًا'], type: 'number', step: '1', hint: ['Empty means no limit.', 'اتركه فارغًا لعدم وضع حد.'] }, { name: 'ai_monthly_budget', label: ['Stop AI after spending this many dollars a month', 'أوقف الذكاء الاصطناعي بعد إنفاق هذا المبلغ بالدولار شهريًا'], type: 'number', hint: ['Counted from the estimated cost. The admins are told at 80% and at 100%.', 'يُحسب من التكلفة التقديرية. يُنبَّه المديرون عند 80% و100%.'] }, { name: 'ai_person_limit', label: ['Most requests for one person a month', 'أقصى عدد طلبات للشخص الواحد شهريًا'], type: 'number', step: '1' }]} save={(body) => axios.put('/api/business-settings', body)} onDone={() => { notice(tr('Saved.', 'تم الحفظ.')); reload(); }} />
                </Panel>
                <Panel title={tr('Workspace this month', 'مساحة العمل هذا الشهر')}>
                    <dl className="space-y-2.5 text-body-sm">
                        {([[tr('Posts published', 'منشورات نُشرت'), num(w.posts)], [tr('Messages sent', 'رسائل أُرسلت'), num(w.messages)], [tr('Files stored', 'ملفات محفوظة'), `${num(w.files)} · ${num(w.storage / 1_048_576, 1)} MB`], [tr('Team members', 'أعضاء الفريق'), num(w.members)], [tr('Connected channels', 'قنوات مربوطة'), num(w.channels)], [tr('Plan', 'الباقة'), w.plan]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-carbon-500">{k}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}
                    </dl>
                </Panel>
            </div>
        </div>
    );
}

export default function Usage() {
    return <Section admin module="usage">{() => <Body />}</Section>;
}
