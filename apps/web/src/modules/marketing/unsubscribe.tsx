'use client';

import { useState } from 'react';
import { Form, post, Row, useApi, useWords } from '../kit';
import { Frame, Missing, Thanks } from '../public';

export function UnsubscribePage({ token }: { token: string }) {
    const { tr } = useWords();
    const url = `/api/public/email/${token}`;
    const { data, error } = useApi<Row>(url);
    const [done, setDone] = useState(false);
    if (!data) return <Missing error={error} />;
    return (
        <Frame title={data.business}>
            <h1 className="mb-3 font-display text-2xl font-bold">{tr('Stop these emails', 'إيقاف هذه الرسائل')}</h1>
            {done || data.stopped ? <Thanks text={tr(`Done. ${data.business} will not send marketing emails to this address again.`, `تم. لن يرسل ${data.business} رسائل تسويقية إلى هذا البريد مرة أخرى.`)} /> : (
                <>
                    <p className="mb-6 text-body-sm text-carbon-600">{tr('This address will not get marketing emails from this business any more:', 'لن تصل إلى هذا البريد رسائل تسويقية من هذا النشاط بعد الآن:')} <bdi dir="ltr" className="font-medium text-carbon-900">{data.email}</bdi></p>
                    <Form fields={[{ name: 'reason', label: ['Why? (optional)', 'ما السبب؟ (اختياري)'], type: 'textarea', rows: 3 }]} submit={tr('Unsubscribe', 'إلغاء الاشتراك')} save={(body) => post(`${url}/stop`, body)} onDone={() => setDone(true)} />
                </>
            )}
        </Frame>
    );
}
