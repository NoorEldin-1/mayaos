'use client';

/** Papers a customer opens by a link: a quote to answer, an invoice to pay. */
import { Download } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { Badge, Form, Loading, post, Row, useApi, useWords } from './kit';
import { Paper, PrintButton } from './paper';
import { Frame, Missing, Thanks } from './public';
import { Stars } from './stars';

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
            <div className="rounded-2xl border border-carbon-200 bg-card p-5 sm:p-8">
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
    const { tr, day, lang } = useWords();
    const { data, error } = useApi<Row>(`/api/public/invoice/${encodeURIComponent(slug)}`);
    if (!data) return error ? <Missing error={error} /> : <Frame title="MayaOS"><Loading /></Frame>;
    return (
        <Frame title={data.business} wide>
            <div className="mb-5 flex items-center justify-between gap-3">{data.status === 'paid' ? <Badge tone="good">{tr('Paid', 'مدفوعة')}</Badge> : <Badge tone="info">{tr('Waiting to be paid', 'بانتظار السداد')}</Badge>}<div className="flex flex-wrap justify-end gap-2"><a href={`/api/public/invoice/${encodeURIComponent(slug)}/pdf?lang=${lang}`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-2 rounded-lg border border-carbon-200 bg-card px-3 text-xs font-semibold text-carbon-800 hover:bg-carbon-50"><Download size={15} />{tr('Download PDF', 'تنزيل PDF')}</a><PrintButton id="invoice" title={`${tr('Invoice', 'فاتورة')} ${data.number}`} /></div></div>
            <div className="rounded-2xl border border-carbon-200 bg-card p-5 sm:p-8">
                <Paper title={tr('Invoice', 'فاتورة')} business={data.business} row={data} facts={[[tr('Customer', 'العميل'), data.customer_name], [tr('Date', 'التاريخ'), day(data.issued_on)], [tr('Due', 'الاستحقاق'), day(data.due_on)]]} />
            </div>
        </Frame>
    );
}

export function ContractPage({ slug }: { slug: string }) {
    const { tr, moment } = useWords();
    const url = `/api/public/contract/${encodeURIComponent(slug)}`;
    const { data, error, reload } = useApi<Row>(url);
    if (!data) return error ? <Missing error={error} /> : <Frame title="MayaOS"><Loading /></Frame>;
    return (
        <Frame title={data.business} wide>
            <div className="mb-6 flex flex-wrap items-start justify-between gap-3"><h1 dir="auto" className="min-w-0 text-balance font-display text-3xl font-bold">{data.title}</h1><PrintButton id="contract" title={data.title} /></div>
            {data.signed_at && <div className="mb-6"><Thanks text={tr(`Accepted by ${data.signed_by} on ${moment(data.signed_at)}.`, `وافق عليه ${data.signed_by} في ${moment(data.signed_at)}.`)} /></div>}
            <div id="contract" className="rounded-2xl border border-carbon-200 bg-card p-5 sm:p-8">
                <p dir="auto" className="whitespace-pre-wrap leading-relaxed">{data.content}</p>
                <p className="mt-8 border-t border-carbon-100 pt-4 text-xs text-carbon-500">{data.signed_at && <>{tr('Accepted by', 'وافق عليه')} <b dir="auto">{data.signed_by}</b> · {moment(data.signed_at)}<br /></>}{tr('Mark of this text:', 'بصمة هذا النص:')} <span dir="ltr">{data.mark}</span></p>
            </div>
            {!data.signed_at && (
                <section className="mt-8 max-w-md">
                    <h2 className="mb-4 font-display text-xl font-bold">{tr('Accept this document', 'الموافقة على المستند')}</h2>
                    <Form
                        submit={tr('I accept', 'أوافق')} save={(body) => post(`${url}/sign`, { ...body, mark: data.mark })} onDone={reload}
                        fields={[{ name: 'name', label: ['Your full name', 'اسمك بالكامل'], required: true }, { name: 'agree', label: ['I read all of it and I agree', 'قرأته كاملًا وأوافق عليه'], type: 'switch' }]}
                    />
                </section>
            )}
        </Frame>
    );
}

