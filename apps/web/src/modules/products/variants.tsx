'use client';

/** One product in several forms: what it differs by, and each combination with its own code, price and stock. */
import { Select } from '@components/Controls';
import { Download, Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import Tabs from '@components/UI/Tabs';
import { cn } from '@/lib/utils';
import { useModalStore } from '@stores/useModalStore';
import { Back, Badge, Empty, Field, FieldBox, inputClass, isoToday, Loading, Row, saveCsv, useDialogs, useIsAdmin, useRun, useWords } from '../kit';
import { FieldEditor } from './field-editor';
import { useFiles } from './files';
import { useDefs } from './form';
import { useAction } from './list';
import { PlaceFields, useOptionWords, useStockForms } from './stock';
import { catalog, useCatalog } from './store';
import { Code, Pager, placeOf, StateBadge, StockBadge, Table } from './table';
import { STATES } from './warehouses';
import { useFieldWords } from './words';

const STATUS = [['active', ['Active', 'نشط']], ['inactive', ['Inactive', 'غير نشط']]] as const;
type Axes = Record<string, string[]>;

function Options({ product, onChanged }: { product: Row; onChanged: (created: number) => void }) {
    const { tr, num, money } = useWords();
    const admin = useIsAdmin();
    const { open } = useModalStore();
    const { options } = useCatalog();
    const { label, choice } = useFieldWords();
    const words = useOptionWords();
    const { busy, run } = useRun();
    const fields = useDefs('product_physical').filter((d) => d.isVariantAxis && d.type === 'select' && !d.deletedAt);
    const [axes, setAxes] = useState<Axes>(() => Object.fromEntries((product.variantAxes ?? []).map((a: Row) => [a.fieldKey, a.values])));
    const [at, setAt] = useState({ warehouse: (product.warehouseId ?? '') as string, bin: (product.binId ?? '') as string });
    const [qty, setQty] = useState('0');
    const chosen = Object.entries(axes).filter(([key, values]) => values.length && fields.some((f) => f.key === key)).map(([fieldKey, values]) => ({ fieldKey, values }));
    const wire = JSON.stringify(chosen);
    // Waits until the ticking stops, then asks once.
    const [asked, setAsked] = useState(wire);
    useEffect(() => { const wait = setTimeout(() => setAsked(wire), 300); return () => clearTimeout(wait); }, [wire]);
    const plan = useAction('variant.plan', asked === '[]' ? null : { productId: product.id, axes: JSON.parse(asked) as object });
    const ready = chosen.length > 0 && asked === wire && plan.data && !plan.error;
    const toggle = (key: string, value: string) => setAxes((s) => ({ ...s, [key]: s[key]?.includes(value) ? s[key].filter((v) => v !== value) : [...(s[key] ?? []), value] }));
    const addOption = admin && <Button variant="secondary" size="sm" onClick={() => open(tr('Add a variation option', 'إضافة خاصية للأشكال'), <FieldEditor entity="product_physical" preset={{ type: 'select', isVariantAxis: true }} onDone={() => undefined} />, 'roomy')}><Plus size={14} />{tr('Add a variation option', 'إضافة خاصية للأشكال')}</Button>;
    if (!fields.length) return <Empty text={admin ? tr('First say what products can differ by, such as size or colour. Each becomes a field with choices.', 'حدد أولًا ما تختلف به المنتجات، مثل المقاس أو اللون. كل خاصية تصبح حقلًا له اختيارات.') : tr('An admin has to add what products can differ by first, such as size or colour.', 'يجب أن يضيف المسؤول أولًا ما تختلف به المنتجات، مثل المقاس أو اللون.')} action={addOption} />;
    const generate = async () => {
        const made = await run('make', () => catalog('variant.generate', { productId: product.id, axes: chosen, balance: Number(qty) || 0, ...(at.warehouse ? { warehouseId: at.warehouse, binId: at.bin || null } : {}) }));
        if (made) onChanged(made.created);
    };
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <div className="space-y-5">
                <Panel title={tr('What it differs by', 'بماذا تختلف الأشكال')} action={addOption}>
                    <div className="space-y-5">
                        {fields.map((f) => (
                            <div key={f.id} role="group" aria-label={label(f)}>
                                <p className="mb-2 text-sm font-medium text-carbon-800">{label(f)}</p>
                                <div className="flex flex-wrap gap-2">
                                    {(f.options ?? []).filter((o) => !o.archived).map((o) => { const on = Boolean(axes[f.key]?.includes(o.value)); return <button key={o.value} type="button" aria-pressed={on} onClick={() => toggle(f.key, o.value)} className={cn('rounded-full border px-3 py-1 text-sm transition-colors', on ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 text-carbon-700 hover:bg-carbon-50')}>{choice(f, o.value)}</button>; })}
                                </div>
                            </div>
                        ))}
                    </div>
                </Panel>
                {(options.warehouses ?? []).length > 0 && (
                    <Panel title={tr('For the new ones', 'للأشكال الجديدة')} sub={tr(`Price as the product: ${money(product.price, product.currency)}`, `السعر مثل المنتج: ${money(product.price, product.currency)}`)}>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <PlaceFields optional warehouse={at.warehouse} bin={at.bin} held={{ warehouse: product.warehouseId, bin: product.binId }} onChange={(warehouse, bin) => setAt({ warehouse, bin })} />
                            <FieldBox field={{ name: 'qty', label: ['Opening quantity of each', 'الكمية الافتتاحية لكل شكل'], type: 'number', step: '1', half: true }} value={qty} onChange={(v) => setQty(String(v))} />
                        </div>
                    </Panel>
                )}
            </div>
            <Panel title={tr('Preview', 'معاينة')} sub={ready ? tr(`${num(plan.data!.toCreate)} new of ${num(plan.data!.total)} combinations`, `${num(plan.data!.toCreate)} جديد من ${num(plan.data!.total)} شكل`) : undefined}>
                {plan.error && chosen.length ? <p role="alert" className="text-body-sm text-error">{plan.error}</p> : !chosen.length ? <p className="text-body-sm text-carbon-500">{tr('Choose at least one value to see the combinations.', 'اختر قيمة واحدة على الأقل لترى الأشكال.')}</p> : !ready ? <Loading /> : (
                    <ul className="max-h-80 divide-y divide-carbon-100 overflow-y-auto text-body-sm">
                        {plan.data!.cells.map((c: Row) => <li key={c.signature} className="flex items-center justify-between gap-3 py-2"><span dir="auto" className="min-w-0">{words(c.coords)}</span><span className="flex items-center gap-2"><Code>{c.sku}</Code>{c.exists && <Badge>{tr('Exists', 'موجود')}</Badge>}</span></li>)}
                    </ul>
                )}
                <div className="mt-5 flex flex-wrap justify-end gap-2">
                    <Button variant="secondary" disabled={!ready} loading={busy === 'axes'} onClick={() => void run('axes', () => catalog('variant.setAxes', { productId: product.id, axes: chosen }), tr('Options saved.', 'تم حفظ الخواص.'))}>{tr('Save options', 'حفظ الخواص')}</Button>
                    <Button disabled={!ready || !plan.data!.toCreate || Boolean(at.warehouse && !at.bin)} loading={busy === 'make'} onClick={() => void generate()}>{ready ? tr(`Create ${plan.data!.toCreate} variations`, `إنشاء ${plan.data!.toCreate} شكل`) : tr('Create variations', 'إنشاء الأشكال')}</Button>
                </div>
            </Panel>
        </div>
    );
}

export function Variations({ product: opened, onBack }: { product: Row; onBack: () => void }) {
    const { tr, num, money } = useWords();
    const { own } = useFieldWords();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const { options } = useCatalog();
    const files = useFiles();
    const stock = useStockForms();
    const words = useOptionWords();
    const product = useAction('product.get', { id: opened.id });
    const p: Row = product.data?.product ?? opened;
    const [tab, setTab] = useState<'list' | 'options'>(opened.hasVariants ? 'list' : 'options');
    const [typed, setTyped] = useState('');
    const [q, setQ] = useState('');
    const [status, setStatus] = useState('');
    const [state, setState] = useState('');
    const [page, setPage] = useState(1);
    useEffect(() => { const wait = setTimeout(() => { setQ(typed.trim()); setPage(1); }, 300); return () => clearTimeout(wait); }, [typed]);
    const asked = useMemo(() => ({ productId: opened.id, ...(q ? { q } : {}), ...(status ? { status } : {}), ...(state ? { stockStatus: state } : {}) }), [opened.id, q, status, state]);
    const { data, error, reload } = useAction('variant.list', { ...asked, page, perPage: 50 });
    // All of them, whatever is searched: a limit of 100 keeps this one small answer.
    const everything = useAction('variant.list', { productId: opened.id, perPage: 200 });
    const all: Row[] = everything.data?.items ?? [];
    const rows: Row[] = data?.items ?? [];
    if (data && page > 1 && !rows.length) setPage(1);
    const changed = () => { reload(); everything.reload(); product.reload(); };
    const name = (v: Row) => words(v.options) || v.label;
    const money0 = (v: unknown) => money(Number(v), p.currency);
    const priced: Field[] = [
        { name: 'price', label: ['Price', 'السعر'], type: 'number', half: true, hint: [`Empty: as the product, ${money0(p.price)}.`, `فارغ: مثل المنتج، ${money0(p.price)}.`] },
        { name: 'cost', label: ['Cost', 'التكلفة'], type: 'number', half: true, hint: p.cost === null ? ['Empty: not known.', 'فارغ: غير معروفة.'] : [`Empty: as the product, ${money0(p.cost)}.`, `فارغ: مثل المنتج، ${money0(p.cost)}.`] },
    ];
    const edit = (v: Row) => dialogs.form(name(v), {
        initial: v, keepEmpty: true, onDone: changed, save: (body) => catalog('variant.update', { id: v.id, ...body }),
        fields: [{ name: 'sku', label: ['Code (SKU)', 'الكود (SKU)'], required: true, half: true }, { name: 'barcode', label: ['Barcode', 'الباركود'], half: true }, ...priced, { name: 'minStock', label: ['Warn when stock reaches', 'نبّهني عندما يصل المخزون إلى'], type: 'number', step: '1', half: true }, { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: STATUS, half: true, hint: ['The stock changes with “Adjust quantity”.', 'يتغير المخزون من «تعديل الكمية».'] }],
    });
    const applyAll = () => dialogs.form(tr(`Apply to all ${all.length}`, `تطبيق على الكل (${all.length})`), {
        submit: tr('Apply', 'تطبيق'), onDone: (r: Row) => { changed(); notice(tr(`${r.updated} updated.`, `تم تحديث ${r.updated}.`)); },
        fields: [
            { name: 'price', label: ['Price', 'السعر'], type: 'number', half: true, hint: ['Empty: leave as it is.', 'فارغ: اتركه كما هو.'] }, { name: 'cost', label: ['Cost', 'التكلفة'], type: 'number', half: true, hint: ['Empty: leave as it is.', 'فارغ: اتركه كما هو.'] },
            { name: 'minStock', label: ['Warn when stock reaches', 'نبّهني عندما يصل المخزون إلى'], type: 'number', step: '1', half: true }, { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: [['', ['Leave as it is', 'كما هو']], ...STATUS], half: true },
        ],
        save: (body) => catalog('variant.bulkUpdate', { productId: p.id, ...body }),
    });
    const save = () => run('csv', async () => {
        const found = await catalog('variant.list', { ...asked, page: 1, perPage: 5000 });
        saveCsv(`variations-${p.sku}-${isoToday()}`, files.variants(found.items, p));
    });
    const select = 'h-10 w-auto';
    return (
        <div>
            <Back onClick={onBack} />
            <header className="mb-5">
                <div className="flex flex-wrap items-center gap-2"><h2 dir="auto" className="font-display text-xl font-bold text-carbon-900">{p.name}</h2><Code>{p.sku}</Code><StateBadge value={p.status} /></div>
                <p className="mt-1 text-body-sm text-carbon-500">{all.length ? tr(`${num(all.length)} variations, ${num(all.reduce((s, v) => s + v.balance, 0))} pieces`, `${num(all.length)} شكل و${num(all.reduce((s, v) => s + v.balance, 0))} قطعة`) : tr('No variations yet.', 'لا توجد أشكال بعد.')}</p>
            </header>
            <Tabs ariaLabel={tr('Variations', 'الأشكال')} active={tab} onChange={setTab} tabs={[{ key: 'list', label: tr('Variations', 'الأشكال'), count: all.length }, { key: 'options', label: tr('Options', 'الخواص') }]} />
            {!product.data ? <Loading error={product.error} reload={product.reload} /> : tab === 'options' ? <Options product={p} onChanged={(n) => { changed(); notice(tr(`${n} variations created.`, `تم إنشاء ${n} شكل.`)); setTab('list'); }} /> : (
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative min-w-0 flex-1 basis-48"><Search size={16} aria-hidden className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-carbon-400" /><input type="search" dir="auto" aria-label={tr('Search variations', 'بحث في الأشكال')} placeholder={tr('Code, barcode or value', 'الكود أو الباركود أو القيمة')} value={typed} onChange={(e) => setTyped(e.target.value)} className={cn(inputClass, 'h-10 ps-9')} /></div>
                        <Select aria-label={tr('Status', 'الحالة')} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={cn(inputClass, select)}><option value="">{tr('Any status', 'كل الحالات')}</option>{STATUS.map(([v]) => <option key={v} value={v}>{own('status', v)}</option>)}</Select>
                        <Select aria-label={tr('Stock state', 'حالة المخزون')} value={state} onChange={(e) => { setState(e.target.value); setPage(1); }} className={cn(inputClass, select)}><option value="">{tr('Any stock', 'كل المخزون')}</option>{STATES.map((s) => <option key={s} value={s}>{own('stockStatus', s)}</option>)}</Select>
                        <Button variant="secondary" className="px-3" disabled={!rows.length} loading={busy === 'csv'} aria-label={tr('Export as CSV', 'تصدير CSV')} onClick={() => void save()}><Download size={16} /></Button>
                        {all.length > 1 && <Button variant="secondary" onClick={applyAll}>{tr('Apply to all', 'تطبيق على الكل')}</Button>}
                    </div>
                    {!data ? <Loading error={error} reload={reload} /> : !rows.length ? <Empty text={q || status || state ? tr('Nothing matches your search.', 'لا توجد نتائج مطابقة.') : tr('Choose the options first, then the variations are made for you.', 'اختر الخواص أولًا، ثم تُنشأ الأشكال تلقائيًا.')} action={!all.length && <Button size="sm" onClick={() => setTab('options')}>{tr('Choose options', 'اختيار الخواص')}</Button>} /> : (
                        <>
                            <Table
                                rows={rows} name={name}
                                cols={[
                                    { key: 'name', label: tr('Variation', 'الشكل'), cell: (v) => <><button type="button" dir="auto" onClick={() => edit(v)} className="rounded text-start font-medium text-carbon-900 underline-offset-4 hover:underline">{name(v)}</button><span className="block"><Code>{v.sku}</Code></span></> },
                                    { key: 'price', label: tr('Price', 'السعر'), end: true, cell: (v) => <>{money0(v.effectivePrice)}{v.price === null && <span className="block text-xs text-carbon-500">{tr('Same as product', 'مثل المنتج')}</span>}</> },
                                    { key: 'balance', label: tr('Stock', 'المخزون'), end: true, cell: (v) => <span className="inline-flex items-center gap-2"><b className="text-carbon-900">{num(v.balance)}</b><StockBadge value={v.stockStatus} /></span> },
                                    ...((options.warehouses ?? []).length ? [{ key: 'place', label: tr('Place', 'المكان'), cell: (v: Row) => (placeOf(v.warehouseCode, v.bin) ? <Code>{placeOf(v.warehouseCode, v.bin)}</Code> : tr('Unassigned', 'غير محدد')) }] : []),
                                    { key: 'status', label: tr('Status', 'الحالة'), cell: (v) => <StateBadge value={v.status} /> },
                                ]}
                                menu={(v) => [
                                    { label: tr('Edit', 'تعديل'), act: () => edit(v) },
                                    { label: tr('Adjust quantity', 'تعديل الكمية'), act: () => stock.adjust({ noun: 'variant', row: v, name: `${p.name}: ${name(v)}` }, changed) },
                                    { label: tr('Move', 'نقل'), act: () => stock.move({ noun: 'variant', row: v, name: `${p.name}: ${name(v)}` }, changed) },
                                    { label: tr('Delete', 'حذف'), danger: true, act: () => dialogs.confirm(tr('Delete', 'حذف'), tr(`Delete “${name(v)}”? Past orders keep it, but it can no longer be sold.`, `هل تريد حذف «${name(v)}»؟ يبقى في الطلبات السابقة ولا يمكن بيعه بعد ذلك.`), tr('Delete', 'حذف'), () => catalog('variant.delete', { id: v.id }), changed) },
                                ]}
                            />
                            <Pager page={page} perPage={50} total={data.total} go={setPage} />
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
