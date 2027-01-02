'use client';

import { TextArea } from '@components/Controls';
import { FilePlus2, Scale, ScanSearch, Sparkles } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { useOnScreen } from '@stores/useOnScreen';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { GroupTree } from '@/scenes/groups';
import { useItems } from '@/scenes/rows';
import { ContractLife, Dates, Templates } from './contract';
import Ask from './legal/ask';
import Check from './legal/check';
import { legal, Verdict } from './legal/parts';
import { useSettings } from './shared';
import { Back, Badge, Field, inputClass, isoToday, Loading, Option, patch, post, Records, Row, Section, Tone, useApi, useDialogs, useRun, useWords } from './kit';

export const KINDS: readonly Option[] = [
    ['contract', ['Contract', 'عقد']], ['service', ['Service agreement', 'اتفاقية خدمات']], ['nda', ['Confidentiality (NDA)', 'اتفاقية سرية']], ['employment', ['Employment', 'عقد عمل']],
    ['lease', ['Lease', 'عقد إيجار']], ['msa', ['Master agreement (MSA)', 'اتفاقية إطارية']], ['dpa', ['Data processing (DPA)', 'اتفاقية معالجة بيانات']], ['sow', ['Statement of work (SOW)', 'نطاق عمل']],
    ['terms', ['Terms and conditions', 'شروط وأحكام']], ['policy', ['Policy', 'سياسة']], ['other', ['Other', 'أخرى']],
];
const STATUS: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['active', ['Active', 'سارٍ']], ['ended', ['Ended', 'منتهٍ']]];
const LEVELS: readonly Option[] = [['critical', ['Very high', 'مرتفع جدًا']], ['high', ['High', 'مرتفع']], ['medium', ['Medium', 'متوسط']], ['low', ['Low', 'منخفض']]];
const TONE: Record<string, Tone> = { critical: 'bad', high: 'bad', medium: 'warn', low: 'neutral' };
const DETAILS: Field[] = [
    { name: 'title', label: ['Title', 'العنوان'], required: true },
    { name: 'kind', label: ['Type', 'النوع'], type: 'select', options: KINDS, half: true },
    { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: STATUS, half: true },
    { name: 'party', label: ['Other party', 'الطرف الآخر'], half: true },
    { name: 'value', label: ['Value', 'القيمة'], type: 'number', half: true },
    { name: 'starts_on', label: ['Starts', 'يبدأ'], type: 'date', half: true },
    { name: 'ends_on', label: ['Ends', 'ينتهي'], type: 'date', half: true, hint: ['Admins are reminded 30 days before.', 'يصل تذكير للمديرين قبلها بـ30 يومًا.'] },
];

