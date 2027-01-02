'use client';

import { Select } from '@components/Controls';
import { useMemo, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import { cn } from '@/lib/utils';
import { Badge, Empty, inputClass, Loading, Option, Row, Tone, useApi, useWords } from '../kit';
import { SearchBox } from './tenants';

const TYPES: readonly Option[] = [
    ['audit', ['Changes', 'التعديلات']], ['ai', ['AI calls', 'طلبات الذكاء الاصطناعي']], ['message', ['Messages', 'الرسائل']], ['blocked', ['Held back', 'رسائل محجوبة']], ['mail', ['Emails', 'البريد']], ['request', ['Requests', 'الطلبات']], ['error', ['Errors', 'الأخطاء']],
];
const DONE: readonly Option[] = [['executed', ['Done', 'تم']], ['failed', ['Failed', 'فشل']], ['refused', ['Refused', 'مرفوض']], ['skipped', ['Left out', 'لم يُنفذ']]];
const STEP = 50;

const toneOf = (r: Row): Tone => (r.type === 'error' || r.status === 'failed' || Number(r.status) >= 500 ? 'bad' : r.type === 'blocked' || r.status === 'refused' || Number(r.status) >= 400 ? 'warn' : r.status === 'executed' ? 'good' : 'neutral');
const shown = (v: unknown): string => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v));

/** The answer comes whole, so looking through it asks nothing more of the server. */
function Feed({ url, options, all, kpis, badge }: { url: string; options: readonly Option[]; all: string; kpis: readonly Option[]; badge: (r: Row) => string }) {
    const { tr, say, num, moment } = useWords();
    const { data, error, reload } = useApi<Row>(url);
    const [typed, setTyped] = useState('');
    const [kind, setKind] = useState('');
    const [most, setMost] = useState(STEP);
    const key = options === DONE ? 'status' : 'type';
    const rows = useMemo(() => {
        const q = typed.trim().toLowerCase();
        return ((data?.rows ?? []) as Row[]).filter((r) => (!kind || r[key] === kind) && (!q || [r.summary, r.by, r.workspace, r.detail?.label].join(' ').toLowerCase().includes(q)));
    }, [data, typed, kind, key]);
    if (!data) return <Loading error={error} reload={reload} />;
    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{kpis.map(([k, w]) => <KpiCard key={k} accent="neutral" label={say(w)} value={num(data.stats[k] ?? 0)} />)}</div>
            <div className="flex flex-wrap gap-2">
                <SearchBox value={typed} onChange={(v) => { setTyped(v); setMost(STEP); }} label={tr('Search in the list', 'ابحث في القائمة')} />
                <Select aria-label={tr('Kind', 'النوع')} value={kind} onChange={(e) => { setKind(e.target.value); setMost(STEP); }} className={cn(inputClass, 'h-10 w-auto')}><option value="">{all}</option>{options.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</Select>
                <Button variant="secondary" onClick={reload}>{tr('Refresh', 'تحديث')}</Button>
            </div>
            {!rows.length ? <Empty text={tr('Nothing matches.', 'لا توجد نتائج.')} /> : (
                <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{rows.slice(0, most).map((r) => {
                    const facts = Object.entries(r.detail ?? {}).filter(([, v]) => v !== null && v !== '');
                    return (
                        <li key={r.id} className="px-4 py-3 text-body-sm">
                            <div className="flex items-start gap-2"><Badge tone={toneOf(r)}>{badge(r)}</Badge><bdi className="min-w-0 break-all">{r.summary || '—'}</bdi></div>
                            <p className="mt-1 text-xs text-carbon-500">{moment(r.at)}{r.workspace && <> · <bdi>{r.workspace}</bdi></>}{r.by && <> · <bdi>{r.by}</bdi></>}</p>
                            {facts.length > 0 && <details className="mt-1"><summary className="cursor-pointer text-xs text-carbon-500 hover:text-carbon-900">{tr('Details', 'التفاصيل')}</summary><dl dir="ltr" className="mt-2 space-y-1 text-xs">{facts.map(([k, v]) => <div key={k} className="break-all"><dt className="inline font-mono text-carbon-500">{k}: </dt><dd className="inline">{shown(v)}</dd></div>)}</dl></details>}
                        </li>
                    );
                })}</ul>
            )}
            {rows.length > most && <div className="flex justify-center"><Button variant="secondary" size="sm" onClick={() => setMost((n) => n + STEP)}>{tr('Show more', 'عرض المزيد')}</Button></div>}
        </div>
    );
}

export function Activity() {
    const { tr, label } = useWords();
    return <Feed url="/api/admin/activity" options={TYPES} all={tr('Everything', 'الكل')} badge={(r) => label(TYPES, r.type)} kpis={[['total', ['Latest events', 'أحدث الأحداث']], ['ai', ['AI calls', 'طلبات الذكاء الاصطناعي']], ['blocked', ['Held back', 'رسائل محجوبة']], ['error', ['Errors', 'الأخطاء']]]} />;
}

export function AgentActivity() {
    const { tr, label } = useWords();
    return <Feed url="/api/admin/agent-activity" options={DONE} all={tr('Every result', 'كل النتائج')} badge={(r) => `${r.detail?.label ?? ''} · ${label(DONE, r.status)}`} kpis={[['total', ['Steps', 'الخطوات']], ['executed', ['Done', 'تم']], ['failed', ['Failed', 'فشل']], ['refused', ['Refused', 'مرفوض']]]} />;
}
