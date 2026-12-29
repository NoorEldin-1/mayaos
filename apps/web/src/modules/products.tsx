'use client';

import { FileText, PackagePlus } from 'lucide-react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { router } from '@/lib/inertia';
import { Badge, Empty, Field, Loading, Option, post, Records, Row, Section, Tone, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';
import { Lines } from './lines';
import { Insights, Purchases, StockTools, Suppliers, unit } from './purchasing';
import { useSettings } from './shared';

const KINDS: readonly Option[] = [['physical', ['Product', 'منتج']], ['digital', ['Digital product', 'منتج رقمي']], ['service', ['Service', 'خدمة']]];
const REASONS: readonly Option[] = [['purchase', ['Purchase (in)', 'شراء (وارد)']], ['return', ['Return (in)', 'مرتجع (وارد)']], ['damage', ['Damage (out)', 'تالف (صادر)']], ['adjustment', ['Count correction (+ or −)', 'تصحيح جرد (+ أو −)']]];
const MOVE_NAMES: readonly Option[] = [...REASONS, ['sale', ['Sale', 'بيع']], ['transfer', ['Between warehouses', 'نقل بين المستودعات']], ['count', ['Shelf count', 'جرد']]];
const STATUS: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['confirmed', ['Confirmed', 'مؤكد']], ['fulfilled', ['Delivered', 'تم التسليم']], ['cancelled', ['Cancelled', 'ملغي']]];
const TONE: Record<string, Tone> = { draft: 'neutral', confirmed: 'info', fulfilled: 'good', cancelled: 'bad' };
const PRODUCT: Field[] = [
    { name: 'name', label: ['Name', 'الاسم'], required: true },
    { name: 'kind', label: ['Type', 'النوع'], type: 'select', options: KINDS, half: true },
    { name: 'sku', label: ['Code (SKU)', 'الكود (SKU)'], half: true },
    { name: 'price', label: ['Price', 'السعر'], type: 'number', half: true, required: true },
    { name: 'cost', label: ['Cost', 'التكلفة'], type: 'number', half: true },
    { name: 'low_stock_at', label: ['Warn when stock reaches', 'نبّهني عندما يصل المخزون إلى'], type: 'number', step: '1', hint: ['For products only.', 'للمنتجات فقط.'] },
    { name: 'description', label: ['Description', 'الوصف'], type: 'textarea', hint: ['The AI Call Center and Website read this.', 'يقرأه مركز الاتصال الذكي وصفحة الموقع.'] },
    { name: 'supplier_id', label: ['Supplier', 'المورد'], type: 'ref', from: 'suppliers' },
    { name: 'active', label: ['Offered for sale', 'معروض للبيع'], type: 'switch' },
];

