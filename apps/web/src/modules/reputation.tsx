'use client';

import { FileDrop, Select } from '@components/Controls';
import { AlertTriangle, Lightbulb, MessageSquareWarning, RefreshCw, Smile, Sparkles, Star, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Track } from '@components/Scene';
import { MoodScene } from '@/scenes/growth';
import { useItems } from '@/scenes/rows';
import { readCsv } from './csv';
import { AskForReviews } from './places';
import Guard from './reputation/guard';
import Health from './reputation/health';
import { LEVEL_TONE, LEVELS, PLACES, REPLIES, reputation, SOURCES, TONES } from './reputation/parts';
import Sources from './reputation/places';
import Reports from './reputation/reports';
import { Back, Badge, Columns, Empty, Field, inputClass, isoToday, Loading, Option, patch, post, Records, Row, Section, Tone, useApi, useDialogs, useRun, useWords } from './kit';

const MOODS: readonly Option[] = [['positive', ['Positive', 'إيجابي']], ['neutral', ['Neutral', 'محايد']], ['negative', ['Negative', 'سلبي']]];
const TONE: Record<string, Tone> = { positive: 'good', neutral: 'neutral', negative: 'bad' };
const REVIEW: Field[] = [
    { name: 'source', label: ['Where', 'المصدر'], type: 'select', options: PLACES, half: true },
    { name: 'posted_at', label: ['Date', 'التاريخ'], type: 'date', required: true, half: true },
    { name: 'author', label: ['Who wrote it', 'الكاتب'], half: true },
    { name: 'rating', label: ['Stars (1–5)', 'النجوم (1–5)'], type: 'number', step: '1', half: true },
    { name: 'content', label: ['What they wrote', 'نص الرأي'], type: 'textarea', required: true },
    { name: 'url', label: ['Link', 'الرابط'], type: 'url' },
];

