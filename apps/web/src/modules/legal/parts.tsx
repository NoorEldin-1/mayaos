'use client';

import { Scale } from 'lucide-react';
import { Badge, Option, post, Row, Tone, useWords } from '../kit';

export const legal = (action: string, input: object = {}): Promise<Row> => post('/api/app/legal/run', { action, input }) as Promise<Row>;

const SURE: readonly Option[] = [['high', ['Well covered by the sources', 'المصادر تغطيه جيدًا']], ['medium', ['Partly covered by the sources', 'المصادر تغطيه جزئيًا']], ['low', ['Weakly covered by the sources', 'تغطية المصادر ضعيفة']], ['none', ['Not in the library', 'غير موجود في المكتبة']]];
const SURE_TONE: Record<string, Tone> = { high: 'good', medium: 'info', low: 'warn', none: 'neutral' };

export function Sure({ value }: { value: string }) {
    const { label } = useWords();
    return <Badge tone={SURE_TONE[value] ?? 'neutral'}>{label(SURE, value)}</Badge>;
}

/** The articles an answer rests on. Each opens to show its words. */
export function Citations({ items }: { items: Row[] }) {
    const { tr } = useWords();
    if (!items.length) return null;
    return (
        <div>
            <h3 className="mb-1.5 text-xs font-semibold text-carbon-600">{tr('Sources', 'المصادر')}</h3>
            <ul className="space-y-1.5">
                {items.map((c) => (
                    <li key={c.chunk_id}>
                        <details className="rounded-lg border border-carbon-200 bg-card px-3 py-2">
                            <summary dir="auto" className="cursor-pointer text-xs font-medium text-carbon-800">{[c.source_title, c.article_number, c.authority].filter(Boolean).join(' · ')}</summary>
                            <p dir="auto" className="mt-2 whitespace-pre-wrap text-xs leading-6 text-carbon-600">{c.quoted_text}</p>
                        </details>
                    </li>
                ))}
            </ul>
        </div>
    );
}

export function Notice({ text }: { text: string }) {
    return <p dir="auto" className="flex items-start gap-2 text-pretty text-xs leading-5 text-carbon-500"><Scale size={14} className="mt-0.5 shrink-0" aria-hidden /><span className="min-w-0">{text}</span></p>;
}

const VERDICT: readonly Option[] = [['compliant', ['No conflict found', 'لا تعارض ظاهر']], ['needs_review', ['Needs a closer look', 'يحتاج مراجعة']], ['high_risk', ['High risk', 'مخاطر مرتفعة']]];
const VERDICT_TONE: Record<string, Tone> = { compliant: 'good', needs_review: 'warn', high_risk: 'bad' };
const PROBLEMS: readonly Option[] = [['conflict_with_law', ['Conflicts with the law', 'يخالف القانون']], ['missing_required', ['Required clause is missing', 'بند مطلوب غير موجود']], ['ambiguous', ['Unclear wording', 'صياغة غير واضحة']], ['risky_term', ['Risky term', 'شرط فيه مخاطرة']]];
const LEVELS: readonly Option[] = [['high', ['High', 'مرتفع']], ['medium', ['Medium', 'متوسط']], ['low', ['Low', 'منخفض']]];
const LEVEL_TONE: Record<string, Tone> = { high: 'bad', medium: 'warn', low: 'neutral' };