function Orders({ currency, onStock }: { currency: string; onStock: () => void }) {
    const { tr, money, label, moment } = useWords();
    const admin = useIsAdmin();
    const { busy, run } = useRun();
    const { data: contacts } = useApi<Row>('/api/records/contacts?all=1');
    const step = (row: Row, name: string, reload: () => void) => void run(row.id + name, () => post(`/api/stock/orders/${row.id}/${name}`)).then(() => { reload(); onStock(); });
    return (
        <Records
            resource="orders" add={['New order', 'طلب جديد']}
            fields={[
                { name: 'contact_id', label: ['Customer', 'العميل'], type: 'ref', from: 'contacts', half: true },
                { name: 'warehouse_id', label: ['Warehouse', 'المستودع'], type: 'ref', from: 'warehouses', half: true },
                { name: 'items', label: ['Products', 'المنتجات'], type: 'custom', render: (v, set) => <Lines products value={v} onChange={set} /> },
                { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 },
            ]}
            empty={['No orders yet. A confirmed order takes its products out of stock.', 'لا توجد طلبات بعد. تأكيد الطلب يخصم منتجاته من المخزون.']}
            filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATUS }]}
            canEdit={(r) => r.status === 'draft'} canDelete={(r) => r.status === 'draft'}
            columns={[
                { key: 'number', label: ['Order', 'الطلب'], render: (r) => `#${r.number}` },
                { key: 'contact_id', label: ['Customer', 'العميل'], render: (r) => <span dir="auto">{contacts?.data.find((c: Row) => c.id === r.contact_id)?.name ?? '—'}</span> },
                { key: 'items', label: ['Products', 'المنتجات'], render: (r) => <span dir="auto">{r.items.map((i: Row) => `${i.quantity} × ${i.name}`).join('، ')}</span> },
                { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={TONE[r.status]}>{label(STATUS, r.status)}</Badge> },
                { key: 'created_at', label: ['Date', 'التاريخ'], render: (r) => moment(r.created_at) },
                { key: 'total', label: ['Total', 'الإجمالي'], end: true, render: (r) => money(r.total, currency) },
            ]}
            actions={(r, reload) => (
                <>
                    {r.status === 'draft' && <Button size="sm" loading={busy === `${r.id}confirm`} onClick={() => step(r, 'confirm', reload)}>{tr('Confirm', 'تأكيد')}</Button>}
                    {r.status === 'confirmed' && <Button size="sm" loading={busy === `${r.id}fulfill`} onClick={() => step(r, 'fulfill', reload)}>{tr('Delivered', 'تم التسليم')}</Button>}
                    {admin && ['confirmed', 'fulfilled'].includes(r.status) && (
                        <Button size="sm" variant="secondary" loading={busy === `${r.id}invoice`} onClick={() => void run(`${r.id}invoice`, () => post(`/api/stock/orders/${r.id}/invoice/create`)).then((x) => x && router.visit('/finance#invoices'))}>
                            <FileText size={14} />{r.invoice_id ? tr('Open invoice', 'عرض الفاتورة') : tr('Make invoice', 'إنشاء فاتورة')}
                        </Button>
                    )}
                    {r.status === 'confirmed' && <Button size="sm" variant="ghost" loading={busy === `${r.id}cancel`} onClick={() => step(r, 'cancel', reload)}>{tr('Cancel', 'إلغاء')}</Button>}
                </>
            )}
        />
    );
}