function Overview({ open }: { open: (id: string) => void }) {
    const { tr, day, num, lang } = useWords();
    const { data, error, reload } = useApi<Row>('/api/reputation/summary');
    const { busy, run, notice } = useRun();
    const [advice, setAdvice] = useState<Row | null>(null);
    if (!data) return <Loading error={error} reload={reload} />;
    const refresh = <Button loading={busy === 'refresh'} onClick={() => void run('refresh', () => post('/api/reputation/refresh')).then((r) => { if (r) { notice(tr(`${r.collected} new messages, ${r.analyzed} read.`, `${r.collected} رسالة جديدة، وتمت قراءة ${r.analyzed}.`)); reload(); } })}><RefreshCw size={16} />{tr('Read new feedback', 'اقرأ الآراء الجديدة')}</Button>;
    if (!data.total) return <Empty icon={<Smile size={20} />} text={tr('Nothing to read yet. Collect what customers wrote in the inbox, or add reviews from Google and other places.', 'لا توجد آراء بعد. اجمع ما كتبه العملاء في صندوق الوارد، أو أضف التقييمات من جوجل وغيره.')} action={refresh} />;
    const read = data.moods.positive + data.moods.neutral + data.moods.negative;
    return (
        <div className="space-y-5">
            {data.crisis && <p role="alert" className="flex items-start gap-3 rounded-2xl border border-error-border bg-error-bg p-4 text-body-sm text-error"><AlertTriangle size={18} className="mt-0.5 shrink-0" />{tr('Negative feedback rose sharply this week. Read the negative reviews first and answer them.', 'ارتفعت الآراء السلبية بشدة هذا الأسبوع. ابدأ بقراءة الآراء السلبية والرد عليها.')}</p>}
            <div className="flex justify-end">{refresh}</div>
            <MoodScene data={data} onOpen={open}><div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <KpiCard accent="neutral" icon={Star} label={tr('Average stars', 'متوسط النجوم')} value={data.average ?? '—'} />
                <KpiCard accent="neutral" icon={Smile} label={tr('Positive', 'إيجابي')} value={read ? `${Math.round((data.moods.positive / read) * 100)}%` : '—'} hint={tr(`of ${read} read`, `من ${read} مقروءة`)} />
                <KpiCard accent={data.moods.negative ? 'error' : 'neutral'} icon={MessageSquareWarning} label={tr('Negative', 'سلبي')} value={data.moods.negative} hint={tr('Last 90 days', 'آخر 90 يومًا')} />
                <KpiCard accent="neutral" icon={AlertTriangle} label={tr('Negative, no reply', 'سلبي بلا رد')} value={data.unanswered} />
            </div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('Mood by week', 'المزاج أسبوعيًا')}><Columns title={tr('Mood by week', 'المزاج أسبوعيًا')} series={[tr('Positive', 'إيجابي'), tr('Negative', 'سلبي')]} rows={data.weeks.map((w: Row) => ({ name: day(w.from), values: [w.positive, w.negative] }))} format={(n) => num(n)} /></Panel>
                <Panel title={tr('What people talk about', 'ما يتحدث عنه الناس')} sub={tr('The arrow compares complaints of the last 30 days with the 30 before.', 'يقارن السهم شكاوى آخر 30 يومًا بالـ30 التي قبلها.')}>
                    {!data.topics.length ? <p className="text-body-sm text-carbon-500">{tr('Topics appear after the feedback is read.', 'تظهر المواضيع بعد قراءة الآراء.')}</p> : <ul className="space-y-3 text-body-sm">{data.topics.map((t: Row) => <li key={t.name} className="flex items-center justify-between gap-3"><span dir="auto" className="min-w-0 truncate">{t.name}</span><span className="flex shrink-0 items-center gap-2 tabular-nums text-carbon-600">{t.total}{t.negative > 0 && <Badge tone="bad">{tr(`${t.negative} negative`, `${t.negative} سلبي`)}</Badge>}{t.negative_now > t.negative_before ? <span className="text-xs text-error" title={tr('Negative in the last 30 days, against the 30 before', 'السلبي في آخر 30 يومًا مقارنة بما قبلها')}>▲ {t.negative_before}→{t.negative_now}</span> : t.negative_now < t.negative_before ? <span className="text-xs text-success" title={tr('Negative in the last 30 days, against the 30 before', 'السلبي في آخر 30 يومًا مقارنة بما قبلها')}>▼ {t.negative_before}→{t.negative_now}</span> : null}</span></li>)}</ul>}
                </Panel>
            </div>
            <Panel title={tr('What to improve', 'ما الذي تحسّنه')} action={<Button size="sm" variant="secondary" loading={busy === 'advice'} onClick={() => void run('advice', () => post('/api/reputation/advice', { language: lang })).then((r) => r && setAdvice(r))}><Lightbulb size={15} />{tr('Advise me', 'انصحني')}</Button>}>
                {!advice ? <p className="text-body-sm text-carbon-500">{tr('Reads the latest feedback and says what to fix first.', 'يقرأ أحدث الآراء ويحدد ما يجب إصلاحه أولًا.')}</p> : <div dir="auto" className="space-y-3 text-body-sm"><p>{advice.summary}</p><ol className="list-decimal space-y-2 ps-5">{advice.actions.map((a: Row, i: number) => <li key={i}><b>{a.title}</b><p className="text-carbon-600">{a.why}</p></li>)}</ol></div>}
            </Panel>
            </div></MoodScene>
        </div>
    );
}

