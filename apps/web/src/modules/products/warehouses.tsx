'use client';

/** The places goods lie in, and what is in each of them. */
import { Select } from '@components/Controls';
import { Boxes, PackageX, Search, TriangleAlert, Warehouse } from 'lucide-react';
import { useEffect, useState } from 'react';
import KpiCard from '@components/UI/KpiCard';
import Tabs from '@components/UI/Tabs';
import { cn } from '@/lib/utils';
import { useModalStore } from '@stores/useModalStore';
import { Back, Empty, inputClass, Loading, Option, Row, useRun, useWords } from '../kit';
import { useFiles } from './files';
import { CatalogForm, useDefs } from './form';
import { CatalogList, useAction } from './list';
import { Ledger, useOptionWords } from './stock';
import { places, useCatalog } from './store';
import { Code, Pager, StateBadge, StockBadge, Table } from './table';
import { useFieldWords } from './words';

const SORTS: readonly Option[] = [['name', ['Name', 'الاسم']], ['code', ['Code', 'الكود']], ['skuCount', ['Products', 'المنتجات']], ['totalQty', ['Pieces', 'القطع']]];
export const STATES = ['in_stock', 'low_stock', 'out_of_stock', 'discontinued'];

function WarehouseForm({ record, onDone }: { record?: Row; onDone: (warehouse: Row) => void }) {
    const { tr } = useWords();
    const { close } = useModalStore();
    const defs = useDefs('warehouse');
    return (
        <CatalogForm
            defs={defs} record={record} submit={record ? tr('Save', 'حفظ') : tr('Add', 'إضافة')} change={(key, v) => (key === 'code' ? String(v).toUpperCase() : v)}
            save={(body) => (record ? places('warehouse.update', { id: record.id, ...body }) : places('warehouse.create', body))} onDone={(r) => { close(); onDone(r.warehouse); }}
        />
    );
}

/** What lies in one warehouse, in the order of its bins, and every move that touched it. */
function Inside({ id, onBack }: { id: string; onBack: () => void }) {
    const { tr, num } = useWords();
    const { own } = useFieldWords();
    const words = useOptionWords();
    const [tab, setTab] = useState<'stock' | 'moves'>('stock');
    const [typed, setTyped] = useState('');
    const [q, setQ] = useState('');
    const [state, setState] = useState('');
    const [page, setPage] = useState(1);
    useEffect(() => { const wait = setTimeout(() => { setQ(typed.trim()); setPage(1); }, 300); return () => clearTimeout(wait); }, [typed]);
    const { data, error, reload } = useAction('warehouse.stockDetail', { id, ...(q ? { q } : {}), ...(state ? { stockStatus: state } : {}), page, perPage: 25 });
    const w = data?.warehouse;
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    return (
        <div>
            <Back onClick={onBack} />
            <header className="mb-5">
                <div className="flex flex-wrap items-center gap-2"><h2 dir="auto" className="font-display text-xl font-bold text-carbon-900">{w.name}</h2><Code>{w.code}</Code><StateBadge value={w.status} /></div>
                <p className="mt-1 text-body-sm text-carbon-500">{tr(`${num(w.skuCount)} products, ${num(w.totalQty)} pieces in stock`, `${num(w.skuCount)} منتج و${num(w.totalQty)} قطعة في المخزون`)}</p>
            </header>
            <Tabs ariaLabel={w.name} active={tab} onChange={setTab} tabs={[{ key: 'stock', label: tr('What is here', 'الموجود هنا') }, { key: 'moves', label: tr('Moves', 'الحركات') }]} />
            {tab === 'moves' ? <Ledger of={{ id }} /> : (
                <div className="space-y-4">
                    <div className="flex flex-wrap gap-2">
                        <div className="relative min-w-0 flex-1 basis-48"><Search size={16} aria-hidden className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-carbon-400" /><input type="search" dir="auto" aria-label={tr('Search this warehouse', 'بحث في المستودع')} placeholder={tr('Product, code or bin', 'المنتج أو الكود أو الرف')} value={typed} onChange={(e) => setTyped(e.target.value)} className={cn(inputClass, 'h-10 ps-9')} /></div>
                        <Select aria-label={tr('Stock state', 'حالة المخزون')} value={state} onChange={(e) => { setState(e.target.value); setPage(1); }} className={cn(inputClass, 'h-10 w-auto')}><option value="">{tr('Any state', 'كل الحالات')}</option>{STATES.map((s) => <option key={s} value={s}>{own('stockStatus', s)}</option>)}</Select>
                    </div>
                    {!data.items.length ? <Empty text={q || state ? tr('Nothing matches your search.', 'لا توجد نتائج مطابقة.') : tr('Nothing is kept here yet.', 'لا يوجد شيء هنا بعد.')} /> : (
                        <>
                            <Table
                                rows={data.items} name={(r) => r.name} idOf={(r) => `${r.productId}:${r.variantId ?? ''}`}
                                cols={[
                                    { key: 'name', label: tr('Product', 'المنتج'), cell: (r) => <><span dir="auto" className="block font-medium text-carbon-900">{r.name}</span>{r.variantOptions && <span dir="auto" className="block text-xs text-carbon-500">{words(r.variantOptions)}</span>}<Code>{r.sku}</Code></> },
                                    { key: 'bin', label: tr('Bin', 'الرف'), cell: (r) => (r.bin ? <Code>{r.bin}</Code> : '—') },
                                    { key: 'balance', label: tr('Quantity', 'الكمية'), end: true, cell: (r) => <b className="text-carbon-900">{num(r.balance)}</b> },
                                    { key: 'minStock', label: tr('Minimum', 'الحد الأدنى'), end: true, cell: (r) => num(r.minStock) },
                                    { key: 'state', label: tr('Status', 'الحالة'), cell: (r) => <StockBadge value={r.stockStatus} /> },
                                ]}
                            />
                            <Pager page={page} perPage={25} total={data.total} go={setPage} />
                        </>
                    )}
                </div>
            )}
        </div>
    );
}