function Stock({ levels, variants, reload }: { levels: Row[]; variants: Row[]; reload: () => void }) {
    const { tr, label, moment, num } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const moves = useApi<Row>('/api/stock/moves');
    const products = useApi<Row>('/api/records/products?all=1&kind=physical');
    const warehouses = useApi<Row>('/api/records/warehouses?all=1');
    if (!moves.data || !products.data || !warehouses.data) return <Loading error={moves.error ?? products.error ?? warehouses.error} />;
    const goods: Row[] = products.data.data;
    const places: Row[] = warehouses.data.data;
    const changed = () => { reload(); moves.reload(); warehouses.reload(); };
    /** Of a product with all its variations, or of one of them ("product:variation"). */
    const at = (key: string, warehouse: string) => levels.filter((l) => l.warehouse_id === warehouse && (l.product_id === key || (l.variant_id && `${l.product_id}:${l.variant_id}` === key))).reduce((s, l) => s + l.quantity, 0);
    /** What can be moved and counted: a product, or each of its variations. */
    const units: Row[] = goods.flatMap((g) => (g.has_variants ? variants.filter((v) => v.product_id === g.id).map((v) => ({ id: `${g.id}:${v.id}`, name: `${g.name} (${v.label})` })) : [g]));
    const move = () =>
        dialogs.form(tr('Stock in or out', 'حركة مخزون'), {
            fields: [
                { name: 'product_id', label: ['Product', 'المنتج'], type: 'custom', render: (v, set) => (
                    <select required aria-label={tr('Product', 'المنتج')} value={v} onChange={(e) => set(e.target.value)} className="h-10 w-full rounded-lg border border-carbon-200 bg-card px-3 text-sm">
                        <option value="">{tr('Choose', 'اختر')}</option>
                        {units.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                ) },
                { name: 'warehouse_id', label: ['Warehouse', 'المستودع'], type: 'ref', from: 'warehouses', hint: ['Left empty, the first warehouse is used.', 'إذا تُرك فارغًا يُستخدم أول مستودع.'] },
                { name: 'reason', label: ['Reason', 'السبب'], type: 'select', options: REASONS, half: true },
                { name: 'quantity', label: ['Quantity', 'الكمية'], type: 'number', step: '1', required: true, half: true },
                { name: 'note', label: ['Note', 'ملاحظة'] },
            ],
            save: (body) => post('/api/stock/moves', { ...body, ...unit(body.product_id), quantity: body.reason === 'damage' ? -Math.abs(body.quantity) : body.reason === 'adjustment' ? body.quantity : Math.abs(body.quantity) }),
            onDone: changed,
        });
    if (!goods.length) return <Empty text={tr('Add a product in the catalog first; its stock appears here.', 'أضف منتجًا في الكتالوج أولًا، وسيظهر مخزونه هنا.')} />;
    return (
        <div className="space-y-5">
            {admin && <div className="flex flex-wrap justify-end gap-2"><StockTools goods={units} places={places} at={at} onDone={changed} /><Button onClick={move}><PackagePlus size={16} />{tr('Stock in or out', 'حركة مخزون')}</Button></div>}
            <Panel title={tr('On hand', 'المتاح الآن')} bodyClassName="relative overflow-x-auto">
                <table className="w-full text-body-sm">
                    <thead><tr className="border-b border-carbon-100 text-xs text-carbon-500">
                        <th scope="col" className="px-5 py-3 text-start font-medium">{tr('Product', 'المنتج')}</th>
                        {places.map((w) => <th key={w.id} scope="col" dir="auto" className="px-3 py-3 text-end font-medium">{w.name}</th>)}
                        <th scope="col" className="px-5 py-3 text-end font-medium">{tr('Total', 'الإجمالي')}</th>
                    </tr></thead>
                    <tbody>
                        {goods.map((g) => {
                            const total = levels.filter((l) => l.product_id === g.id).reduce((s, l) => s + l.quantity, 0);
                            const low = g.low_stock_at !== null && total <= g.low_stock_at;
                            return (
                                <tr key={g.id} className="border-b border-carbon-100 last:border-0">
                                    <th scope="row" className="px-5 py-3 text-start font-medium"><div dir="auto" className="min-w-32 max-w-md [overflow-wrap:anywhere]">{g.name}</div></th>
                                    {places.map((w) => <td key={w.id} className="px-3 py-3 text-end tabular-nums text-carbon-600">{num(at(g.id, w.id))}</td>)}
                                    <td className="px-5 py-3 text-end tabular-nums"><span className="inline-flex items-center gap-2">{low && <Badge tone="warn">{tr('Low', 'منخفض')}</Badge>}<b>{num(total)}</b></span></td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </Panel>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('Last moves', 'آخر الحركات')}>
                    {!moves.data.moves.length ? <p className="text-body-sm text-carbon-500">{tr('Nothing moved yet.', 'لا توجد حركات بعد.')}</p> : (
                        <ul className="space-y-3 text-body-sm">
                            {moves.data.moves.slice(0, 20).map((m: Row) => (
                                <li key={m.id} className="flex items-start justify-between gap-3">
                                    <div className="min-w-0"><div dir="auto" className="truncate font-medium">{goods.find((g) => g.id === m.product_id)?.name ?? '—'}</div><div className="text-xs text-carbon-500">{label(MOVE_NAMES, m.reason)} · {moment(m.created_at)}</div></div>
                                    <span dir="ltr" className="shrink-0 font-semibold tabular-nums">{m.quantity > 0 ? '+' : '−'}{Math.abs(m.quantity)}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>
                <Panel title={tr('Warehouses', 'المستودعات')}>
                    <Records
                        // The first stock move makes a warehouse by itself.
                        key={String(places.length > 0)}
                        resource="warehouses" write={admin} add={['Add a warehouse', 'إضافة مستودع']} onChanged={changed}
                        fields={[{ name: 'name', label: ['Name', 'الاسم'], required: true }, { name: 'location', label: ['Place', 'المكان'] }]}
                        columns={[{ key: 'name', label: ['Name', 'الاسم'] }, { key: 'location', label: ['Place', 'المكان'] }]}
                        empty={['No warehouses yet. The first stock move creates one named Main.', 'لا توجد مستودعات بعد. أول حركة مخزون تنشئ مستودعًا باسم Main.']}
                        canDelete={(w) => !levels.some((l) => l.warehouse_id === w.id && l.quantity !== 0)}
                    />
                </Panel>
            </div>
        </div>
    );
}

export default function Products() {
    const { tr, money, label, num } = useWords();
    const admin = useIsAdmin();
    const { currency } = useSettings();
    const { data, error, reload } = useApi<Row>('/api/stock');
    const levels: Row[] = data?.levels ?? [];
    const total = (id: string) => levels.filter((l) => l.product_id === id).reduce((s, l) => s + l.quantity, 0);
    return (
        <Section module="products" tabs={[{ key: 'catalog', label: ['Catalog', 'الكتالوج'] }, { key: 'stock', label: ['Stock', 'المخزون'] }, { key: 'orders', label: ['Orders', 'الطلبات'] }, { key: 'purchases', label: ['Purchases', 'المشتريات'], admin: true }, { key: 'suppliers', label: ['Suppliers', 'الموردون'], admin: true }, { key: 'insights', label: ['Insights', 'التحليل'], admin: true }]}>
            {(tab, go) => (
                <>
                    {tab === 'catalog' && (
                        <Records
                            resource="products" fields={PRODUCT} write={admin} defaults={{ active: true }} add={['Add a product', 'إضافة منتج']}
                            empty={['Nothing in the catalog yet. Add what you sell; orders, calls and your website use it.', 'الكتالوج فارغ. أضف ما تبيعه، فالطلبات والمكالمات وصفحتك تعتمد عليه.']}
                            filters={[{ name: 'kind', label: ['Type', 'النوع'], options: KINDS }]}
                            columns={[
                                { key: 'name', label: ['Name', 'الاسم'] },
                                { key: 'kind', label: ['Type', 'النوع'], render: (r) => label(KINDS, r.kind) },
                                { key: 'price', label: ['Price', 'السعر'], end: true, render: (r) => money(r.price, currency) },
                                { key: 'margin', label: ['Margin', 'هامش الربح'], end: true, render: (r) => (r.cost !== null && r.price > 0 ? `${num(((r.price - r.cost) / r.price) * 100)}%` : '—') },
                                { key: 'stock', label: ['Stock', 'المخزون'], end: true, render: (r) => (r.kind !== 'physical' ? '—' : r.low_stock_at !== null && total(r.id) <= r.low_stock_at ? <Badge tone="warn">{num(total(r.id))} · {tr('low', 'منخفض')}</Badge> : num(total(r.id))) },
                                { key: 'active', label: ['Status', 'الحالة'], render: (r) => <Badge tone={r.active ? 'good' : 'neutral'}>{r.active ? tr('For sale', 'معروض') : tr('Hidden', 'مخفي')}</Badge> },
                            ]}
                        />
                    )}
                    {tab === 'stock' && (data ? <Stock levels={levels} variants={data.variants} reload={reload} /> : <Loading error={error} reload={reload} />)}
                    {tab === 'orders' && <Orders currency={currency} onStock={reload} />}
                    {tab === 'purchases' && <Purchases currency={currency} onStock={reload} />}
                    {tab === 'suppliers' && <Suppliers />}
                    {tab === 'insights' && <Insights go={go} />}
                </>
            )}
        </Section>
    );
}
