'use client';

/** The map: warehouses, the zones in them, and the bins in those. */
import { Plus, Sparkles } from 'lucide-react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Empty, Field, Loading, Option, Row, useDialogs, useRun, useWords } from '../kit';
import { aiNote } from '../leads';
import { useAction } from '../products/list';
import { places, useCatalog } from '../products/store';
import { Code, StateBadge } from '../products/table';

const WAREHOUSE: readonly Option[] = [['active', ['In use', 'مستخدم']], ['maintenance', ['Maintenance', 'صيانة']], ['inactive', ['Not in use', 'غير مستخدم']]];
const ZONE: readonly Option[] = [['storage', ['Storage', 'تخزين']], ['receiving', ['Receiving', 'استلام']], ['picking', ['Picking', 'تجهيز']], ['packing', ['Packing', 'تغليف']], ['shipping', ['Shipping', 'شحن']], ['quarantine', ['Set aside', 'عزل']], ['returns', ['Returns', 'مرتجعات']]];
const BIN: readonly Option[] = [['available', ['Open', 'متاح']], ['full', ['Full', 'ممتلئ']], ['reserved', ['Reserved', 'محجوز']], ['blocked', ['Closed', 'مغلق']]];
const room = (hint: Field['hint']): Field => ({ name: 'capacity', label: ['Capacity', 'السعة'], type: 'number', step: '1', half: true, hint });

