'use client';

/** Companies that somebody recommended, and what the person gets for it. */
import { Award, Building2, Percent, Trophy } from 'lucide-react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Badge, Bars, Field, Option, patch, Records, Row, Tone, useApi, useRun, useWords } from './kit';

const TYPES: readonly Option[] = [['customer', ['Customer', 'عميل']], ['partner', ['Partner', 'شريك']], ['vendor', ['Vendor', 'مورّد']], ['talent', ['Talent', 'كفاءة للتوظيف']]];
const STATUSES: readonly Option[] = [['new', ['New', 'جديد']], ['contacted', ['Contacted', 'تم التواصل']], ['in_review', ['In review', 'قيد المراجعة']], ['won', ['Won', 'نجح']], ['lost', ['Lost', 'لم ينجح']]];
const TONE: Record<string, Tone> = { new: 'info', contacted: 'neutral', in_review: 'warn', won: 'good', lost: 'bad' };
const FIELDS: Field[] = [
    { name: 'company', label: ['Company', 'الشركة'], required: true, half: true }, { name: 'contact', label: ['Contact person', 'مسؤول التواصل'], half: true },
    { name: 'type', label: ['Type', 'النوع'], type: 'select', options: TYPES, half: true }, { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: STATUSES, half: true },
    { name: 'referred_by', label: ['Recommended by', 'رشّحها'], half: true }, { name: 'reward', label: ['Reward', 'المكافأة'], type: 'number', step: '1', half: true },
    { name: 'note', label: ['Note', 'ملاحظة'], type: 'textarea', rows: 3 },
];

export function Referrals({ currency }: { currency: string }) {
    const { tr, say, label, num, money } = useWords();
    const { data, reload } = useApi<Row>('/api/records/referrals?all=1');
    const { busy, run } = useRun();
    const all: Row[] = data?.data ?? [];
    const won = all.filter((r) => r.status === 'won');
    const sum = (rows: Row[]) => rows.reduce((s, r) => s + r.reward, 0);
    const open = all.filter((r) => !['won', 'lost'].includes(r.status));
    const bars = (options: readonly Option[], key: string) => options.map(([v, words]) => { const n = all.filter((r) => r[key] === v).length; return { name: say(words), value: n, text: num(n) }; }).filter((r) => r.value);
    const people = Object.entries(all.reduce<Record<string, number>>((m, r) => (r.referred_by ? { ...m, [r.referred_by]: (m[r.referred_by] ?? 0) + 1 } : m), {})).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const nothing = tr('Nothing to show yet.', 'لا يوجد ما يُعرض بعد.');
    return (
        <div className="space-y-5">
            {all.length > 0 && (
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                    <KpiCard accent="neutral" icon={Building2} label={tr('Companies', 'الشركات')} value={num(all.length)} />
                    <KpiCard accent="neutral" icon={Trophy} label={tr('Won', 'نجحت')} value={num(won.length)} />
                    <KpiCard accent="neutral" icon={Percent} label={tr('Success rate', 'نسبة النجاح')} value={`${Math.round((won.length / all.length) * 100)}%`} />
                    <KpiCard accent="neutral" icon={Award} label={tr('Rewards earned', 'مكافآت مستحقة')} value={money(sum(won), currency)} hint={tr(`${money(sum(open), currency)} still open`, `${money(sum(open), currency)} لم تُحسم بعد`)} />
                </div>
            )}
            <Records
                resource="referrals" fields={FIELDS} add={['Add a company', 'إضافة شركة']} onChanged={reload}
                empty={['No companies yet. Write down who recommended a company, and what they get when it works out.', 'لا توجد شركات بعد. سجّل من رشّح الشركة وما يستحقه عند النجاح.']}
                filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATUSES }, { name: 'type', label: ['Type', 'النوع'], options: TYPES }]}
                columns={[
                    { key: 'company', label: ['Company', 'الشركة'] },
                    { key: 'contact', label: ['Contact person', 'مسؤول التواصل'], render: (r) => <span dir="auto">{r.contact ?? '—'}</span> },
                    { key: 'type', label: ['Type', 'النوع'], render: (r) => label(TYPES, r.type) },
                    { key: 'referred_by', label: ['Recommended by', 'رشّحها'], render: (r) => <span dir="auto">{r.referred_by ?? '—'}</span> },
                    { key: 'reward', label: ['Reward', 'المكافأة'], end: true, render: (r) => (r.reward ? money(r.reward, currency) : '—') },
                    { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={TONE[r.status]}>{label(STATUSES, r.status)}</Badge> },
                ]}
                actions={(r, again) => !['won', 'lost'].includes(r.status) && <Button size="sm" variant="secondary" loading={busy === r.id} onClick={() => void run(r.id, () => patch(`/api/records/referrals/${r.id}`, { status: 'won' })).then(again)}>{tr('Mark as won', 'تسجيل نجاح')}</Button>}
            />
            {all.length > 0 && (
                <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                    <Panel title={tr('By status', 'حسب الحالة')}><Bars empty={nothing} rows={bars(STATUSES, 'status')} /></Panel>
                    <Panel title={tr('By type', 'حسب النوع')}><Bars empty={nothing} rows={bars(TYPES, 'type')} /></Panel>
                    <Panel title={tr('Who recommends most', 'الأكثر ترشيحًا')}><Bars empty={nothing} rows={people.map(([name, value]) => ({ name, value, text: num(value) }))} /></Panel>
                </div>
            )}
        </div>
    );
}
