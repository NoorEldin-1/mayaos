'use client';

/** Websites opened every day, how a page does, and the extra parts of a page. */
import { askFirst } from '@components/UI/Ask';
import { Check, TextArea } from '@components/Controls';
import axios from 'axios';
import { Activity, Plus, RefreshCw, Trash2 } from 'lucide-react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Columns, Empty, inputClass, Loading, post, Row, useApi, useIsAdmin, useRun, useWords, Words } from './kit';
import { UrlForm } from './website';

export function Watch() {
    const { tr, num, moment, day } = useWords();
    const admin = useIsAdmin();
    const { data, error, reload } = useApi<Row>('/api/website/monitors');
    const { busy, run } = useRun();
    if (!data) return <Loading error={error} reload={reload} />;
    return (
        <div className="space-y-5">
            {admin && <Panel title={tr('Watch a website', 'راقب موقعًا')} sub={tr('It is opened every day. Admins are told when it does not open, or when its score falls by 10 or more.', 'يُفتح كل يوم، ويصل تنبيه للمديرين إذا لم يفتح أو نزلت درجته 10 نقاط أو أكثر.')}><UrlForm submit={tr('Watch', 'راقب')} busy={busy === 'add'} onSubmit={(url) => void run('add', () => post('/api/website/monitors', { url })).then(reload)} /></Panel>}
            {!data.monitors.length ? <Empty icon={<Activity size={20} />} text={tr('No website is watched yet.', 'لا يوجد موقع تحت المراقبة بعد.')} /> : (
                <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                    {data.monitors.map((m: Row) => (
                        <Panel key={m.id} title={<span dir="ltr" className="[overflow-wrap:anywhere]">{new URL(m.url).host}</span>} sub={m.checked_at ? tr(`Checked ${moment(m.checked_at)}`, `آخر فحص ${moment(m.checked_at)}`) : undefined} action={<Badge tone={m.down_since ? 'bad' : m.problem ? 'warn' : 'good'}>{m.down_since ? tr('Does not open', 'لا يفتح') : m.problem ? tr('Being checked again', 'يُعاد فحصه') : tr('Works', 'يعمل')}</Badge>}>
                            <div className="mb-4 flex items-end justify-between gap-3"><p className="font-display text-4xl font-bold tabular-nums">{m.score ?? '—'}<span className="text-body font-medium text-carbon-500"> / 100</span></p><span className="flex gap-1"><Button size="sm" variant="secondary" loading={busy === m.id} onClick={() => void run(m.id, () => post(`/api/website/monitors/${m.id}/check`)).then(reload)}><RefreshCw size={14} />{tr('Check now', 'افحص الآن')}</Button>{admin && <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Stop watching', 'إيقاف مراقبة')} ${new URL(m.url).host}`} onClick={() => void askFirst({ title: tr(`Stop watching ${new URL(m.url).host}?`, `إيقاف مراقبة ${new URL(m.url).host}؟`), text: tr('Its scores are deleted, and nobody is told when it does not open.', 'تُحذف درجاته، ولن يصل تنبيه لأحد إذا توقف.'), action: tr('Stop watching', 'إيقاف المراقبة') }).then((yes) => (yes ? run('stop', () => axios.delete(`/api/website/monitors/${m.id}`)).then(reload) : undefined))}><Trash2 size={14} /></Button>}</span></div>
                            {m.problem && <p dir="auto" className="mb-4 rounded-lg bg-error-bg p-3 text-body-sm">{m.problem}</p>}
                            {m.history.length > 1 && <Columns title={tr('Score by day', 'الدرجة باليوم')} series={[tr('Score', 'الدرجة')]} rows={m.history.map((h: Row) => ({ name: day(h.day), values: [h.score] }))} format={(n) => num(n)} />}
                        </Panel>
                    ))}
                </div>
            )}
        </div>
    );
}

export function PageStats({ id }: { id: string }) {
    const { tr, num, day } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/website/pages/${id}/stats`);
    if (!data) return <Loading error={error} reload={reload} />;
    return (
        <Panel title={tr('How it does', 'أداء الصفحة')} sub={tr('Last 30 days', 'آخر 30 يومًا')} bodyClassName="space-y-4 p-5">
            <dl className="grid grid-cols-3 gap-2 text-body-sm">{[[tr('Visits', 'الزيارات'), num(data.views)], [tr('Leads', 'العملاء'), num(data.leads)], [tr('Of visitors', 'من الزوار'), data.views ? `${num((data.leads / data.views) * 100, 1)}%` : '—']].map(([name, value]) => <div key={name}><dt className="text-xs text-carbon-500">{name}</dt><dd className="font-display text-xl font-bold tabular-nums">{value}</dd></div>)}</dl>
            <Columns title={tr('Visits and leads', 'الزيارات والعملاء')} series={[tr('Visits', 'الزيارات'), tr('Leads', 'العملاء')]} rows={data.days.map((d: Row) => ({ name: day(d.day), values: [d.views, d.leads] }))} format={(n) => num(n)} />
        </Panel>
    );
}

/** Dark enough for white words on them. */
export const COLORS: Record<string, { name: Words; hex: string }> = {
    ink: { name: ['Black', 'أسود'], hex: '#141414' }, blue: { name: ['Blue', 'أزرق'], hex: '#1d4ed8' }, green: { name: ['Green', 'أخضر'], hex: '#166534' }, red: { name: ['Red', 'أحمر'], hex: '#b91c1c' }, amber: { name: ['Brown', 'بني'], hex: '#92400e' }, violet: { name: ['Violet', 'بنفسجي'], hex: '#6d28d9' },
};

export function PageExtras({ content, set }: { content: Row; set: (part: Row) => void }) {
    const { tr, say } = useWords();
    const faq: Row[] = content.faq ?? [];
    const change = (i: number, part: Row) => set({ faq: faq.map((f, n) => (n === i ? { ...f, ...part } : f)) });
    return (
        <>
            <fieldset className="space-y-3 rounded-xl bg-carbon-50 p-4">
                <legend className="sr-only">{tr('Questions', 'الأسئلة')}</legend>
                <h3 className="text-sm font-semibold">{tr('Questions customers ask', 'أسئلة يسألها العملاء')}</h3>
                {faq.map((f, i) => (
                    <div key={i} className="space-y-2 border-t border-carbon-200 pt-3">
                        <div className="flex gap-2"><input required dir="auto" maxLength={300} aria-label={`${tr('Question', 'السؤال')} ${i + 1}`} placeholder={tr('Question', 'السؤال')} value={f.q} onChange={(e) => change(i, { q: e.target.value })} className={cn(inputClass, 'h-10 min-w-0 font-medium')} /><Button variant="ghost" className="px-2.5" aria-label={`${tr('Remove question', 'حذف السؤال')} ${i + 1}`} onClick={() => set({ faq: faq.filter((_, n) => n !== i) })}><Trash2 size={16} /></Button></div>
                        <TextArea dir="auto" rows={3} maxLength={2000} aria-label={`${tr('Answer', 'الإجابة')} ${i + 1}`} placeholder={tr('Answer', 'الإجابة')} value={f.a} onChange={(e) => change(i, { a: e.target.value })} className={cn(inputClass, 'py-2 leading-relaxed')} />
                    </div>
                ))}
                {faq.length < 20 && <Button variant="secondary" size="sm" onClick={() => set({ faq: [...faq, { q: '', a: '' }] })}><Plus size={14} />{tr('Add a question', 'إضافة سؤال')}</Button>}
            </fieldset>
            <label className="flex items-center gap-2.5 text-sm font-medium"><Check type="checkbox" checked={Boolean(content.products)} onChange={(e) => set({ products: e.target.checked })} />{tr('Show my catalog with prices', 'عرض الكتالوج بالأسعار')}</label>
            <div role="group" aria-label={tr('Colour', 'اللون')} className="flex flex-wrap items-center gap-2 text-sm font-medium"><span className="me-1">{tr('Colour', 'اللون')}</span>{Object.entries(COLORS).map(([key, c]) => <button key={key} type="button" aria-label={say(c.name)} aria-pressed={(content.color ?? 'ink') === key} onClick={() => set({ color: key })} style={{ backgroundColor: c.hex }} className={cn('size-9 rounded-full border-2 border-carbon-0', (content.color ?? 'ink') === key && 'ring-2 ring-carbon-900')} />)}</div>
            <label className="block space-y-1.5 text-sm font-medium">{tr('Description for search engines', 'الوصف لمحركات البحث')}<TextArea dir="auto" rows={3} maxLength={300} value={content.description ?? ''} onChange={(e) => set({ description: e.target.value })} className={cn(inputClass, 'py-2 font-normal leading-relaxed')} /><span className="block text-xs font-normal tabular-nums text-carbon-500">{tr(`${(content.description ?? '').length} letters; 50 to 160 is best.`, `${(content.description ?? '').length} حرفًا، والأفضل من 50 إلى 160.`)}</span></label>
        </>
    );
}