export function Places() {
    const { tr, num, label } = useWords();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const { load } = useCatalog();
    const { data, error, reload } = useAction('warehouse_structure', {});
    if (!data) return <Loading error={error} reload={reload} />;
    const again = () => { reload(); void load('options'); };
    const warehouse = (w?: Row) =>
        dialogs.form(w ? `${tr('Edit', 'تعديل')} · ${w.name}` : tr('New warehouse', 'مستودع جديد'), {
            initial: w, onDone: again, save: (body) => places('warehouse_upsert', { ...body, warehouse_id: w?.warehouse_id }),
            fields: [
                { name: 'name', label: ['Name', 'الاسم'], required: true, half: true }, { name: 'code', label: ['Code', 'الكود'], required: true, half: true }, { name: 'status', label: ['State', 'الحالة'], type: 'select', options: WAREHOUSE, half: true },
                room(['Pieces it can hold. 0 means not measured.', 'عدد القطع التي يسعها. صفر يعني غير محسوبة.']), { name: 'location', label: ['Address', 'العنوان'] },
            ],
        });
    const zone = (w: Row, z?: Row) =>
        dialogs.form(z ? `${tr('Edit', 'تعديل')} · ${z.name}` : `${tr('New zone in', 'منطقة جديدة في')} ${w.name}`, {
            initial: z, onDone: again, save: (body) => places('zone_upsert', { ...body, warehouse_id: w.warehouse_id, zone_id: z?.zone_id }),
            fields: [{ name: 'name', label: ['Name', 'الاسم'], required: true }, { name: 'type', label: ['Used for', 'الاستخدام'], type: 'select', options: ZONE, half: true }, room(undefined)],
        });
    const bin = (z: Row, b?: Row) =>
        dialogs.form(b ? `${tr('Bin', 'الرف')} ${b.code}` : `${tr('New bin in', 'رف جديد في')} ${z.name}`, {
            initial: b ?? { capacity: 100 }, onDone: again, save: (body) => places('bin_upsert', { ...body, zone_id: z.zone_id, bin_id: b?.bin_id }),
            fields: [{ name: 'code', label: ['Code', 'الكود'], required: true }, { name: 'status', label: ['State', 'الحالة'], type: 'select', options: BIN, half: true }, room(['How many products fit. 0 means no limit.', 'عدد المنتجات التي يسعها. صفر يعني بلا حد.'])],
        });
    const find = () => void run('bins', () => places('smart_bin_assign')).then((r) => {
        if (!r) return;
        notice(r.ai_failure ? aiNote(tr, r) : r.note ? tr('Every item already has a bin.', 'كل الأصناف لها أرفف بالفعل.') : tr(`${r.applied} items got a bin.`, `حصل ${r.applied} من الأصناف على رف.`));
        if (r.applied) again();
    });
    return (
        <div className="space-y-5">
            <div className="flex flex-wrap justify-end gap-2">
                <Button variant="secondary" loading={busy === 'bins'} onClick={find}><Sparkles size={16} />{tr('Find bins for loose items', 'اختيار أرفف للأصناف بلا مكان')}</Button>
                <Button onClick={() => warehouse()}><Plus size={16} />{tr('New warehouse', 'مستودع جديد')}</Button>
            </div>
            {!data.structure.length && <Empty text={tr('No warehouses yet. The first one is made with your first item, or add it here.', 'لا توجد مستودعات بعد. يُنشأ الأول مع أول صنف، أو أضفه من هنا.')} />}
            {data.structure.map((w: Row) => (
                <Panel
                    key={w.warehouse_id} title={<span className="flex flex-wrap items-center gap-2"><span dir="auto">{w.name}</span><Code>{w.code}</Code><StateBadge value={w.status} /></span>}
                    sub={w.capacity > 0 ? tr(`${num(w.units)} of ${num(w.capacity)} pieces, ${num(w.utilization)}% full`, `${num(w.units)} من ${num(w.capacity)} قطعة، ممتلئ بنسبة ${num(w.utilization)}%`) : tr(`${num(w.units)} pieces`, `${num(w.units)} قطعة`)}
                    action={<span className="flex gap-1"><Button size="sm" variant="ghost" aria-label={`${tr('Edit', 'تعديل')} ${w.name}`} onClick={() => warehouse(w)}>{tr('Edit', 'تعديل')}</Button><Button size="sm" variant="secondary" aria-label={`${tr('Add a zone to', 'إضافة منطقة إلى')} ${w.name}`} onClick={() => zone(w)}>{tr('Add a zone', 'إضافة منطقة')}</Button></span>}
                >
                    {w.capacity > 0 && <div className="mb-5 h-1.5 overflow-hidden rounded-full bg-carbon-100" aria-hidden><div className={cn('h-full rounded-full', w.utilization >= 90 ? 'bg-error' : 'bg-carbon-800')} style={{ width: `${Math.min(100, w.utilization)}%` }} /></div>}
                    <div className="space-y-5">
                        {w.zones.map((z: Row) => (
                            <section key={z.zone_id} aria-label={z.name}>
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold text-carbon-900"><span dir="auto" className="[overflow-wrap:anywhere]">{z.name}</span><Badge>{label(ZONE, z.type)}</Badge></h3>
                                    <span className="flex gap-1"><Button size="sm" variant="ghost" aria-label={`${tr('Edit', 'تعديل')} ${z.name}`} onClick={() => zone(w, z)}>{tr('Edit', 'تعديل')}</Button><Button size="sm" variant="ghost" aria-label={`${tr('Add a bin to', 'إضافة رف إلى')} ${z.name}`} onClick={() => bin(z)}><Plus size={14} />{tr('Bin', 'رف')}</Button></span>
                                </div>
                                {!z.bins.length ? <p className="text-xs text-carbon-500">{tr('No bins yet.', 'لا توجد أرفف بعد.')}</p> : (
                                    <ul className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2">{z.bins.map((b: Row) => (
                                        <li key={b.bin_id}>
                                            <button type="button" onClick={() => bin(z, b)} className="w-full rounded-lg border border-carbon-200 px-3 py-2 text-start transition-colors hover:border-carbon-400">
                                                <span dir="ltr" className="block truncate font-mono text-xs font-medium text-carbon-900">{b.code}</span>
                                                <span className={cn('text-xs tabular-nums', b.status === 'available' ? 'text-carbon-500' : 'font-medium text-carbon-900')}>{b.status === 'available' ? (b.capacity > 0 ? `${num(b.current_count)}/${num(b.capacity)}` : tr(`${num(b.current_count)} products`, `${num(b.current_count)} منتج`)) : label(BIN, b.status)}</span>
                                            </button>
                                        </li>
                                    ))}</ul>
                                )}
                            </section>
                        ))}
                    </div>
                </Panel>
            ))}
        </div>
    );
}
