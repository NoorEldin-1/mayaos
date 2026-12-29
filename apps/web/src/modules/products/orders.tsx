'use client';

import { FileText } from 'lucide-react';
import Button from '@components/UI/Button';
import { router } from '@/lib/inertia';
import { Badge, Option, post, Records, Row, Tone, useApi, useIsAdmin, useRun, useWords } from '../kit';
import { Lines } from '../lines';

const STATUS: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['confirmed', ['Confirmed', 'مؤكد']], ['fulfilled', ['Delivered', 'تم التسليم']], ['cancelled', ['Cancelled', 'ملغي']]];
const TONE: Record<string, Tone> = { draft: 'neutral', confirmed: 'info', fulfilled: 'good', cancelled: 'bad' };

export function Orders({ currency, onStock }: { currency: string; onStock: () => void }) {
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
