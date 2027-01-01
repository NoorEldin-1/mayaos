'use client';

/** Which column of the file is which field. Every guess is shown with its reason, and a person has the last word. */
import { Select } from '@components/Controls';
import { ArrowRight, CircleCheck, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Suggestion } from '@shared/column-match';
import { levelsOf, listOf, plain, type Separator, WHOLE } from '@shared/sheet';
import { Badge, inputClass, useWords, Words } from '../kit';
import { Source, SOURCES, whyMatched } from './words';

export interface FileField { key: string; label: string; group: string; /** The type, for a field of the workspace itself. */ type?: string; /** Its other names. */ names?: string[]; /** Several values fit in one cell. */ list?: boolean; hint?: string }
export const GROUPS: readonly (readonly [string, Words])[] = [
    ['required', ['Required', 'مطلوب']], ['basics', ['Basics', 'الأساسيات']], ['contact', ['How to reach them', 'وسائل التواصل']], ['stock', ['Stock and place', 'المخزون والمكان']], ['digital', ['Digital products', 'المنتجات الرقمية']], ['details', ['Details of the service', 'تفاصيل الخدمة']],
    ['filing', ['Categories, tags and add-ons', 'التصنيفات والوسوم والإضافات']], ['variations', ['Variations', 'الأشكال']], ['deal', ['Deal', 'الصفقة']], ['custom', ['Your own fields', 'حقولك الخاصة']],
];
const LEVELS: readonly (readonly [string, Words])[] = [['', ['a slash or an arrow: / › >', 'شرطة مائلة أو سهم: / › >']], [' - ', ['a dash between spaces: -', 'شرطة بين مسافتين: -']], [' | ', ['a bar: |', 'خط رأسي: |']], [WHOLE, ['no levels, it is one name', 'بدون مستويات، اسم واحد']]];
const LISTS: readonly (readonly [string, Words])[] = [['', ['a comma, a semicolon or a bar', 'فاصلة أو فاصلة منقوطة أو خط رأسي']], ['-', ['a dash: -', 'شرطة: -']], ['_', ['an underscore: _', 'شرطة سفلية: _']], ['/', ['a slash: /', 'شرطة مائلة: /']], [WHOLE, ['no list, it is one value', 'ليست قائمة، قيمة واحدة']]];
const NEW = '__create__';

export const needsCheck = (s: Suggestion | null | undefined): boolean => Boolean(s?.field && (!s.sure || s.check));

function Split({ label, value, options, onChange, result }: { label: string; value: Separator; options: readonly (readonly [string, Words])[]; onChange: (v: Separator) => void; result: string }) {
    const { say } = useWords();
    return (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-carbon-600">
            <label className="flex min-w-0 flex-wrap items-center gap-2">
                <span>{label}</span>
                <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} className={cn(inputClass, 'h-8 w-auto max-w-full px-2 text-xs')}>{options.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>
            </label>
            {result && <span className="min-w-0 [overflow-wrap:anywhere]"><span aria-hidden>= </span><b dir="auto" className="font-medium text-carbon-800">{result}</b></span>}
        </div>
    );
}

interface Props {
    headers: string[];
    rows: Record<string, string>[];
    fields: FileField[];
    required: readonly string[];
    suggestions: Record<string, Suggestion | null>;
    /** What a person chose themselves. */
    chosen: Record<string, string>;
    fieldOf: (header: string) => string;
    choose: (header: string, field: string) => void;
    /** When each remembered column was confirmed. */
    remembered: Record<string, string | null>;
    forget: (header: string) => void;
    create?: (header: string) => void;
    levels: Separator;
    setLevels: (v: Separator) => void;
    list: Separator;
    setList: (v: Separator) => void;
    /** Names of categories at the top: one that has a slash in it is still one name. */
    roots: string[];
}