function Document({ id, onBack, onOpen }: { id: string; onBack: () => void; onOpen: (id: string) => void }) {
    const { tr, label, lang, num } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/records/documents/${id}`);
    useOnScreen('document', id, data?.title);
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    const [text, setText] = useState<string | null>(null);
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const review = data.review;
    const changed = text !== null && text !== data.content;
    return (
        <>
            <Back onClick={onBack} />
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-5">
                <Panel className="lg:col-span-3" title={<span dir="auto">{data.title}</span>} sub={[label(KINDS, data.kind), data.party].filter(Boolean).join(' · ')} action={<Button size="sm" variant="secondary" onClick={() => dialogs.form(tr('Document details', 'بيانات المستند'), { fields: DETAILS, initial: data, keepEmpty: true, save: (body) => patch(`/api/records/documents/${id}`, body), onDone: reload })}>{tr('Details', 'البيانات')}</Button>}>
                    <TextArea dir="auto" aria-label={tr('Document text', 'نص المستند')} rows={24} readOnly={Boolean(data.slug)} value={text ?? data.content} onChange={(e) => setText(e.target.value)} className={cn(inputClass, 'py-3 leading-7')} />
                    <div className="mt-3 flex justify-end"><Button disabled={!changed} loading={busy === 'save'} onClick={() => void run('save', () => patch(`/api/records/documents/${id}`, { content: text }), tr('Saved.', 'تم الحفظ.')).then((r) => { if (r) { setText(null); reload(); } })}>{tr('Save text', 'حفظ النص')}</Button></div>
                </Panel>
                <div className="space-y-5 lg:col-span-2">
                <Panel title={tr('Review', 'المراجعة')} sub={tr('Points out what to ask a lawyer about. It is not legal advice.', 'توضح ما يستحق سؤال محامٍ عنه، وليست استشارة قانونية.')}>
                    {review && (
                        <div dir="auto" className="mb-5 space-y-5 text-body-sm">
                            {review.risk_level && <p className="flex flex-wrap items-center gap-2"><Badge tone={TONE[review.risk_level]}>{tr('Risk', 'المخاطر')}: {label(LEVELS, review.risk_level)}</Badge><span className="text-xs text-carbon-500">{tr(`${num(review.risk_score)} of 100`, `${num(review.risk_score)} من 100`)}</span></p>}
                            <p className="text-carbon-700">{review.summary}</p>
                            {review.flags?.length > 0 && <ul className="flex flex-wrap gap-1.5" aria-label={tr('What stands out', 'ما يلفت النظر')}>{review.flags.map((f: string, i: number) => <li key={i}><Badge>{f}</Badge></li>)}</ul>}
                            {review.risks.length > 0 && (
                                <ul className="space-y-4">
                                    {review.risks.map((r: Row, i: number) => (
                                        <li key={i} className="border-t border-carbon-100 pt-4">
                                            <div className="mb-1.5 flex items-start gap-2"><Badge tone={TONE[r.level]}>{label(LEVELS, r.level)}</Badge><b className="min-w-0">{r.problem}</b></div>
                                            {r.category && <p className="mb-1 text-xs text-carbon-500">{r.category}</p>}
                                            {r.clause && <blockquote className="border-s-2 border-carbon-200 ps-3 text-carbon-500">{r.clause}</blockquote>}
                                            {r.suggestion && <p className="mt-1.5 text-carbon-700">{r.suggestion}</p>}
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {([['missing', tr('Missing clauses', 'بنود ناقصة')], ['recommendations', tr('Before you sign', 'قبل التوقيع')], ['dates', tr('Dates to remember', 'مواعيد مهمة')]] as const).map(([key, name]) => review[key]?.length > 0 && <div key={key}><h3 className="font-semibold">{name}</h3><ul className="mt-1 list-disc space-y-1 ps-5 text-carbon-700">{review[key].map((s: string, i: number) => <li key={i}>{s}</li>)}</ul></div>)}
                            {review.sources?.length > 0 && <p className="text-xs text-carbon-500">{tr('Read with these texts', 'رُوجعت بالاستعانة بـ')}: {review.sources.join(tr(', ', '، '))}</p>}
                        </div>
                    )}
                    <Button variant="secondary" disabled={changed} loading={busy === 'review'} onClick={() => void run('review', () => post(`/api/legal/documents/${id}/review`, { language: lang })).then(reload)}><ScanSearch size={16} />{review ? tr('Review again', 'مراجعة مرة أخرى') : tr('Review this document', 'راجع هذا المستند')}</Button>
                    <Button className="mt-2" variant="secondary" disabled={changed} loading={busy === 'law'} onClick={() => void run('law', () => legal('review_document', { document_id: id })).then((r) => { if (r) dialogs.open(tr('Beside the law', 'في ضوء القانون'), <Verdict result={r as Row} />, true); })}><Scale size={16} />{tr('Check against the law', 'قارنه بالقانون')}</Button>
                    {changed && <p className="mt-2 text-xs text-carbon-500">{tr('Save the text first.', 'احفظ النص أولًا.')}</p>}
                </Panel>
                <ContractLife document={data} onChange={() => { setText(null); reload(); }} onOpen={onOpen} />
                </div>
            </div>
        </>
    );
}

export default function Legal() {
    const { tr, say, num, label, day, lang } = useWords();
    const dialogs = useDialogs();
    const of = useItems(useSettings().currency);
    const [open, setOpen] = useState<string | null>(null);
    const ending = (r: Row) => r.status === 'active' && r.ends_on && r.ends_on.slice(0, 10) <= isoToday(30);
    const draft = () =>
        dialogs.form(tr('Draft a document', 'صياغة مستند'), {
            fields: [
                { name: 'title', label: ['Title', 'العنوان'], required: true }, { name: 'kind', label: ['Type', 'النوع'], type: 'select', options: KINDS, half: true }, { name: 'party', label: ['Other party', 'الطرف الآخر'], half: true },
                { name: 'terms', label: ['What was agreed?', 'ما الذي اتُّفق عليه؟'], type: 'textarea', rows: 6, required: true, hint: ['Price, duration, who does what. Anything missing stays in [brackets] for you to fill in.', 'السعر والمدة ودور كل طرف. وما لم تذكره يبقى بين [أقواس] لتكمله.'] },
                { name: 'country', label: ['Country', 'الدولة'] },
            ],
            submit: tr('Draft', 'صياغة'), save: (body) => post('/api/legal/draft', { ...body, language: lang }), onDone: (r: Row) => setOpen(r.id),
        });
    return (
        <Section
            module="legal-advisor"
            tabs={[
                { key: 'documents', label: ['Documents', 'المستندات'], admin: true }, { key: 'ask', label: ['Ask', 'اسأل'] }, { key: 'check', label: ['Check a document', 'مراجعة مستند'] },
                { key: 'templates', label: ['Templates', 'النماذج'], admin: true }, { key: 'dates', label: ['Dates', 'المواعيد'], admin: true },
            ]}
        >
            {(tab, go) => (tab === 'ask' ? <Ask /> : tab === 'check' ? <Check /> : open ? <Document key={open} id={open} onBack={() => setOpen(null)} onOpen={setOpen} /> : tab === 'templates' ? <Templates kinds={KINDS} onOpen={(id) => { setOpen(id); go('documents'); }} /> : tab === 'dates' ? <Dates onOpen={(id) => { setOpen(id); go('documents'); }} /> : (
                <Records
                    resource="documents" onOpen={(r) => setOpen(r.id)} add={['Add a document', 'إضافة مستند']}
                    fields={[...DETAILS, { name: 'content', label: ['Text', 'النص'], type: 'textarea', rows: 8, required: true }]}
                    toolbar={() => <Button variant="secondary" onClick={draft}><Sparkles size={16} />{tr('Draft with AI', 'صياغة بالذكاء الاصطناعي')}</Button>}
                    scene={{
                        id: 'legal', label: ['the documents by what they are', 'المستندات حسب نوعها'], eyebrow: ['Document', 'المستند'], item: of.documents,
                        draw: ({ items, rows, picked, onPick }) => (
                            <GroupTree
                                picked={picked} onPick={onPick} none={tr('None of this kind.', 'لا شيء من هذا النوع.')} core={{ value: num(rows.length), label: tr('documents here', 'مستندات هنا') }}
                                groups={KINDS.map(([key, name]) => {
                                    const at = rows.map((r, i) => (r.kind === key ? i : -1)).filter((i) => i >= 0);
                                    const soon = at.filter((i) => ending(rows[i])).length;
                                    return { id: key, title: say(name), items: at.map((i) => items[i]), note: soon ? tr(`${num(soon)} ending`, `${num(soon)} تنتهي قريبًا`) : undefined };
                                })}
                            />
                        ),
                    }}
                    empty={['No documents yet. Draft one, or paste a contract you received to review it.', 'لا توجد مستندات بعد. صُغ مستندًا، أو ألصق عقدًا وصلك لمراجعته.']}
                    filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATUS }, { name: 'kind', label: ['Type', 'النوع'], options: KINDS }]}
                    columns={[
                        { key: 'title', label: ['Document', 'المستند'] },
                        { key: 'kind', label: ['Type', 'النوع'], render: (r) => label(KINDS, r.kind) },
                        { key: 'party', label: ['Other party', 'الطرف الآخر'], render: (r) => <span dir="auto">{r.party ?? '—'}</span> },
                        { key: 'status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={r.status === 'active' ? 'good' : 'neutral'}>{label(STATUS, r.status)}</Badge> },
                        { key: 'signed_at', label: ['Signing', 'التوقيع'], render: (r) => (r.signed_at ? <Badge tone="good">{tr('Signed', 'موقّع')}</Badge> : r.slug ? <Badge tone="info">{tr('Waiting', 'بانتظار التوقيع')}</Badge> : '—') },
                        { key: 'ends_on', label: ['Ends', 'ينتهي'], render: (r) => <span className="inline-flex flex-wrap items-center gap-2">{day(r.ends_on)}{ending(r) && <Badge tone="warn">{tr('Soon', 'قريبًا')}</Badge>}</span> },
                        { key: 'review', label: ['Review', 'المراجعة'], render: (r) => (r.review ? <span className="inline-flex items-center gap-1"><FilePlus2 size={14} />{tr(`${r.review.risks.length} points`, `${r.review.risks.length} ملاحظة`)}</span> : '—') },
                    ]}
                />
            ))}
        </Section>
    );
}
