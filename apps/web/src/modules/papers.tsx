'use client';

/** Papers a customer opens by a link: a quote to answer, an invoice to pay. */
import { useState } from 'react';
import Button from '@components/UI/Button';
import { Badge, Form, Loading, post, Row, useApi, useWords } from './kit';
import { Paper, PrintButton } from './paper';
import { Frame, Missing, Thanks } from './public';

export function QuotePage({ slug }: { slug: string }) {
    const { tr, day } = useWords();
    const url = `/api/public/quote/${encodeURIComponent(slug)}`;
    const { data, error, reload } = useApi<Row>(url);
    const [answer, setAnswer] = useState<'accept' | 'decline' | null>(null);
    if (!data) return error ? <Missing error={error} /> : <Frame title="MayaOS"><Loading /></Frame>;
    const waiting = data.status === 'sent' && !data.expired;
    return (
        <Frame title={data.business} wide>
            <h1 dir="auto" className="mb-6 text-balance font-display text-3xl font-bold">{data.title}</h1>
            {data.status === 'accepted' && <div className="mb-6"><Thanks text={tr('This offer was accepted. Thank you; the team will contact you.', 'تم قبول هذا العرض. شكرًا لك، وسيتواصل معك الفريق.')} /></div>}
            {data.status === 'declined' && <p role="status" className="mb-6 rounded-2xl bg-carbon-100 p-5 text-body-sm">{tr('This offer was declined. Thank you for the answer.', 'تم رفض هذا العرض. شكرًا على ردك.')}</p>}
            {data.expired && <p role="status" className="mb-6 rounded-2xl bg-warning-bg p-5 text-body-sm">{tr('This offer has ended. Ask the business for a new one.', 'انتهت مدة هذا العرض. اطلب عرضًا جديدًا.')}</p>}
            <div className="rounded-2xl border border-carbon-200 p-5 sm:p-8">
                <Paper title={tr('Quote', 'عرض سعر')} business={data.business} row={data} facts={[[tr('For', 'إلى'), data.customer_name], [tr('Valid until', 'صالح حتى'), day(data.valid_until)]]} />
            </div>
            {waiting && (
                <section className="mt-8">
                    {!answer && <div className="flex flex-wrap gap-3"><Button size="lg" onClick={() => setAnswer('accept')}>{tr('Accept the offer', 'قبول العرض')}</Button><Button size="lg" variant="secondary" onClick={() => setAnswer('decline')}>{tr('Decline', 'رفض')}</Button></div>}
                    {answer === 'accept' && <div className="max-w-md"><Form submit={tr('I accept', 'أوافق')} onCancel={() => setAnswer(null)} fields={[{ name: 'name', label: ['Write your full name to accept', 'اكتب اسمك بالكامل للموافقة'], required: true }]} save={(body) => post(`${url}/accept`, body)} onDone={reload} /></div>}
                    {answer === 'decline' && <div className="max-w-md"><Form submit={tr('Decline the offer', 'رفض العرض')} onCancel={() => setAnswer(null)} fields={[{ name: 'reason', label: ['What would make it better? (optional)', 'ما الذي يجعله أفضل؟ (اختياري)'], type: 'textarea', rows: 3 }]} save={(body) => post(`${url}/decline`, body)} onDone={reload} /></div>}
                </section>
            )}
        </Frame>
    );
}

export function InvoicePage({ slug }: { slug: string }) {
    const { tr, day } = useWords();
    const { data, error } = useApi<Row>(`/api/public/invoice/${encodeURIComponent(slug)}`);
    if (!data) return error ? <Missing error={error} /> : <Frame title="MayaOS"><Loading /></Frame>;
    return (
        <Frame title={data.business} wide>
            <div className="mb-5 flex items-center justify-between gap-3">{data.status === 'paid' ? <Badge tone="good">{tr('Paid', 'مدفوعة')}</Badge> : <Badge tone="info">{tr('Waiting to be paid', 'بانتظار السداد')}</Badge>}<PrintButton id="invoice" title={`${tr('Invoice', 'فاتورة')} ${data.number}`} /></div>
            <div className="rounded-2xl border border-carbon-200 p-5 sm:p-8">
                <Paper title={tr('Invoice', 'فاتورة')} business={data.business} row={data} facts={[[tr('Customer', 'العميل'), data.customer_name], [tr('Date', 'التاريخ'), day(data.issued_on)], [tr('Due', 'الاستحقاق'), day(data.due_on)]]} />
            </div>
        </Frame>
    );
}
