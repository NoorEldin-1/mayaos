'use client';

import { askFirst } from '@components/UI/Ask';
import { FileDrop } from '@components/Controls';
import axios from 'axios';
import { FileUp, Link2, Plus, RotateCw, Search, Settings2, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Empty, Field, Form, inputClass, Loading, Option, post, Row, useApi, useDialogs, useRun, useWords } from '../kit';
import { localize } from '../messages';

const act = (action: string, input: object = {}) => post('/api/admin/legal/run', { action, input }) as Promise<Row>;
const BUSY = ['pending', 'extracting', 'chunking', 'embedding'];
const STEPS: readonly Option[] = [['pending', ['Waiting', 'بانتظار القراءة']], ['extracting', ['Reading the file', 'قراءة الملف']], ['chunking', ['Finding the articles', 'تحديد المواد']], ['embedding', ['Preparing for search', 'التجهيز للبحث']], ['ready', ['Ready', 'جاهز']], ['failed', ['Failed', 'فشل']]];
const REFUSED: readonly Option[] = [['criminal', ['Criminal matters', 'المسائل الجنائية']], ['family_personal', ['Family matters', 'الأحوال الشخصية']], ['active_lawsuit', ['A running lawsuit', 'دعوى قائمة']], ['complex_tax', ['Complex tax planning', 'التخطيط الضريبي المعقد']], ['religious_ruling', ['Religious rulings', 'الفتاوى']]];
const LISTS: readonly Option[] = [['countries', ['Countries', 'الدول']], ['document_types', ['Kinds of document', 'أنواع المستندات']], ['topics', ['Topics', 'الموضوعات']], ['authorities', ['Authorities', 'الجهات']]];

function useNames(taxonomy: Row) {
    const { lang } = useWords();
    const name = (t: Row): string => (lang === 'ar' ? t.name_ar : t.name_en);
    return { name, find: (kind: string, code: string | null) => { const t = taxonomy[kind].find((x: Row) => x.code === code); return t ? name(t) : (code ?? ''); }, options: (kind: string): Option[] => taxonomy[kind].filter((t: Row) => t.active).map((t: Row) => [t.code, [t.name_en, t.name_ar]]) };
}

