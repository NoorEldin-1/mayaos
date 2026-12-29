'use client';

import axios from 'axios';
import { Link2, Plus, Printer, Sparkles } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Back, Badge, inputClass, isoToday, Loading, patch, post, Records, Row, ShareLink, useApi, useDialogs, useIsAdmin, useRun, useWords } from '../kit';
import { Frame, Missing } from '../public';
import { PeriodNumbers } from './numbers';

function Report({ id, onBack }: { id: string; onBack: () => void }) {
    const { tr, day, lang } = useWords();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const { data, error, reload } = useApi<Row>(`/api/records/reports/${id}`);
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const edit = () => dialogs.form(tr('Edit', 'تعديل'), { fields: [{ name: 'title', label: ['Title', 'العنوان'], required: true }, { name: 'summary', label: ['Summary', 'الملخص'], type: 'textarea', rows: 8 }], initial: data, keepEmpty: true, save: (body) => patch(`/api/records/reports/${id}`, body), onDone: reload });
    return (
        <div className="space-y-5">
            <Back onClick={onBack} />
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><h2 dir="auto" className="text-xl font-bold">{data.title}</h2><p className="mt-1 text-body-sm text-carbon-500">{day(data.from_day)} – {day(data.to_day)}</p></div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" size="sm" onClick={edit}>{tr('Edit', 'تعديل')}</Button>
                    <Button size="sm" loading={busy === 'share'} variant={data.slug ? 'secondary' : 'primary'} onClick={() => void run('share', () => post(`/api/marketing/reports/${id}/share`, { on: !data.slug })).then(reload)}><Link2 size={14} />{data.slug ? tr('Stop sharing', 'إيقاف المشاركة') : tr('Share', 'مشاركة')}</Button>
                </div>
            </div>
            {data.slug && <Panel title={tr('Anyone with this link can read the report', 'كل من لديه هذا الرابط يمكنه قراءة التقرير')}><ShareLink path={`/marketing-report/${data.slug}`} /></Panel>}
            <Panel title={tr('Summary', 'الملخص')} action={<Button variant="secondary" size="sm" loading={busy === 'summary'} onClick={() => void run('summary', () => post(`/api/marketing/reports/${id}/summary`, { language: lang })).then(reload)}><Sparkles size={14} />{data.summary ? tr('Write again', 'كتابة من جديد') : tr('Write with AI', 'كتابة بالذكاء الاصطناعي')}</Button>}>
                {data.summary ? <p dir="auto" className="whitespace-pre-line text-body-sm leading-relaxed text-carbon-800">{data.summary}</p> : <p className="text-body-sm text-carbon-500">{tr('Say in a few lines what these numbers mean, or let the AI write a first version.', 'اشرح في أسطر قليلة معنى هذه الأرقام، أو دع الذكاء الاصطناعي يكتب نسخة أولى.')}</p>}
            </Panel>
            <PeriodNumbers data={data.data} />
        </div>
    );
}

export default function Reports() {
    const { tr, day } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { run } = useRun();
    const [open, setOpen] = useState<string | null>(null);
    const { data: schedule, reload } = useApi<Row>('/api/marketing/reports/schedule');
    if (open) return <Report id={open} onBack={() => setOpen(null)} />;
    const add = () => dialogs.form(tr('New report', 'تقرير جديد'), {
        fields: [{ name: 'title', label: ['Title', 'العنوان'], hint: ['Empty uses the dates.', 'إذا تركته فارغًا نستخدم التاريخ.'] }, { name: 'from', label: ['From', 'من'], type: 'date', required: true, half: true }, { name: 'to', label: ['To', 'إلى'], type: 'date', required: true, half: true }],
        initial: { from: isoToday(-29), to: isoToday() }, submit: tr('Create', 'إنشاء'), save: (body) => post('/api/marketing/reports', body), onDone: (r) => setOpen(r.id),
    });
    return (
        <div className="space-y-5">
            <Panel>
                <label className="flex flex-wrap items-center justify-between gap-3">
                    <span className="min-w-0"><span className="block text-body-sm font-semibold">{tr('Automatic report', 'تقرير تلقائي')}</span><span className="block text-xs text-carbon-500">{tr('Written when the week or month ends. The admins get a notification.', 'يُكتب عند نهاية الأسبوع أو الشهر، ويصل إشعار للمديرين.')}</span></span>
                    <select disabled={!admin || !schedule} value={schedule?.every ?? ''} onChange={(e) => void run('schedule', () => axios.put('/api/marketing/reports/schedule', { every: e.target.value || null }), tr('Saved', 'تم الحفظ')).then(reload)} className={cn(inputClass, 'h-10 w-auto')}>
                        <option value="">{tr('Off', 'متوقف')}</option><option value="week">{tr('Every week', 'كل أسبوع')}</option><option value="month">{tr('Every month', 'كل شهر')}</option>
                    </select>
                </label>
            </Panel>
            <Records
                resource="reports" fields={[]} onOpen={(r) => setOpen(r.id)} toolbar={() => <Button onClick={add}><Plus size={16} />{tr('New report', 'تقرير جديد')}</Button>}
                empty={['A report keeps the numbers of a period and can be shared with a link.', 'التقرير يحفظ أرقام فترة معينة ويمكن مشاركته برابط.']}
                columns={[
                    { key: 'title', label: ['Title', 'العنوان'] }, { key: 'period', label: ['Period', 'الفترة'], render: (r) => `${day(r.from_day)} – ${day(r.to_day)}` },
                    { key: 'state', label: ['', ''], render: (r) => <span className="flex gap-1">{r.automatic && <Badge>{tr('Automatic', 'تلقائي')}</Badge>}{r.slug && <Badge tone="info">{tr('Shared', 'مشترك')}</Badge>}</span> },
                ]}
            />
        </div>
    );
}

/** What the client sees. */
export function SharedReport({ slug }: { slug: string }) {
    const { tr, day } = useWords();
    const { data, error } = useApi<Row>(`/api/marketing/shared/${slug}`);
    if (!data) return <Missing error={error} />;
    return (
        <Frame title={data.business} wide>
            <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><h1 dir="auto" className="font-display text-2xl font-bold">{data.title}</h1><p className="mt-1 text-body-sm text-carbon-500">{day(data.from_day)} – {day(data.to_day)}</p></div>
                <Button variant="secondary" size="sm" className="print:hidden" onClick={() => window.print()}><Printer size={14} />{tr('Print', 'طباعة')}</Button>
            </div>
            {data.summary && <p dir="auto" className="mb-6 whitespace-pre-line rounded-2xl border border-carbon-200 bg-card p-5 text-body-sm leading-relaxed">{data.summary}</p>}
            <PeriodNumbers data={data.data} />
        </Frame>
    );
}