function Review({ id, onBack }: { id: string; onBack: () => void }) {
    const { tr, say, label, day, lang } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/records/reviews/${id}`);
    const { busy, run, notice } = useRun();
    const [text, setText] = useState<string | null>(null);
    const [type, setType] = useState('friendly');
    if (!data) return <><Back onClick={onBack} /><Loading error={error} /></>;
    const reply = text ?? data.reply ?? '';
    return (
        <>
            <Back onClick={onBack} />
            <Panel title={<span dir="auto">{data.author || tr('Someone', 'مجهول')}</span>} sub={`${label(SOURCES, data.source)} · ${day(data.posted_at)}${data.rating ? ` · ${data.rating}/5` : ''}`} action={data.sentiment && <Badge tone={TONE[data.sentiment]}>{label(MOODS, data.sentiment)}</Badge>} className="max-w-3xl">
                {(data.tone || (data.risk_level && data.risk_level !== 'low')) && <div className="mb-3 flex flex-wrap items-center gap-2">{data.tone && <Badge tone="bad">{label(TONES, data.tone)}</Badge>}{data.risk_level && data.risk_level !== 'low' && <Badge tone={LEVEL_TONE[data.risk_level]}>{tr('Risk', 'الخطر')}: {label(LEVELS, data.risk_level)}</Badge>}{(data.risk_flags ?? []).map((f: string) => <Badge key={f}>{f}</Badge>)}</div>}
                <p dir="auto" className="whitespace-pre-wrap text-body text-carbon-800">{data.content}</p>
                {data.url && <a href={data.url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-body-sm underline underline-offset-2">{tr('Open the review', 'فتح التقييم')}</a>}
                <div className="mt-6 space-y-2 border-t border-carbon-100 pt-5">
                    <label className="block space-y-1.5 text-sm font-medium">{tr('Reply', 'الرد')}<textarea dir="auto" rows={5} value={reply} onChange={(e) => setText(e.target.value)} className={cn(inputClass, 'py-2 font-normal leading-relaxed')} /></label>
                    <p className="text-xs text-carbon-500">{tr('Copy the reply to where the review was written, then mark it as answered. MayaOS does not post it for you.', 'انسخ الرد إلى المكان الذي كُتب فيه التقييم، ثم علّم عليه كمُجاب. لا ينشره MayaOS نيابة عنك.')}</p>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                        <Select aria-label={tr('Style', 'الأسلوب')} value={type} onChange={(e) => setType(e.target.value)} className={cn(inputClass, 'h-10 w-auto')}>{REPLIES.map(([key, name]) => <option key={key} value={key}>{say(name)}</option>)}</Select>
                        <Button variant="ghost" loading={busy === 'suggest'} onClick={() => void run('suggest', () => reputation('generate_response', { mention_id: id, response_type: type, language: lang })).then((r) => { if (r?.response) setText(r.response); else if (r) notice(tr('The AI did not answer. Try again in a minute.', 'لم يرد الذكاء الاصطناعي. حاول مرة أخرى بعد دقيقة.'), false); })}><Sparkles size={16} />{tr('Suggest a reply', 'اقترح ردًا')}</Button>
                        <Button variant="secondary" disabled={!reply} onClick={() => void run('copy', () => navigator.clipboard.writeText(reply), tr('Copied.', 'تم النسخ.'))}>{tr('Copy', 'نسخ')}</Button>
                        <Button loading={busy === 'save'} onClick={() => void run('save', () => patch(`/api/records/reviews/${id}`, { reply: reply || null, replied: !data.replied })).then(reload)}>{data.replied ? tr('Mark as not answered', 'تعليم كغير مُجاب') : tr('Mark as answered', 'تعليم كمُجاب')}</Button>
                    </div>
                </div>
            </Panel>
        </>
    );
}

/** `first` is a review another tab asked for. */
function Reviews({ first, onTaken }: { first: string | null; onTaken: () => void }) {
    const { tr, say, label, day } = useWords();
    const dialogs = useDialogs();
    const { notice } = useRun();
    const of = useItems();
    const [open, setOpen] = useState(first);
    useEffect(() => { onTaken(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    if (open) return <Review id={open} onBack={() => setOpen(null)} />;
    const upload = (reload: () => void) =>
        dialogs.form(tr('Import reviews', 'استيراد التقييمات'), {
            fields: [
                { name: 'source', label: ['Where they are from', 'مصدرها'], type: 'select', options: PLACES },
                { name: 'csv', label: ['CSV file with columns date, author, rating, text', 'ملف CSV بأعمدة: التاريخ، الاسم، التقييم، النص'], type: 'custom', render: (_v, set) => <FileDrop required accept=".csv,text/csv" aria-label={tr('CSV file', 'ملف CSV')} onFiles={([f]) => { if (f) void readCsv(f).then(set); else set(''); }} /> },
            ],
            submit: tr('Import', 'استيراد'), save: (body) => post('/api/reputation/import', body), onDone: (r: Row) => { notice(tr(`${r.imported} reviews added.`, `أُضيف ${r.imported} تقييم.`)); reload(); },
        });
    return (
        <Records
            resource="reviews" fields={REVIEW} defaults={{ posted_at: isoToday() }} add={['Add a review', 'إضافة تقييم']} onOpen={(r) => setOpen(r.id)} canEdit={(r) => r.source !== 'inbox'}
            toolbar={(reload) => <Button variant="secondary" onClick={() => upload(reload)}><Upload size={16} />{tr('Import', 'استيراد')}</Button>}
            scene={{
                id: 'reviews', label: ['opinions by mood', 'الآراء حسب المزاج'], eyebrow: ['Opinion', 'الرأي'], item: of.reviews,
                draw: ({ items, rows, picked, onPick }) => <Track picked={picked} onPick={onPick} none={tr('None here.', 'لا شيء هنا.')} stops={[...[...MOODS].reverse().map(([key, name]) => ({ id: key, title: say(name), items: items.filter((_, i) => rows[i].sentiment === key) })), { id: 'none', title: tr('Not read yet', 'لم تُقرأ بعد'), items: items.filter((_, i) => !rows[i].sentiment) }]} />,
            }}
            empty={['No reviews yet. Add them by hand or import a CSV file.', 'لا توجد تقييمات بعد. أضفها يدويًا أو استورد ملف CSV.']}
            filters={[{ name: 'sentiment', label: ['Mood', 'المزاج'], options: MOODS }, { name: 'source', label: ['Source', 'المصدر'], options: SOURCES }, { name: 'replied', label: ['Reply', 'الرد'], options: [['true', ['Answered', 'مُجاب']], ['false', ['No reply', 'بلا رد']]] }]}
            columns={[
                { key: 'content', label: ['Review', 'الرأي'], render: (r) => <span className="line-clamp-2">{r.content}</span> },
                { key: 'source', label: ['Source', 'المصدر'], render: (r) => label(SOURCES, r.source) },
                { key: 'rating', label: ['Stars', 'النجوم'], end: true, render: (r) => (r.rating ? `${r.rating}/5` : '—') },
                { key: 'sentiment', label: ['Mood', 'المزاج'], render: (r) => (r.sentiment ? <Badge tone={TONE[r.sentiment]}>{label(MOODS, r.sentiment)}</Badge> : tr('Not read', 'لم يُقرأ')) },
                { key: 'replied', label: ['Reply', 'الرد'], render: (r) => (r.source === 'inbox' ? '—' : r.replied ? <Badge tone="good">{tr('Answered', 'مُجاب')}</Badge> : tr('No reply', 'بلا رد')) },
                { key: 'posted_at', label: ['Date', 'التاريخ'], render: (r) => day(r.posted_at) },
            ]}
        />
    );
}

export default function Reputation() {
    const [review, setReview] = useState<string | null>(null);
    return (
        <Section module="reputation-intelligence" wide={['overview', 'reviews']} tabs={[{ key: 'overview', label: ['Overview', 'نظرة عامة'] }, { key: 'reviews', label: ['Reviews', 'الآراء'] }, { key: 'health', label: ['Score and alerts', 'الدرجة والتنبيهات'] }, { key: 'sources', label: ['Sources', 'المصادر'] }, { key: 'reports', label: ['Reports', 'التقارير'] }, { key: 'guard', label: ['Protect and compete', 'الحماية والمنافسة'], manager: true }, { key: 'ask', label: ['Ask for reviews', 'طلب التقييم'] }]}>
            {(tab, go) => (tab === 'reviews' ? <Reviews first={review} onTaken={() => setReview(null)} /> : tab === 'health' ? <Health /> : tab === 'sources' ? <Sources /> : tab === 'guard' ? <Guard /> : tab === 'reports' ? <Reports open={(id) => { setReview(id); go('reviews'); }} /> : tab === 'ask' ? <AskForReviews /> : <Overview open={(id) => { setReview(id); go('reviews'); }} />)}
        </Section>
    );
}