/** What checking a document against the library found. */
export function Verdict({ result }: { result: Row }) {
    const { tr, label, num } = useWords();
    return (
        <div className="space-y-6 text-body-sm">
            <div>
                <div className="flex flex-wrap items-center gap-2"><Badge tone={VERDICT_TONE[result.overall_assessment]}>{label(VERDICT, result.overall_assessment)}</Badge><Sure value={result.confidence} /></div>
                {result.document_summary && <p dir="auto" className="mt-3 leading-7 text-carbon-700">{result.document_summary}</p>}
                {result.partly_read && <p className="mt-2 text-xs text-carbon-500">{tr('Only the first part of this long document was read.', 'قُرئ الجزء الأول فقط من هذا المستند الطويل.')}</p>}
            </div>
            {result.concerns_flagged.length > 0 && (
                <div>
                    <h3 className="font-semibold text-carbon-900">{tr(`Points to look at (${num(result.concerns_flagged.length)})`, `نقاط تستحق الانتباه (${num(result.concerns_flagged.length)})`)}</h3>
                    <ul className="mt-2 divide-y divide-carbon-100">
                        {result.concerns_flagged.map((c: Row, i: number) => (
                            <li key={i} className="py-3">
                                <div className="flex flex-wrap items-center gap-2"><Badge tone={LEVEL_TONE[c.severity]}>{label(LEVELS, c.severity)}</Badge><span className="text-xs text-carbon-500">{label(PROBLEMS, c.concern_type)}</span></div>
                                <div dir="auto" className="mt-1.5">
                                    {c.clause_reference && <b>{c.clause_reference}</b>}
                                    <p className="text-carbon-700">{c.description}</p>
                                    {c.suggested_action && <p className="mt-1 text-carbon-600">{c.suggested_action}</p>}
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {result.suggested_edits.length > 0 && (
                <div>
                    <h3 className="font-semibold text-carbon-900">{tr('Suggested wording', 'صياغة مقترحة')}</h3>
                    <ul className="mt-2 divide-y divide-carbon-100">
                        {result.suggested_edits.map((e: Row, i: number) => (
                            <li key={i} dir="auto" className="space-y-1.5 py-3">
                                {e.clause && <b>{e.clause}</b>}
                                {e.current_text && <p className="text-carbon-500 line-through decoration-carbon-300">{e.current_text}</p>}
                                <p className="text-carbon-800">{e.suggested_text}</p>
                                {e.reasoning && <p className="text-xs text-carbon-500">{e.reasoning}</p>}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            <Citations items={result.citations} />
            <Notice text={result.disclaimer} />
        </div>
    );
}

/** Which laws the answers come from, and what the plan still allows. */
export function Coverage({ about, kind }: { about: Row; kind: 'ask' | 'check' }) {
    const { tr, lang, num } = useWords();
    const { country, use } = about;
    const name = lang === 'ar' ? country.name_ar : country.name_en;
    const known = about.countries.map((c: Row) => (lang === 'ar' ? c.name_ar : c.name_en)).join(tr(', ', '، '));
    const { limits } = use;
    const left = (max: number | null, used: number) => (max === null ? null : num(Math.max(0, max - used)));
    const rest = kind === 'ask' ? left(limits.messages_per_day, use.messages_today) : left(limits.reviews_per_month, use.reviews_this_month);
    return (
        <div className="space-y-1 text-pretty text-body-sm text-carbon-600">
            <p>
                {!country.written ? tr('Set the country of your business in Operations Hub, Business details. Answers come from the laws of that country.', 'حدد دولة نشاطك من مركز العمليات، بيانات النشاط. تأتي الإجابات من قوانين تلك الدولة.')
                    : !country.code ? tr(`There are no laws in the library for the country you wrote (${country.written}). It covers: ${known}.`, `لا توجد في المكتبة قوانين للدولة المكتوبة (${country.written}). المتاح: ${known}.`)
                    : country.articles ? tr(`Answers come from the laws of ${name} in our library, and nothing else.`, `تأتي الإجابات من قوانين ${name} الموجودة في مكتبتنا فقط.`)
                    : tr(`The laws of ${name} were not added to the library yet, so most questions will wait.`, `لم تُضف قوانين ${name} إلى المكتبة بعد، لذلك ستنتظر معظم الأسئلة.`)}
            </p>
            {rest !== null && <p className="text-xs text-carbon-500">{kind === 'ask' ? tr(`Questions left today: ${rest}`, `الأسئلة المتبقية اليوم: ${rest}`) : tr(`Checks left this month: ${rest}`, `المراجعات المتبقية هذا الشهر: ${rest}`)}</p>}
        </div>
    );
}