export function WarehousesTab({ onStock }: { onStock: () => void }) {
    const { tr, num } = useWords();
    const { open } = useModalStore();
    const { notice } = useRun();
    const { load } = useCatalog();
    const files = useFiles();
    const defs = useDefs('warehouse');
    const [inside, setInside] = useState<string | null>(null);
    const edit = (reload: () => void, record?: Row) => open(record ? tr('Edit the warehouse', 'تعديل المستودع') : tr('Add a warehouse', 'إضافة مستودع'), <WarehouseForm record={record} onDone={(w) => { reload(); notice(record ? tr(`${w.name} was saved.`, `تم حفظ «${w.name}».`) : tr(`${w.name} was added.`, `تمت إضافة «${w.name}».`)); }} />, 'roomy');
    return (
        <>
            {inside && <Inside id={inside} onBack={() => setInside(null)} />}
            <div hidden={Boolean(inside)}>
                <CatalogList
                    noun="warehouse" file="warehouses" defs={defs} sorts={SORTS} start={{ sort: 'name', dir: 'asc' }} hint={tr('Name, code, address or manager', 'الاسم أو الكود أو العنوان أو المسؤول')} hide={['code', 'managerId']}
                    add={tr('Add a warehouse', 'إضافة مستودع')} onAdd={(reload) => edit(reload)} onChanged={() => { void load('options'); onStock(); }} lines={(items) => files.warehouses(items, defs)}
                    empty={tr('No warehouses yet. The first stock move creates one named Main.', 'لا توجد مستودعات بعد. أول حركة مخزون تنشئ مستودعًا باسم Main.')}
                    deleteText={(name) => tr(`Delete “${name}”? This cannot be undone. What was moved here stays in the ledger.`, `هل تريد حذف «${name}»؟ لا يمكن التراجع عن ذلك. تبقى حركاته في السجل.`)}
                    instead={(code, row) => (code === 'warehouse_has_stock' ? { label: tr('View stock', 'عرض المخزون'), act: () => setInside(row.id) } : undefined)}
                    kpis={(k) => (
                        <>
                            <KpiCard accent="neutral" icon={Warehouse} label={tr('Warehouses', 'المستودعات')} value={num(k.warehouseCount)} />
                            <KpiCard accent="neutral" icon={Boxes} label={tr('Products stored', 'منتجات مخزنة')} value={num(k.physicalSkus)} />
                            <KpiCard accent="neutral" icon={TriangleAlert} label={tr('Low stock', 'مخزون منخفض')} value={num(k.lowStockAlerts)} />
                            <KpiCard accent="neutral" icon={PackageX} label={tr('Out of stock', 'نفد مخزونها')} value={num(k.outOfStockAlerts)} />
                        </>
                    )}
                    cells={{
                        name: (w) => <><button type="button" dir="auto" onClick={() => setInside(w.id)} className="max-w-full rounded text-start font-medium text-carbon-900 underline-offset-4 [overflow-wrap:anywhere] hover:underline">{w.name}</button><span className="block"><Code>{w.code}</Code></span><span dir="auto" className="block text-xs text-carbon-500">{[w.address, w.managerName ?? tr('No manager', 'بلا مسؤول')].filter(Boolean).join(' · ')}</span></>,
                        status: (w) => <StateBadge value={w.status} />,
                        totalQty: (w) => <><b className="text-carbon-900">{num(w.totalQty)}</b>{(w.lowStockCount > 0 || w.outOfStockCount > 0) && <span className="block text-xs text-carbon-500">{tr(`${num(w.lowStockCount)} low · ${num(w.outOfStockCount)} out`, `${num(w.lowStockCount)} منخفض · ${num(w.outOfStockCount)} نافد`)}</span>}</>,
                    }}
                    menu={(w, reload) => [{ label: tr('View stock', 'عرض المخزون'), act: () => setInside(w.id) }, { label: tr('Edit', 'تعديل'), act: () => edit(reload, w) }]}
                />
            </div>
        </>
    );
}