export function JobPage({ slug }: { slug: string }) {
    const { tr } = useWords();
    const url = `/api/public/job/${encodeURIComponent(slug)}`;
    const { data, error } = useApi<Row>(url);
    const [sent, setSent] = useState(false);
    if (!data) return error ? <Missing error={error} /> : <Frame title="MayaOS"><Loading /></Frame>;
    return (
        <Frame title={data.business}>
            <h1 dir="auto" className="text-balance font-display text-3xl font-bold">{data.title}</h1>
            {data.department && <p dir="auto" className="mt-2 text-carbon-600">{data.department}</p>}
            {data.description && <p dir="auto" className="mt-6 whitespace-pre-wrap leading-relaxed text-carbon-700">{data.description}</p>}
            <section className="mt-10 border-t border-carbon-200 pt-8">
                <h2 className="mb-4 font-display text-xl font-bold">{tr('Apply', 'تقدّم للوظيفة')}</h2>
                {sent ? <Thanks text={tr('We received your application. Thank you.', 'وصلنا طلبك. شكرًا لك.')} /> : (
                    <Form
                        submit={tr('Send my application', 'إرسال الطلب')} save={(body) => post(`${url}/apply`, body)} onDone={() => setSent(true)}
                        fields={[
                            { name: 'name', label: ['Name', 'الاسم'], required: true }, { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', required: true, half: true }, { name: 'phone', label: ['Phone', 'الهاتف'], type: 'tel', half: true },
                            { name: 'resume', label: ['Your experience', 'خبراتك'], type: 'textarea', rows: 8, required: true, hint: ['Paste your CV, or write where you worked and what you can do.', 'ألصق سيرتك الذاتية، أو اكتب أين عملت وماذا تجيد.'] },
                            { name: 'link', label: ['Link to your CV or work', 'رابط سيرتك أو أعمالك'], type: 'url' },
                        ]}
                    />
                )}
            </section>
        </Frame>
    );
}

export function RatePage({ slug }: { slug: string }) {
    const { tr } = useWords();
    const url = `/api/public/rate/${encodeURIComponent(slug)}`;
    const { data, error, reload } = useApi<Row>(url);
    if (!data) return error ? <Missing error={error} /> : <Frame title="MayaOS"><Loading /></Frame>;
    return (
        <Frame title={data.business}>
            <h1 className="text-balance font-display text-3xl font-bold">{tr('How did we do?', 'كيف كانت خدمتنا؟')}</h1>
            <p dir="auto" className="mt-2 text-carbon-600">#{data.number} · {data.subject}</p>
            <div className="mt-8 max-w-md">
                {data.rating !== null ? <Thanks text={tr('Thank you for telling us.', 'شكرًا على رأيك.')} /> : (
                    <Form
                        submit={tr('Send', 'إرسال')} save={(body) => post(url, body)} onDone={reload}
                        fields={[{ name: 'rating', label: ['From 1 to 5', 'من 1 إلى 5'], type: 'custom', render: (v, set) => <Stars value={v} onChange={set} /> }, { name: 'note', label: ['Anything to add?', 'هل تريد إضافة شيء؟'], type: 'textarea', rows: 4 }]}
                    />
                )}
            </div>
        </Frame>
    );
}

/** The links are the same for everyone, whatever they think of the business. */
export function ReviewPage({ slug }: { slug: string }) {
    const { tr } = useWords();
    const url = `/api/public/review/${encodeURIComponent(slug)}`;
    const { data, error } = useApi<Row>(url);
    const [sent, setSent] = useState(false);
    if (!data) return error ? <Missing error={error} /> : <Frame title="MayaOS"><Loading /></Frame>;
    const links = ([['google', tr('Rate us on Google', 'قيّمنا على جوجل')], ['facebook', tr('Rate us on Facebook', 'قيّمنا على فيسبوك')], ['tripadvisor', tr('Rate us on Tripadvisor', 'قيّمنا على تريب أدفايزر')], ['trustpilot', tr('Rate us on Trustpilot', 'قيّمنا على تراست بايلوت')]] as const).filter(([k]) => data.links[k]);
    return (
        <Frame title={data.name}>
            <h1 className="text-balance font-display text-3xl font-bold">{tr('How was it?', 'كيف كانت تجربتك؟')}</h1>
            <p className="mt-2 text-carbon-600">{tr('Your honest opinion helps us and helps others.', 'رأيك الصادق يساعدنا ويساعد غيرك.')}</p>
            {links.length > 0 && <ul className="mt-8 space-y-3">{links.map(([k, name]) => <li key={k}><a href={data.links[k]} target="_blank" rel="noopener noreferrer" className="flex h-12 items-center justify-center rounded-lg bg-carbon-900 px-6 font-semibold text-carbon-0 hover:bg-carbon-800">{name}</a></li>)}</ul>}
            <section className="mt-10 border-t border-carbon-200 pt-8">
                <h2 className="mb-4 font-display text-xl font-bold">{tr('Or tell us directly', 'أو أخبرنا مباشرة')}</h2>
                {sent ? <Thanks text={tr('Thank you for telling us.', 'شكرًا على رأيك.')} /> : (
                    <Form
                        submit={tr('Send', 'إرسال')} save={(body) => post(url, body)} onDone={() => setSent(true)}
                        fields={[
                            { name: 'rating', label: ['From 1 to 5', 'من 1 إلى 5'], type: 'custom', render: (v, set) => <Stars value={v} onChange={set} /> }, { name: 'message', label: ['What happened?', 'ماذا حدث؟'], type: 'textarea', rows: 4, required: true },
                            { name: 'name', label: ['Name', 'الاسم'], half: true }, { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', half: true }, { name: 'reply', label: ['I want an answer', 'أريد ردًا'], type: 'switch' },
                        ]}
                    />
                )}
            </section>
        </Frame>
    );
}
