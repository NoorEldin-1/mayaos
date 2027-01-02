'use client';

/** Goods and files in one list, because people think of them as one catalog. */
import { Boxes, Layers, PackageX, TriangleAlert, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import { useModalStore } from '@stores/useModalStore';
import { Badge, FieldBox, Option, Row, useIsAdmin, useRun, useWords } from '../kit';
import { CatalogImport } from '../import/catalog';
import { messageOf } from '../messages';
import { useItemAdditions } from './additions';
import { useFiles } from './files';
import { useDefs } from './form';
import { CatalogList } from './list';
import { ProductForm } from './product-form';
import { useStockForms } from './stock';
import { catalog, refusal, useCatalog } from './store';
import { Code, placeOf, StateBadge, StockBadge } from './table';
import { Variations } from './variants';
import { useFieldWords } from './words';

const SORTS: readonly Option[] = [['updatedAt', ['Last updated', 'آخر تحديث']], ['name', ['Name', 'الاسم']], ['sku', ['Code (SKU)', 'الكود (SKU)']], ['price', ['Price', 'السعر']], ['balance', ['Stock', 'المخزون']]];

export function Photo({ src, name }: { src?: string | null; name: string }) {
    // eslint-disable-next-line @next/next/no-img-element
    return src ? <img src={src} alt="" loading="lazy" className="size-9 shrink-0 rounded-lg border border-carbon-200 object-cover" /> : <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-carbon-100 text-xs font-semibold uppercase text-carbon-500">{name.trim().slice(0, 2)}</span>;
}

/** Asks how many first, then wants that number typed, because nothing here can be ticked back. */
function DeleteAll({ onDone }: { onDone: () => void }) {
    const { tr, lang, num } = useWords();
    const { close } = useModalStore();
    const [look, setLook] = useState<Row | null>(null);
    const [typed, setTyped] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [out, setOut] = useState<Row | null>(null);
    const count = () => catalog('product.deleteAll', { dryRun: true }).then(setLook, (e: unknown) => setError(messageOf(e, lang)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { void count(); }, []);
    const go = async () => {
        setBusy(true);
        setError('');
        try { setOut(await catalog('product.deleteAll', { confirm: look!.total })); onDone(); } catch (e) {
            setError(messageOf(e, lang));
            setTyped('');
            if (refusal(e).reason_code === 'catalog_changed') await count();
        } finally { setBusy(false); }
    };
    const kept = (out ?? look)?.skipped as Row[] | undefined;
    return (
        <div className="space-y-5 text-body-sm text-carbon-700">
            {out ? <p>{tr(`${num(out.deleted)} products deleted.`, `تم حذف ${num(out.deleted)} منتج.`)}</p> : !look ? !error && <p role="status">{tr('Counting…', 'جارٍ العد…')}</p>
                : !look.total ? <p>{tr('There are no products to delete.', 'لا توجد منتجات للحذف.')}</p>
                : <p>{tr(`This deletes ${num(look.total - look.skippedCount)} of ${num(look.total)} products, whatever is filtered on the screen. Services and past orders stay.`, `سيُحذف ${num(look.total - look.skippedCount)} من ${num(look.total)} منتج، مهما كان الفلتر على الشاشة. تبقى الخدمات والطلبات السابقة.`)}</p>}
            {kept && kept.length > 0 && <div><p className="mb-1.5 font-medium">{tr('These are on open orders and stay:', 'منتجات على طلبات مفتوحة وستبقى:')}</p><ul className="max-h-40 space-y-1 overflow-y-auto">{kept.map((k) => <li key={k.id}><span dir="auto">{k.name}</span> · <Code>{k.orderNumber}</Code></li>)}</ul></div>}
            {!out && look && look.total > look.skippedCount && <FieldBox field={{ name: 'confirm', label: [`Type ${look.total} to confirm`, `اكتب ${look.total} للتأكيد`] }} value={typed} onChange={(v) => setTyped(String(v))} />}
            {error && <p role="alert" className="text-error">{error}</p>}
            <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={close}>{out ? tr('Close', 'إغلاق') : tr('Cancel', 'إلغاء')}</Button>
                {!out && <Button variant="danger" loading={busy} disabled={!look?.total || typed.trim() !== String(look.total)} onClick={() => void go()}>{tr('Delete all', 'حذف الكل')}</Button>}
            </div>
        </div>
    );
}

export function ProductsTab({ go, onStock }: { go: (tab: string) => void; onStock: () => void }) {
    const { tr, num, money } = useWords();
    const admin = useIsAdmin();
    const { open } = useModalStore();
    const { notice } = useRun();
    const { options, load } = useCatalog();
    const { own } = useFieldWords();
    const files = useFiles();
    const stock = useStockForms();
    const additions = useItemAdditions();
    const [variants, setVariants] = useState<{ row: Row; reload: () => void } | null>(null);
    const physical = useDefs('product_physical');
    const digital = useDefs('product_digital');
    // A field both kinds have is one column.
    const defs = options.profile?.sellsPhysical === false ? digital : [...physical, ...digital.filter((d) => !physical.some((p) => p.key === d.key))];
    const currency: string = options.currency ?? 'USD';
    const changed = () => { onStock(); void load('categories', 'tags', 'options'); };
    const edit = (reload: () => void, record?: Row) => open(record ? tr('Edit the product', 'تعديل المنتج') : tr('Add a product', 'إضافة منتج'), <ProductForm record={record} onWarehouse={() => go('warehouses')} onDone={(p) => { reload(); notice(record ? tr(`${p.name} was saved.`, `تم حفظ «${p.name}».`) : tr(`${p.name} was added.`, `تمت إضافة «${p.name}».`)); }} />, 'wide');
    return (
        <>
            {variants && <Variations product={variants.row} onBack={() => { variants.reload(); setVariants(null); }} />}
            <div hidden={Boolean(variants)}>
                <CatalogList
                    noun="product" file="products" defs={defs} sorts={SORTS} start={{ sort: 'updatedAt', dir: 'desc' }} hint={tr('Name, code or barcode', 'الاسم أو الكود أو الباركود')} hide={['sku', 'stockStatus', 'binId', 'dtype', 'sold']}
                    add={tr('Add a product', 'إضافة منتج')} onAdd={(reload) => edit(reload)} onImport={(reload) => open(tr('Import products', 'استيراد المنتجات'), <CatalogImport entity="product" onDone={reload} />, true)} canStatus onChanged={changed} lines={(items) => files.products(items, defs)}
                    empty={tr('Nothing in the catalog yet. Add what you sell; orders, calls and your website use it.', 'الكتالوج فارغ. أضف ما تبيعه، فالطلبات والمكالمات وصفحتك تعتمد عليه.')}
                    deleteText={(name) => tr(`Delete “${name}”? Past orders keep it, but it can no longer be sold.`, `هل تريد حذف «${name}»؟ يبقى في الطلبات السابقة ولا يمكن بيعه بعد ذلك.`)}
                    kpis={(k) => (
                        <>
                            <KpiCard accent="neutral" icon={Boxes} label={tr('Products', 'المنتجات')} value={num(k.totalSkus)} hint={tr(`${num(k.physicalCount)} physical, ${num(k.digitalCount)} digital`, `${num(k.physicalCount)} مادي و${num(k.digitalCount)} رقمي`)} />
                            <KpiCard accent="neutral" icon={TriangleAlert} label={tr('Low stock', 'مخزون منخفض')} value={num(k.lowStockCount)} hint={tr('At or below the minimum', 'عند الحد الأدنى أو أقل')} />
                            <KpiCard accent="neutral" icon={PackageX} label={tr('Out of stock', 'نفد مخزونها')} value={num(k.outOfStockCount)} hint={tr('Nothing on hand', 'لا يوجد منها شيء')} />
                            {k.inventoryValue !== null && <KpiCard accent="neutral" icon={Wallet} label={tr('Value of the stock', 'قيمة المخزون')} value={<span className="text-lg sm:text-2xl">{money(k.inventoryValue, k.currency)}</span>} hint={tr('Quantity × cost', 'الكمية × التكلفة')} />}
                        </>
                    )}
                    scene={{
                        label: tr('what you sell, by picture', 'ما تبيعه بالصور'), eyebrow: tr('Product', 'المنتج'),
                        item: (p) => {
                            const state = p.kind === 'physical' ? p.stockStatus : null;
                            return {
                                title: p.name, image: p.imageUrl, value: money(p.price, p.currency), status: p.status !== 'active' ? tr('Not active', 'غير نشط') : state ? own('stockStatus', state) : own('kind', p.kind),
                                tone: p.status !== 'active' ? 'neutral' : state === 'out_of_stock' ? 'bad' : state === 'low_stock' ? 'warn' : 'good',
                                facts: [[tr('Code', 'الكود'), p.sku && <bdi dir="ltr">{p.sku}</bdi>], [tr('In stock', 'المتاح'), p.kind === 'physical' ? num(p.balance) : null], [tr('Place', 'المكان'), p.kind === 'physical' && placeOf(p.warehouseCode, p.bin) ? <bdi dir="ltr">{placeOf(p.warehouseCode, p.bin)}</bdi> : null]],
                            };
                        },
                    }}
                    cells={{
                        name: (p, reload) => (
                            <div className="flex items-center gap-3">
                                <Photo src={p.imageUrl} name={p.name} />
                                <div className="min-w-0">
                                    <button type="button" dir="auto" onClick={() => edit(reload, p)} className="max-w-full rounded text-start font-medium text-carbon-900 underline-offset-4 [overflow-wrap:anywhere] hover:underline">{p.name}</button>
                                    <div className="flex items-center gap-2"><Code>{p.sku}</Code>{p.hasVariants && <button type="button" aria-label={tr(`View variations of ${p.name}`, `عرض أشكال ${p.name}`)} title={tr('Variations', 'الأشكال')} onClick={() => setVariants({ row: p, reload })} className="rounded text-carbon-500 hover:text-carbon-900"><Layers size={14} /></button>}</div>
                                </div>
                            </div>
                        ),
                        kind: (p) => <Badge>{p.kind === 'digital' ? own('dtype', p.dtype) : own('kind', p.kind)}</Badge>,
                        status: (p) => <StateBadge value={p.status} />,
                        price: (p) => money(p.price, p.currency),
                        cost: (p) => (p.cost === null ? '—' : <>{money(p.cost, p.currency)}{p.price > 0 && <span className="block text-xs text-carbon-500">{tr(`${num(((p.price - p.cost) / p.price) * 100)}% margin`, `هامش ${num(((p.price - p.cost) / p.price) * 100)}%`)}</span>}</>),
                        balance: (p) => (p.kind === 'physical'
                            ? <span className="inline-flex flex-col items-end gap-1"><span className="inline-flex items-center gap-2"><b className="text-carbon-900">{num(p.balance)}</b><StockBadge value={p.stockStatus} /></span>{p.hasVariants && <span className="text-xs text-carbon-500">{tr('plus stock across variations', 'بالإضافة لمخزون الأشكال')}</span>}</span>
                            : p.limit.mode === 'limited' ? <span dir="ltr" className={p.sold >= p.limit.qty ? 'font-semibold text-error' : ''}>{num(p.sold)} / {num(p.limit.qty)}</span> : <span>∞ <span className="text-xs text-carbon-500">{tr(`${num(p.sold)} sold`, `بيع ${num(p.sold)}`)}</span></span>),
                        warehouseId: (p) => (p.kind !== 'physical' ? '—' : placeOf(p.warehouseCode, p.bin) ? <Code>{placeOf(p.warehouseCode, p.bin)}</Code> : tr('Unassigned', 'غير محدد')),
                    }}
                    menu={(p, reload) => [
                        { label: tr('Edit', 'تعديل'), act: () => edit(reload, p) },
                        { label: tr('Add-ons', 'الإضافات'), act: () => additions('product', p) },
                        ...(p.kind === 'physical' ? [
                            { label: tr('Variations', 'الأشكال'), act: () => setVariants({ row: p, reload }) },
                            { label: tr('Adjust quantity', 'تعديل الكمية'), act: () => stock.adjust({ noun: 'product', row: p, name: p.name }, reload) },
                            { label: tr('Move', 'نقل'), act: () => stock.move({ noun: 'product', row: p, name: p.name }, reload) },
                        ] : []),
                    ]}
                    more={(reload) => (admin ? [{ label: tr('Delete all products…', 'حذف كل المنتجات…'), danger: true, act: () => open(tr('Delete all products', 'حذف كل المنتجات'), <DeleteAll onDone={reload} />) }] : [])}
                />
            </div>
        </>
    );
}
