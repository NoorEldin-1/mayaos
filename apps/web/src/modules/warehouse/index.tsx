'use client';

/** The warehouse from day to day: what is there, where it lies, what is on its way, and what needs doing. */
import { Select } from '@components/Controls';
import { Gauge, PackagePlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Badge, Bars, Columns, Empty, Loading, Row, Section, useIsAdmin, useRun, useWords } from '../kit';
import { useAction } from '../products/list';
import { places, useCatalog } from '../products/store';
import { Code, StockBadge } from '../products/table';
import { useFieldWords } from '../products/words';
import { Assistant } from './assistant';
import { Autopilot } from './autopilot';
import { Items, useItemForms } from './items';
import { Places } from './places';
import { FloorScene } from '@/scenes/warehouse';
import { Shipments } from './shipments';

const DAYS = [7, 14, 30, 90];

function Overview({ go }: { go: (tab: string) => void }) {
    const { tr, num, money, day, lang } = useWords();
    const { own } = useFieldWords();
    const admin = useIsAdmin();
    const { busy, run } = useRun();
    const [days, setDays] = useState(14);
    const board = useAction('get_dashboard', {});
    const seen = useAction('get_analytics', { days });
    const low = useAction('inventory_list', { low_stock: true, per_page: 8 });
    const [turn, setTurn] = useState(0);
    const again = () => { board.reload(); seen.reload(); low.reload(); setTurn((n) => n + 1); };
    const forms = useItemForms(again);
    if (!board.data) return <Loading error={board.error} reload={board.reload} />;
    const d = board.data;
    const speed = () => void run('speed', () => places('calculate_velocity'), tr('The selling speed is up to date.', 'تم تحديث سرعة البيع.')).then((r) => r && again());
    if (!d.total_skus) return <Empty text={tr('Nothing is kept here yet. Add the first item, or import your products.', 'لا توجد أصناف هنا بعد. أضف أول صنف أو استورد منتجاتك.')} action={<Button onClick={forms.create}><PackagePlus size={16} />{tr('New item', 'صنف جديد')}</Button>} />;
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <KpiCard accent="neutral" label={tr('Pieces in stock', 'القطع المتاحة')} value={num(d.total_stock)} hint={tr(`${num(d.total_skus)} items`, `${num(d.total_skus)} صنف`)} />
                <KpiCard accent="neutral" label={tr('Value of the stock', 'قيمة المخزون')} value={money(d.stock_value, d.currency)} hint={tr('By cost', 'حسب التكلفة')} />
                <KpiCard accent="neutral" label={tr('Running low', 'على وشك النفاد')} value={num(d.low_stock)} hint={tr(`${num(d.out_of_stock)} ran out`, `${num(d.out_of_stock)} نفد`)} />
                <KpiCard accent="neutral" label={tr('Shipments on the way', 'شحنات قيد الحركة')} value={num(d.pending_shipments)} hint={admin ? tr(`${num(d.open_purchase_orders)} open purchases`, `${num(d.open_purchase_orders)} أوامر شراء مفتوحة`) : undefined} />
            </div>
            <FloorScene key={turn} go={go} receive={forms.receive}>
            <div className="space-y-5">
            <Panel
                title={tr('In and out', 'الوارد والصادر')}
                action={<Select aria-label={tr('Period', 'الفترة')} value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-9 rounded-lg border border-carbon-200 bg-card px-2 text-sm">{DAYS.map((n) => <option key={n} value={n}>{tr(`${n} days`, `${n} يومًا`)}</option>)}</Select>}
            >
                {seen.data ? <Columns title={tr('In and out by day', 'الوارد والصادر يوميًا')} series={[tr('In', 'وارد'), tr('Out', 'صادر')]} format={num} rows={seen.data.movement_series.map((m: Row) => ({ name: day(m.date), values: [m.inbound, m.outbound] }))} /> : <Loading error={seen.error} reload={seen.reload} />}
            </Panel>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('Needs restocking', 'يحتاج إلى تزويد')} action={<Button size="sm" variant="ghost" onClick={() => go('items')}>{tr('All items', 'كل الأصناف')}</Button>}>
                    {!low.data ? <Loading error={low.error} reload={low.reload} /> : !low.data.items.length ? <p className="text-body-sm text-carbon-500">{tr('Everything is above its level.', 'كل الأصناف فوق حدها.')}</p> : (
                        <ul className="divide-y divide-carbon-100">{low.data.items.map((i: Row) => (
                            <li key={i.item_id} className="flex items-center justify-between gap-3 py-2.5 text-body-sm">
                                <span className="min-w-0"><span dir="auto" className="block font-medium text-carbon-900 [overflow-wrap:anywhere]">{i.name}</span><span className="flex flex-wrap items-center gap-2 text-xs text-carbon-500"><Code>{i.sku}</Code>{tr(`${num(i.quantity)} left of ${num(i.reorder_point)}`, `المتبقي ${num(i.quantity)} والحد ${num(i.reorder_point)}`)}</span></span>
                                <span className="flex shrink-0 items-center gap-2"><span className="hidden sm:inline"><StockBadge value={i.status} /></span><Button size="sm" variant="secondary" aria-label={`${tr('Receive', 'استلام')} ${i.name}`} onClick={() => forms.receive(i)}>{tr('Receive', 'استلام')}</Button></span>
                            </li>
                        ))}</ul>
                    )}
                </Panel>
                <Panel title={tr('Selling fastest', 'الأسرع مبيعًا')} sub={tr('Pieces that leave in a day, over 30 days.', 'القطع الخارجة يوميًا خلال 30 يومًا.')} action={<Button size="sm" variant="ghost" loading={busy === 'speed'} onClick={speed}><Gauge size={14} />{tr('Update', 'تحديث')}</Button>}>
                    {seen.data && <Bars rows={seen.data.top_movers.map((m: Row) => ({ name: m.name, value: m.velocity_score, text: `${num(m.velocity_score)}${m.days_of_stock === null ? '' : ` · ${tr(`lasts ${num(m.days_of_stock)} days`, `يكفي ${num(m.days_of_stock)} يومًا`)}`}` }))} empty={tr('Press Update after your first sales.', 'اضغط تحديث بعد أول مبيعات.')} />}
                </Panel>
                <Panel title={tr('By category', 'حسب التصنيف')}>
                    {seen.data && <Bars rows={seen.data.by_category.map((c: Row) => ({ name: lang === 'ar' ? c.category_ar : c.category, value: c.units, text: tr(`${num(c.units)} pieces`, `${num(c.units)} قطعة`) }))} empty={tr('Nothing in stock.', 'لا يوجد مخزون.')} />}
                </Panel>
                <Panel title={tr('By state', 'حسب الحالة')}>
                    {seen.data && <ul className="flex flex-wrap gap-2">{Object.entries(seen.data.by_status as Record<string, number>).map(([s, n]) => <li key={s}><Badge>{own('stockStatus', s)} · {num(n)}</Badge></li>)}</ul>}
                </Panel>
            </div>
            </div>
            </FloorScene>
        </div>
    );
}

export default function Warehouse() {
    const { load } = useCatalog();
    // The places to choose from, as they are now.
    useEffect(() => { void load(); }, [load]);
    return (
        <Section
            module="warehouse" wide={['overview']}
            tabs={[
                { key: 'overview', label: ['Overview', 'نظرة عامة'] }, { key: 'items', label: ['Items', 'الأصناف'] }, { key: 'places', label: ['Places', 'الأماكن'] }, { key: 'shipments', label: ['Shipments', 'الشحنات'] },
                { key: 'assistant', label: ['Assistant', 'المساعد'] }, { key: 'autopilot', label: ['Autopilot', 'الطيار الآلي'], admin: true },
            ]}
        >
            {(tab, go) => (
                <>
                    {tab === 'overview' && <Overview go={go} />}
                    {tab === 'items' && <Items />}
                    {tab === 'places' && <Places />}
                    {tab === 'shipments' && <Shipments />}
                    {tab === 'assistant' && <Assistant />}
                    {tab === 'autopilot' && <Autopilot />}
                </>
            )}
        </Section>
    );
}
