'use client';

import { CopyPlus, Send } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { useOrganization } from '@hooks/useOrganization';
import { router } from '@/lib/inertia';
import { Back, Badge, Field, isoToday, Loading, Option, post, Records, Row, ShareLink, Tone, useIsAdmin, useRun, useWords } from './kit';
import { Lines } from './lines';
import { Paper, PrintButton } from './paper';
import { useSettings } from './shared';

export const QUOTE_STATUS: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['sent', ['Waiting for the customer', 'بانتظار العميل']], ['accepted', ['Accepted', 'مقبول']], ['declined', ['Declined', 'مرفوض']]];
const TONE: Record<string, Tone> = { draft: 'neutral', sent: 'info', accepted: 'good', declined: 'bad' };
const over = (r: Row) => r.status === 'sent' && r.valid_until.slice(0, 10) < isoToday();

export const QUOTE_FIELDS: Field[] = [
    { name: 'title', label: ['Offer', 'العرض'], required: true, hint: ['For example: monthly coffee supply.', 'مثل: توريد قهوة شهري.'] },
    { name: 'contact_id', label: ['Customer', 'العميل'], type: 'ref', from: 'contacts', half: true },
    { name: 'customer_name', label: ['Or write a name', 'أو اكتب الاسم'], half: true },
    { name: 'items', label: ['Lines', 'البنود'], type: 'custom', big: true, render: (v, change) => <Lines value={v} onChange={change} /> },
    { name: 'tax_rate', label: ['Tax %', 'الضريبة %'], type: 'number', half: true },
    { name: 'valid_until', label: ['Valid until', 'صالح حتى'], type: 'date', half: true, required: true },
    { name: 'deal_id', label: ['Deal', 'الصفقة'], type: 'ref', from: 'deals', hint: ['It is won by itself when the customer accepts.', 'تُكسب تلقائيًا عندما يقبل العميل.'] },
    { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 },
];

export function QuoteBadge({ row }: { row: Row }) {
    const { tr, label } = useWords();
    return over(row) ? <Badge tone="warn">{tr('Expired', 'منتهي')}</Badge> : <Badge tone={TONE[row.status]}>{label(QUOTE_STATUS, row.status)}</Badge>;
}

function Quote({ row, onBack, onChange }: { row: Row; onBack: () => void; onChange: (row: Row) => void }) {
    const { tr, day, label, moment } = useWords();
    const org = useOrganization();
    const admin = useIsAdmin();
    const { busy, run } = useRun();
    return (
        <>
            <div className="flex items-start justify-between gap-3"><Back onClick={onBack} /><PrintButton id="invoice" title={`${tr('Quote', 'عرض سعر')} ${row.number}`} /></div>
            <div className="space-y-5">
                <Panel title={tr('The customer’s answer', 'رد العميل')} action={<QuoteBadge row={row} />}>
                    <div className="space-y-3 text-body-sm">
                        {row.status === 'draft' && (
                            <>
                                <p className="text-carbon-600">{tr('Make the link and send it to the customer. They accept or decline from their phone; after that the quote cannot be changed.', 'أنشئ الرابط وأرسله للعميل، ليقبل أو يرفض من هاتفه. بعدها لا يمكن تعديل العرض.')}</p>
                                <Button loading={busy === 'send'} onClick={() => void run('send', () => post<Row>(`/api/sales/quotes/${row.id}/send`)).then((r) => r && onChange(r))}><Send size={16} />{tr('Make the link', 'إنشاء الرابط')}</Button>
                            </>
                        )}
                        {row.status === 'sent' && (
                            <>
                                <ShareLink path={`/quote/${row.slug}`} />
                                <p className="text-carbon-500">{row.viewed_at ? tr(`Opened by the customer on ${moment(row.viewed_at)}`, `فتحه العميل في ${moment(row.viewed_at)}`) : tr('Not opened yet.', 'لم يُفتح بعد.')}</p>
                            </>
                        )}
                        {row.status === 'accepted' && <p>{tr('Accepted by', 'قبله')} <b dir="auto">{row.decided_by}</b> · {moment(row.decided_at)}</p>}
                        {row.status === 'declined' && <p dir="auto" className="[overflow-wrap:anywhere]">{moment(row.decided_at)}{row.decline_reason && ` · ${row.decline_reason}`}</p>}
                        <div className="flex flex-wrap gap-2">
                            {row.status === 'accepted' && row.invoice_id && admin && <Button size="sm" onClick={() => void router.visit('/finance#invoices')}>{tr('Open invoice', 'عرض الفاتورة')}</Button>}
                            {row.status !== 'draft' && <Button size="sm" variant="secondary" loading={busy === 'copy'} onClick={() => void run('copy', () => post<Row>(`/api/sales/quotes/${row.id}/copy`), tr('A new draft is ready.', 'مسودة جديدة جاهزة.')).then((r) => r && onChange(r))}><CopyPlus size={14} />{tr('Copy as a new quote', 'نسخ كعرض جديد')}</Button>}
                        </div>
                    </div>
                </Panel>
                <Panel bodyClassName="p-5 sm:p-8">
                    <Paper
                        title={tr('Quote', 'عرض سعر')} business={org?.name} row={row}
                        facts={[[tr('Offer', 'العرض'), row.title], [tr('Customer', 'العميل'), row.customer_name], [tr('Valid until', 'صالح حتى'), day(row.valid_until)], [tr('Status', 'الحالة'), label(QUOTE_STATUS, row.status)]]}
                    />
                </Panel>
            </div>
        </>
    );
}

export function Quotes({ onChanged }: { onChanged: () => void }) {
    const { tr, money, day } = useWords();
    const { settings } = useSettings();
    const [open, setOpen] = useState<Row | null>(null);
    if (open) return <Quote key={open.id} row={open} onBack={() => setOpen(null)} onChange={(r) => { setOpen(r); onChanged(); }} />;
    if (!settings) return <Loading />;
    return (
        <Records
            resource="quotes" fields={QUOTE_FIELDS} add={['New quote', 'عرض سعر جديد']} onOpen={setOpen} defaults={{ tax_rate: settings.tax_rate, valid_until: isoToday(14) }}
            empty={['No quotes yet. Write one, send its link, and the customer accepts it from their phone.', 'لا توجد عروض أسعار بعد. اكتب عرضًا وأرسل رابطه، ليقبله العميل من هاتفه.']}
            filters={[{ name: 'status', label: ['Status', 'الحالة'], options: QUOTE_STATUS }]}
            canEdit={(r) => r.status === 'draft'} canDelete={(r) => r.status !== 'accepted'}
            columns={[
                { key: 'number', label: ['Quote', 'العرض'], render: (r) => `#${r.number} ${r.title}` },
                { key: 'customer_name', label: ['Customer', 'العميل'], render: (r) => <span dir="auto">{r.customer_name}</span> },
                { key: 'status', label: ['Status', 'الحالة'], render: (r) => <QuoteBadge row={r} /> },
                { key: 'valid_until', label: ['Valid until', 'صالح حتى'], render: (r) => day(r.valid_until) },
                { key: 'total', label: ['Total', 'الإجمالي'], end: true, render: (r) => money(r.total, r.currency) },
            ]}
            actions={(r) => r.status === 'draft' && <Button size="sm" onClick={() => setOpen(r)}>{tr('Send', 'إرسال')}</Button>}
        />
    );
}