export function MapColumns({ headers, rows, fields, required, suggestions, chosen, fieldOf, choose, remembered, forget, create, levels, setLevels, list, setList, roots }: Props) {
    const { tr, say, day, num } = useWords();
    const open = headers.filter((h) => !fieldOf(h)).length;
    const doubts = headers.filter((h) => !(h in chosen) && needsCheck(suggestions[h])).length;
    const groups = GROUPS.map(([id, label]) => ({ id, label, fields: fields.filter((f) => f.group === id) })).filter((g) => g.fields.length);
    const sample = (h: string): string => rows.find((r) => r[h])?.[h] ?? '';
    const pathOf = (text: string): string => (!levels && roots.includes(text.trim().toLowerCase()) ? text : levelsOf(text, levels).join(' › '));
    return (
        <div className="space-y-3">
            <p role="status" className={cn('flex items-start gap-2 rounded-lg px-3 py-2 text-body-sm text-carbon-800', open || doubts ? 'bg-warning-bg' : 'bg-success-bg')}>
                {open || doubts ? <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden /> : <CircleCheck size={16} className="mt-0.5 shrink-0" aria-hidden />}
                <span>
                    {tr(`Matched ${num(headers.length - open)} of ${num(headers.length)} columns.`, `تمت مطابقة ${num(headers.length - open)} من ${num(headers.length)} عمود.`)}{' '}
                    {doubts > 0 && tr(`${num(doubts)} to check. `, `${num(doubts)} للمراجعة. `)}
                    {open > 0 ? tr(`${num(open)} not matched, and left out unless you pick a field.`, `${num(open)} بدون مطابقة، ولن تُستورد إلا إذا اخترت لها حقلًا.`) : tr('See that each one is right, then continue.', 'تأكد من صحة كل عمود ثم تابع.')}
                </span>
            </p>
            <ul className="divide-y divide-carbon-100 rounded-xl border border-carbon-200">
                {headers.map((h) => {
                    const key = fieldOf(h);
                    const s = suggestions[h];
                    const source: Source = h in chosen ? (key ? 'you' : 'none') : !s ? 'none' : s.source;
                    const check = !(h in chosen) && needsCheck(s);
                    const why = h in chosen || !s ? null : whyMatched(s, remembered[plain(h)] ? day(remembered[plain(h)]) : null);
                    const field = fields.find((f) => f.key === key);
                    const example = sample(h);
                    return (
                        <li key={h} data-column={h} className="px-3 py-3 sm:px-4">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                                <div className="min-w-0 flex-1 basis-56">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span dir="auto" className="min-w-0 text-body-sm font-medium text-carbon-900 [overflow-wrap:anywhere]">{h}</span>
                                        <Badge tone={check ? 'warn' : SOURCES[source][1]}>{check && source !== 'loose' ? tr('Check this', 'راجع هذا') : say(SOURCES[source][0])}</Badge>
                                    </div>
                                    {example && <p className="mt-0.5 truncate text-xs text-carbon-500" title={example}>{tr('Such as', 'مثل')} <span dir="auto">{example}</span></p>}
                                    {why && <p className="mt-0.5 text-xs text-carbon-600">{say(why)}{s?.source === 'memory' && <> <button type="button" onClick={() => forget(h)} aria-label={`${tr('Forget', 'نسيان')} ${h}`} className="rounded font-medium underline underline-offset-2 hover:text-carbon-900">{tr('Forget', 'نسيان')}</button></>}</p>}
                                </div>
                                <ArrowRight size={14} className="hidden shrink-0 text-carbon-400 rtl:-scale-x-100 sm:block" aria-hidden />
                                <Select
                                    value={key} aria-label={`${tr('Field for', 'حقل العمود')} ${h}`} className={cn(inputClass, 'h-10 basis-full sm:w-56 sm:basis-auto')}
                                    onChange={(e) => (e.target.value === NEW ? create?.(h) : choose(h, e.target.value))}
                                >
                                    <option value="">{tr('Leave this column out', 'تجاهل هذا العمود')}</option>
                                    {groups.map((g) => <optgroup key={g.id} label={say(g.label)}>{g.fields.map((f) => <option key={f.key} value={f.key}>{f.label}{required.includes(f.key) ? ` (${tr('required', 'مطلوب')})` : ''}</option>)}</optgroup>)}
                                    {create && <option value={NEW}>{tr('+ Create a new field…', '+ إنشاء حقل جديد…')}</option>}
                                </Select>
                            </div>
                            {field?.hint && <p dir="auto" className="mt-1.5 text-xs text-carbon-500">{field.hint}</p>}
                            {key === 'categoryPath' && <Split label={tr('Levels are separated by', 'يفصل بين المستويات')} value={levels} options={LEVELS} onChange={setLevels} result={example && pathOf(example)} />}
                            {field?.list && <Split label={tr('Values are separated by', 'يفصل بين القيم')} value={list} options={LISTS} onChange={setList} result={listOf(example, list).join(' · ')} />}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