const choice = 'rounded-lg border px-3 py-1.5 text-xs transition-colors';
function Topics({ options, value, onChange }: { options: readonly Option[]; value: string[]; onChange: (v: string[]) => void }) {
    const { say } = useWords();
    return <div className="flex flex-wrap gap-1.5">{options.map(([code, words]) => <button key={code} type="button" aria-pressed={value.includes(code)} onClick={() => onChange(value.includes(code) ? value.filter((v) => v !== code) : [...value, code])} className={cn(choice, value.includes(code) ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 text-carbon-700 hover:border-carbon-400')}>{say(words)}</button>)}</div>;
}

function Library({ data, reload }: { data: Row; reload: () => void }) {
    const { tr, label, num, day, lang } = useWords();
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    const { find, options } = useNames(data.taxonomy);
    const authorities: Option[] = [['', ['Not given', 'غير محددة']], ...options('authorities')];
    const what: Field[] = [
        { name: 'title', label: ['Title', 'العنوان'], required: true },
        { name: 'country_code', label: ['Country', 'الدولة'], type: 'select', options: options('countries'), half: true, required: true }, { name: 'document_type_code', label: ['Type', 'النوع'], type: 'select', options: options('document_types'), half: true, required: true },
        { name: 'authority_code', label: ['Issued by', 'الجهة المصدرة'], type: 'select', options: authorities, half: true }, { name: 'effective_date', label: ['In force since', 'سارٍ منذ'], type: 'date', half: true },
        { name: 'topic_codes', label: ['Topics', 'الموضوعات'], type: 'custom', render: (v, set) => <Topics options={options('topics')} value={v || []} onChange={set} /> },
        { name: 'scope', label: ['Applies to', 'ينطبق على'], type: 'select', options: [['general', ['Every business', 'كل الأنشطة']], ['industry_specific', ['Some industries', 'أنشطة محددة']]], half: true },
        { name: 'industries', label: ['Which industries', 'أي أنشطة'], half: true, required: true, hint: ['With a comma between them.', 'بينها فاصلة.'], when: (v) => v.scope === 'industry_specific' },
    ];
    const ready = ({ authority_code, industries, topic_codes, ...rest }: Row) => ({ ...rest, ...(authority_code ? { authority_code } : {}), ...(topic_codes?.length ? { topic_codes } : {}), ...(industries ? { industries: String(industries).split(/[,،]/).map((s) => s.trim()).filter(Boolean) } : {}) });
    const upload = () => {
        let file: File | null = null;
        dialogs.form(tr('Upload a law', 'رفع قانون'), {
            fields: [{ name: 'file', label: ['File', 'الملف'], type: 'custom', required: true, hint: ['PDF, Word or text, up to 50 MB.', 'PDF أو Word أو ملف نصي، حتى 50 ميجابايت.'], render: (_v, set) => <FileDrop accept=".pdf,.doc,.docx,.txt" aria-label={tr('File', 'الملف')} onFiles={([f]) => { file = f ?? null; set(f?.name ?? ''); }} /> }, ...what],
            submit: tr('Upload', 'رفع'),
            save: ({ file: _name, ...rest }) => {
                const form = new FormData();
                if (file) form.append('file', file);
                for (const [k, v] of Object.entries(ready(rest))) if (v !== null && v !== undefined && v !== '') form.append(k, Array.isArray(v) ? JSON.stringify(v) : String(v));
                return axios.post('/api/admin/legal/sources', form);
            },
            onDone: reload,
        });
    };
    const fetchFrom = (url = '', title = '') => dialogs.form(tr('Add from a link', 'إضافة من رابط'), {
        fields: [{ name: 'url', label: ['Link', 'الرابط'], type: 'url', required: true, hint: ['A page or a file on an official website, starting with https.', 'صفحة أو ملف على موقع رسمي، يبدأ بـhttps.'] }, ...what], initial: { url, title },
        submit: tr('Add', 'إضافة'), save: (body) => act('fetch_source', ready(body)), onDone: reload,
    });
    const suggest = () => dialogs.open(tr('Where to find a law', 'أين تجد القانون'), <Suggest onPick={(r) => fetchFrom(r.url, r.title)} />, true);
    const importText = () => {
        dialogs.form(tr('Add articles that are ready', 'إضافة مواد جاهزة'), {
            fields: [...what, { name: 'chunks', label: ['Articles as JSON', 'المواد بصيغة JSON'], type: 'textarea', rows: 8, required: true, hint: ['A list, each with article_number and original_text.', 'قائمة، لكل مادة article_number وoriginal_text.'] }],
            save: async ({ chunks, ...rest }) => {
                let list: unknown = null;
                try { list = JSON.parse(chunks); } catch { /* the server says that there is nothing in it */ }
                return act('import_processed', { ...ready(rest), chunks: Array.isArray(list) ? list : [] });
            },
            onDone: reload,
        });
    };
    const go = (key: string, action: string, id: string) => void run(key, () => act(action, { source_id: id }), tr('Done.', 'تم.')).then(reload);
    const small = 'flex size-9 items-center justify-center rounded-lg text-carbon-500 transition-colors hover:bg-carbon-100 hover:text-carbon-900 disabled:opacity-50';
    return (
        <Panel
            title={tr('Laws', 'القوانين')} sub={tr('The adviser answers every workspace from these, by country. It says that it does not know when they hold nothing.', 'يجيب المستشار كل مساحات العمل من هذه النصوص حسب الدولة، ويقول إنه لا يعرف حين لا يجد فيها إجابة.')}
            bodyClassName=""
        >
            <div className="flex flex-wrap gap-2 border-b border-carbon-100 px-5 py-3"><Button size="sm" variant="secondary" onClick={suggest}><Search size={15} />{tr('Where to look', 'أين أبحث')}</Button><Button size="sm" variant="secondary" onClick={importText}><Plus size={15} />{tr('Ready articles', 'مواد جاهزة')}</Button><Button size="sm" variant="secondary" onClick={() => fetchFrom()}><Link2 size={15} />{tr('From a link', 'من رابط')}</Button><Button size="sm" onClick={upload}><FileUp size={15} />{tr('Upload a law', 'رفع قانون')}</Button></div>
            {data.sources.length ? (
                <ul className="divide-y divide-carbon-100">
                    {data.sources.map((s: Row) => (
                        <li key={s.source_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
                            <div className="min-w-0 flex-1 basis-60">
                                <p dir="auto" className="text-body-sm font-medium text-carbon-900">{s.title}</p>
                                <p className="text-xs text-carbon-500">{[find('countries', s.country), find('document_types', s.document_type), s.chunk_count ? tr(`${num(s.chunk_count)} articles`, `المواد: ${num(s.chunk_count)}`) : '', s.effective_date && day(s.effective_date), s.usage_count ? tr(`used ${num(s.usage_count)} times`, `مرات الاستخدام: ${num(s.usage_count)}`) : ''].filter(Boolean).join(' · ')}</p>
                                {s.processing_error && <p className="mt-0.5 text-xs text-error">{localize(s.processing_error, lang)}</p>}
                            </div>
                            <Badge tone={s.processing_status === 'failed' ? 'bad' : s.processing_status === 'ready' ? (s.active ? 'good' : 'neutral') : 'info'}>{s.processing_status === 'ready' && !s.active ? tr('Off', 'متوقف') : label(STEPS, s.processing_status)}</Badge>
                            <div className="flex items-center gap-0.5">
                                {s.processing_status === 'ready' && <Button size="sm" variant="secondary" loading={busy === `on:${s.source_id}`} onClick={() => void (s.active ? askFirst({ title: tr(`Switch off “${s.title}”?`, `إيقاف «${s.title}»؟`), text: tr('The adviser stops answering from it in every workspace until you switch it on.', 'لن يجيب المستشار منه في أي مساحة عمل حتى تشغله من جديد.'), action: tr('Switch off', 'إيقاف') }) : Promise.resolve(true)).then((yes) => (yes ? go(`on:${s.source_id}`, s.active ? 'deactivate_source' : 'activate_source', s.source_id) : undefined))}>{s.active ? tr('Switch off', 'إيقاف') : tr('Switch on', 'تشغيل')}</Button>}
                                <button type="button" className={small} disabled={BUSY.includes(s.processing_status) || busy === s.source_id} onClick={() => go(s.source_id, 'reprocess_source', s.source_id)} aria-label={`${tr('Read again', 'إعادة القراءة')}: ${s.title}`} title={tr('Read again', 'إعادة القراءة')}><RotateCw size={16} /></button>
                                <button type="button" className={small} onClick={() => dialogs.remove(() => act('delete_source', { source_id: s.source_id }), s.title, reload)} aria-label={`${tr('Delete', 'حذف')}: ${s.title}`} title={tr('Delete', 'حذف')}><Trash2 size={16} /></button>
                            </div>
                        </li>
                    ))}
                </ul>
            ) : <div className="p-5"><Empty icon={<FileUp size={20} />} text={tr('No laws yet. Until you add some, the adviser tells everybody that it has no information.', 'لا توجد قوانين بعد. وحتى تضيفها، سيقول المستشار للجميع إنه لا يملك معلومات كافية.')} /></div>}
        </Panel>
    );
}

function Suggest({ onPick }: { onPick: (r: Row) => void }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const [query, setQuery] = useState('');
    const [found, setFound] = useState<Row[] | null>(null);
    return (
        <div className="space-y-4">
            <form onSubmit={(e) => { e.preventDefault(); void run('look', () => act('search_online', { query })).then((r) => { if (r) setFound((r as Row).results); }); }} className="flex gap-2">
                <input dir="auto" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={tr('Which law?', 'أي قانون؟')} placeholder={tr('Which law?', 'أي قانون؟')} className={cn(inputClass, 'min-w-0 flex-1')} />
                <Button type="submit" loading={busy === 'look'} disabled={query.trim().length < 3}>{tr('Search', 'بحث')}</Button>
            </form>
            <p className="text-xs text-carbon-500">{tr('These are ideas of the AI, which did not open the internet. Check each address before you add it.', 'هذه اقتراحات من الذكاء الاصطناعي، وهو لم يفتح الإنترنت. تأكد من كل رابط قبل إضافته.')}</p>
            {found && (found.length ? (
                <ul className="divide-y divide-carbon-100">{found.map((r) => (
                    <li key={r.url} className="flex flex-wrap items-center gap-3 py-3"><div className="min-w-0 flex-1"><p dir="auto" className="text-body-sm font-medium">{r.title}</p><a href={r.url} target="_blank" rel="noreferrer noopener" dir="ltr" className="block truncate text-xs text-carbon-500 underline">{r.url}</a>{r.snippet && <p dir="auto" className="mt-1 text-xs text-carbon-600">{r.snippet}</p>}</div><Button size="sm" variant="secondary" onClick={() => onPick(r)}>{tr('Add', 'إضافة')}</Button></li>
                ))}</ul>
            ) : <p className="text-body-sm text-carbon-500">{tr('Nothing was found.', 'لم يُعثر على شيء.')}</p>)}
        </div>
    );
}

function Waiting({ data, reload }: { data: Row; reload: () => void }) {
    const { tr, num, say } = useWords();
    const { busy, run } = useRun();
    const { find } = useNames(data.taxonomy);
    const settle = (id: string, status: string) => void run(id, () => act('unanswered_update', { id, status }), tr('Done.', 'تم.')).then(reload);
    return (
        <Panel title={say(['Questions without an answer', 'أسئلة بلا إجابة'])} sub={tr('What workspaces asked and the laws do not cover, the most asked first. They are asked again by themselves when you add a law.', 'ما سألت عنه مساحات العمل ولا تغطيه القوانين، والأكثر تكرارًا أولًا. تُعاد تلقائيًا عند إضافة قانون.')} bodyClassName={data.questions.length ? '' : 'p-5'}>
            {data.questions.length ? (
                <ul className="divide-y divide-carbon-100">
                    {data.questions.map((q: Row) => (
                        <li key={q.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
                            <div className="min-w-0 flex-1 basis-60"><p dir="auto" className="text-body-sm text-carbon-900">{q.question}</p><p className="text-xs text-carbon-500">{[q.country ? find('countries', q.country) : tr('No country', 'بلا دولة'), q.industry, tr(`asked ${num(q.frequency)} times`, `مرات السؤال: ${num(q.frequency)}`), tr(`closest ${num(Math.round(q.top_similarity * 100))}%`, `أقرب تطابق ${num(Math.round(q.top_similarity * 100))}%`)].filter(Boolean).join(' · ')}</p></div>
                            <Button size="sm" variant="secondary" disabled={busy === q.id} onClick={() => settle(q.id, 'out_of_scope')}>{tr('Out of scope', 'خارج النطاق')}</Button>
                            <Button size="sm" variant="secondary" disabled={busy === q.id} onClick={() => settle(q.id, 'dismissed')}>{tr('Dismiss', 'تجاهل')}</Button>
                        </li>
                    ))}
                </ul>
            ) : <p className="text-body-sm text-carbon-500">{tr('No question is waiting.', 'لا يوجد سؤال منتظر.')}</p>}
        </Panel>
    );
}

function Lists({ data, reload }: { data: Row; reload: () => void }) {
    const { tr, label } = useWords();
    const dialogs = useDialogs();
    const { name } = useNames(data.taxonomy);
    const [kind, setKind] = useState('countries');
    const more: Field[] = kind === 'document_types' ? [{ name: 'weight', label: ['Weight, from 0 to 1', 'الوزن، من 0 إلى 1'], type: 'number', step: '0.05', hint: ['A law weighs more than a decision when both fit.', 'القانون أثقل من القرار حين ينطبق الاثنان.'] }]
        : kind === 'authorities' ? [{ name: 'country', label: ['Country', 'الدولة'], type: 'select', options: data.taxonomy.countries.map((c: Row): Option => [c.code, [c.name_en, c.name_ar]]) }] : [];
    const edit = (term?: Row) => dialogs.form(term ? name(term) : tr('Add', 'إضافة'), {
        fields: [...(term ? [] : [{ name: 'code', label: ['Code', 'الرمز'], required: true, hint: ['Letters, numbers and dashes. For a country its two letters: SA.', 'حروف إنجليزية وأرقام وشرطات. وللدولة حرفاها: SA.'] } as Field]), { name: 'name_en', label: ['English name', 'الاسم بالإنجليزية'], required: true, half: true }, { name: 'name_ar', label: ['Arabic name', 'الاسم بالعربية'], required: true, half: true }, ...more, { name: 'active', label: ['On', 'مفعل'], type: 'switch' }],
        initial: term ? { ...term, ...term.details } : { active: true, weight: 0.5 },
        save: ({ code, name_en, name_ar, active, ...details }) => act('taxonomy_upsert', { kind, data: { code: term?.code ?? code, name_en, name_ar, active: active ?? false, ...(Object.keys(details).length ? { details } : {}) } }), onDone: reload,
    });
    return (
        <Panel title={tr('Lists', 'القوائم')} action={<Button size="sm" variant="secondary" onClick={() => edit()}><Plus size={15} />{tr('Add to the list', 'إضافة للقائمة')}</Button>}>
            <div className="mb-3 flex flex-wrap gap-1.5">{LISTS.map(([k]) => <button key={k} type="button" aria-pressed={k === kind} onClick={() => setKind(k)} className={cn(choice, k === kind ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 text-carbon-700 hover:border-carbon-400')}>{label(LISTS, k)}</button>)}</div>
            <ul className="divide-y divide-carbon-100">
                {data.taxonomy[kind].map((t: Row) => (
                    <li key={t.code} className="flex items-center gap-3 py-2.5 text-body-sm">
                        <span className="min-w-0 flex-1">{name(t)} <bdi dir="ltr" className="text-xs text-carbon-500">{t.code}</bdi></span>
                        {!t.active && <Badge>{tr('Off', 'متوقف')}</Badge>}
                        <Button size="sm" variant="secondary" aria-label={`${tr('Edit', 'تعديل')}: ${name(t)}`} onClick={() => edit(t)}>{tr('Edit', 'تعديل')}</Button>
                        <button type="button" onClick={() => dialogs.remove(() => act('taxonomy_delete', { kind, code: t.code }), name(t), reload)} aria-label={`${tr('Delete', 'حذف')}: ${name(t)}`} className="flex size-9 items-center justify-center rounded-lg text-carbon-500 hover:bg-carbon-100"><Trash2 size={16} /></button>
                    </li>
                ))}
            </ul>
        </Panel>
    );
}

function Rules({ data, onDone }: { data: Row; onDone: () => void }) {
    const { tr } = useWords();
    const now = { ...data.defaults, ...data.settings };
    const text = (name: string, label: [string, string]): Field => ({ name, label, type: 'textarea', rows: 2, required: true });
    const refusal = Object.fromEntries(REFUSED.flatMap(([k]) => ['ar', 'en'].map((l) => [`${k}_${l}`, data.settings.refusal_templates?.[k]?.[l] ?? data.defaults.refusal_templates[k][l]])));
    return (
        <Form
            keepEmpty submit={tr('Save', 'حفظ')} initial={{ ...now, ...refusal }} onDone={onDone}
            fields={[
                { name: 'auto_activate_uploads', label: ['Switch a law on as soon as it is read', 'تشغيل القانون فور قراءته'], type: 'switch' },
                { name: 'min_similarity_threshold', label: ['How close an article must be to answer', 'أقل تطابق للإجابة'], type: 'number', step: '0.01', half: true, required: true, hint: ['From 0.2 to 1. Lower gives more answers that rest on less.', 'من 0.2 إلى 1. الرقم الأقل يعطي إجابات أكثر بسند أضعف.'] },
                { name: 'min_high_confidence_threshold', label: ['How close for a sure answer', 'أقل تطابق لإجابة مؤكدة'], type: 'number', step: '0.01', half: true, required: true },
                { name: 'top_k_chunks', label: ['Articles read for each question', 'عدد المواد لكل سؤال'], type: 'number', step: '1', half: true, required: true },
                { name: 'classifier_mode', label: ['Passing questions to a specialist', 'إحالة الأسئلة إلى مختص'], type: 'select', half: true, options: [['strict', ['Careful', 'حذر']], ['moderate', ['Balanced', 'متوازن']], ['lenient', ['Only when certain', 'عند التأكد فقط']]] },
                { name: 'notify_admin_on_unanswered', label: ['Tell me about each new question without an answer', 'أبلغني بكل سؤال جديد بلا إجابة'], type: 'switch' }, { name: 'weekly_digest_enabled', label: ['Tell me every Sunday how many are waiting', 'أبلغني كل أحد بعدد الأسئلة المنتظرة'], type: 'switch' },
                text('standard_disclaimer_ar', ['Notice under answers, Arabic', 'التنبيه أسفل الإجابات، بالعربية']), text('standard_disclaimer_en', ['Notice under answers, English', 'التنبيه أسفل الإجابات، بالإنجليزية']), text('review_disclaimer_ar', ['Notice under document checks, Arabic', 'التنبيه أسفل مراجعة المستندات، بالعربية']), text('review_disclaimer_en', ['Notice under document checks, English', 'التنبيه أسفل مراجعة المستندات، بالإنجليزية']),
                ...REFUSED.flatMap(([k, w]) => [text(`${k}_ar`, [`${w[0]}: answer in Arabic`, `${w[1]}: الرد بالعربية`]), text(`${k}_en`, [`${w[0]}: answer in English`, `${w[1]}: الرد بالإنجليزية`])]),
            ]}
            save={(body) => {
                const templates = Object.fromEntries(REFUSED.map(([k]) => [k, { ar: body[`${k}_ar`], en: body[`${k}_en`] }]));
                const plain = Object.fromEntries(Object.entries(body).filter(([k]) => Object.hasOwn(data.defaults, k)));
                return act('settings_update', { settings: { ...plain, refusal_templates: templates } });
            }}
        />
    );
}

/** Everything about the laws the legal adviser answers from. */
export default function LegalLibrary() {
    const { tr } = useWords();
    const dialogs = useDialogs();
    const { data, error, reload } = useApi<Row>('/api/admin/legal');
    const [rounds, setRounds] = useState(0);
    const reading = Boolean(data?.sources.some((s: Row) => BUSY.includes(s.processing_status)));
    useEffect(() => {
        // About ten minutes, slower and slower; after that a refresh of the page shows it.
        if (!reading || rounds >= 60) return;
        const timer = setTimeout(() => { setRounds((n) => n + 1); reload(); }, rounds < 40 ? 2500 : 25_000);
        return () => clearTimeout(timer);
    }, [reading, rounds, reload]);
    if (!data) return <Loading error={error} reload={reload} />;
    const again = () => { setRounds(0); reload(); };
    return (
        <div className="space-y-5">
            {!data.ai_ready && <p role="status" className="rounded-xl border border-carbon-200 bg-card px-4 py-3 text-body-sm text-carbon-600">{tr('The AI is not set up on this platform yet, so laws cannot be prepared for searching.', 'الذكاء الاصطناعي غير مُعد على المنصة بعد، لذلك لا يمكن تجهيز القوانين للبحث.')}</p>}
            <Library data={data} reload={again} />
            <Waiting data={data} reload={again} />
            <Lists data={data} reload={again} />
            <Button variant="secondary" onClick={() => dialogs.open(tr('Rules of the legal adviser', 'قواعد المستشار القانوني'), <Rules data={data} onDone={() => { dialogs.close(); again(); }} />, true)}><Settings2 size={16} />{tr('Rules of the legal adviser', 'قواعد المستشار القانوني')}</Button>
        </div>
    );
}
