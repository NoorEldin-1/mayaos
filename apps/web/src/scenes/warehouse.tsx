'use client';

/** The shelves as a floor seen from above: how full each one is, and what lies on it. */
import { ReactNode } from 'react';
import { type Bay, Card, Details, Floor, Stage, usePicked } from '@components/Scene';
import Button from '@components/UI/Button';
import { Loading, Option, Row, useWords } from '@/modules/kit';
import { useAction } from '@/modules/products/list';

const STATE: readonly Option[] = [['available', ['Open', 'متاح']], ['full', ['Full', 'ممتلئ']], ['reserved', ['Reserved', 'محجوز']], ['blocked', ['Closed', 'مغلق']]];
const LOW = ['low_stock', 'out_of_stock'];

export function FloorScene({ go, receive, children }: { go: (tab: string) => void; receive: (item: Row) => void; children: ReactNode }) {
    const { tr, num, label } = useWords();
    const places = useAction('warehouse_structure', {});
    const stock = useAction('inventory_list', { per_page: 100, page: 1 });
    const items: Row[] = stock.data?.items ?? [];
    const at = (warehouse: string, bin?: string) => items.filter((i) => i.warehouse_id === warehouse && (bin === undefined || i.bin_id === bin || i.bin === bin || i.bin_code === bin));
    const tone = (rows: Row[]) => (rows.some((i) => i.status === 'out_of_stock') ? 'bad' as const : rows.some((i) => i.status === 'low_stock') ? 'warn' as const : 'neutral' as const);
    const bay = (w: Row, b: Row): Bay & { rows: Row[] } => {
        const rows = at(w.warehouse_id, b.bin_id);
        const state = tone(rows);
        return {
            id: b.bin_id, title: b.code, full: b.capacity > 0 ? Math.min(1, b.current_count / b.capacity) : b.current_count ? 0.5 : 0, value: b.capacity > 0 ? `${num(b.current_count)}/${num(b.capacity)}` : num(b.current_count), rows, tone: b.status === 'blocked' ? 'neutral' : state,
            status: b.status !== 'available' ? label(STATE, b.status) : state === 'bad' ? tr('Something ran out', 'نفد منه صنف') : state === 'warn' ? tr('Running low', 'على وشك النفاد') : b.current_count ? tr('In order', 'بخير') : tr('Empty', 'فارغ'),
            facts: [[tr('Warehouse', 'المستودع'), w.name], [tr('State', 'الحالة'), label(STATE, b.status)], [tr('Products here', 'المنتجات هنا'), num(b.current_count)]],
        };
    };
    const whole = (w: Row): Bay & { rows: Row[] } => {
        const rows = at(w.warehouse_id);
        const state = tone(rows);
        return { id: w.warehouse_id, title: w.name, full: w.capacity > 0 ? Math.min(1, w.utilization / 100) : w.units ? 0.5 : 0, value: tr(`${num(w.units)} pieces`, `${num(w.units)} قطعة`), rows, tone: state, status: state === 'bad' ? tr('Something ran out', 'نفد منه صنف') : state === 'warn' ? tr('Running low', 'على وشك النفاد') : tr('In order', 'بخير'), facts: [[tr('Full', 'الامتلاء'), w.capacity > 0 ? `${num(w.utilization)}%` : tr('Not measured', 'غير محسوب')]] };
    };
    const structure: Row[] = places.data?.structure ?? [];
    const rooms = structure.flatMap((w) => {
        const zones = w.zones.filter((z: Row) => z.bins.length);
        return zones.length ? zones.map((z: Row) => ({ id: z.zone_id, title: `${w.name} · ${z.name}`, note: tr(`${num(z.bins.length)} bins`, `${num(z.bins.length)} رف`), bays: z.bins.map((b: Row) => bay(w, b)) })) : [{ id: w.warehouse_id, title: w.name, note: tr('No bins drawn yet', 'لم تُرسم أرففه بعد'), bays: [whole(w)] }];
    });
    const [item, pick] = usePicked<Bay & { rows: Row[] }>(rooms.flatMap((r) => r.bays));
    return (
        <Stage
            id="warehouse" label={tr('the shelves and how full they are', 'الأرفف ومدى امتلائها')} list={children}
            scene={!places.data ? <Loading error={places.error} reload={places.reload} /> : <Floor rooms={rooms} picked={item?.id} onPick={pick} none={tr('No bins yet.', 'لا توجد أرفف بعد.')} />}
            panel={(
                <Details item={item} eyebrow={tr('Bin', 'الرف')}>
                    {item && item.rows.length > 0 && (
                        <Card title={tr('What lies here', 'الموجود هنا')}>
                            <div className="space-y-2.5">
                                {[...item.rows].sort((a, b) => Number(LOW.includes(b.status)) - Number(LOW.includes(a.status))).slice(0, 5).map((i) => (
                                    <div key={i.item_id} className="flex items-center justify-between gap-2 text-body-sm">
                                        <span className="min-w-0"><span dir="auto" className="block truncate font-medium text-carbon-900">{i.name}</span><span className={LOW.includes(i.status) ? 'text-xs text-warning' : 'text-xs text-carbon-500'}>{tr(`${num(i.quantity)} pieces`, `${num(i.quantity)} قطعة`)}</span></span>
                                        <Button size="sm" variant="secondary" aria-label={`${tr('Receive into this bin', 'استلام في هذا الرف')}: ${i.name}`} onClick={() => receive(i)}>{tr('Receive', 'استلام')}</Button>
                                    </div>
                                ))}
                                {item.rows.length > 5 && <p className="text-xs text-carbon-500">{tr(`${num(item.rows.length - 5)} more in Items`, `و${num(item.rows.length - 5)} أخرى في الأصناف`)}</p>}
                            </div>
                        </Card>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => go('places')}>{tr('Change the places', 'تعديل الأماكن')}</Button>
                </Details>
            )}
        />
    );
}
