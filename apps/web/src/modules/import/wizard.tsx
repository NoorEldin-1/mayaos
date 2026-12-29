'use client';

/** A file of products, services or people: choose it, say what its columns are, see what it would do, and only then let it in. */
import { Check, Download, FileText, Upload } from 'lucide-react';
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { useModalStore } from '@stores/useModalStore';
import { matchColumns, type Vocabulary } from '@shared/column-match';
import { type FileKind, REQUIRED, ROWS_MAX } from '@shared/file-columns';
import { levelSeparator, plain, readSheet, type Separator, type Sheet } from '@shared/sheet';
import { readCsv } from '../csv';
import { Badge, Row, saveCsv, Tone, useWords, Words } from '../kit';
import { messageOf } from '../messages';
import { refusal } from '../products/store';
import { type FileField, MapColumns } from './map';
import { Plan, PlanRow, rowHelp, rowSays } from './words';

const BYTES_MAX = 8 * 1024 * 1024;
const SHOWN = 200;
/** The column our file of refused rows ends with. It is never offered when that file comes back. */
const PROBLEM = 'import_error';
type Step = 'file' | 'map' | 'check' | 'done';
const STEPS: readonly (readonly [Step, Words])[] = [['file', ['Upload', 'رفع الملف']], ['map', ['Columns', 'الأعمدة']], ['check', ['Check', 'المراجعة']], ['done', ['Import', 'الاستيراد']]];
const DOES: Record<PlanRow['action'], readonly [Words, Tone]> = { create: [['New', 'جديد'], 'good'], update: [['Update', 'تحديث'], 'info'], skip: [['Left alone', 'بدون تغيير'], 'neutral'], error: [['Skipped', 'لن يُستورد'], 'bad'] };

interface Props {
    entity: FileKind;
    fields: FileField[];
    known: Vocabulary;
    roots?: string[];
    /** Runs an action of the import: "import", "import.mappings" or "import.forgetMapping". */
    ask: (what: 'import' | 'import.mappings' | 'import.forgetMapping', input: object) => Promise<Row>;
    template: () => unknown[][];
    /** A field the file has and the workspace does not. */
    create?: (header: string, back: () => void, done: (key: string) => void) => ReactNode;
    /** Whether missing categories and choices may be made, which changes every filter. */
    shape?: boolean;
    /** What else is asked before the check, and sent with it. */
    more?: ReactNode;
    input?: object;
    /** Who is updated instead of added. */
    updates: Words;
    after?: (result: Plan) => ReactNode;
    onDone: () => void;
}

export function ImportWizard({ entity, fields, known, roots = [], ask, template, create, shape = false, more, input = {}, updates, after, onDone }: Props) {
    const { tr, say, lang, num } = useWords();
    const { close, leave, touch, clean } = useModalStore();
    const [step, setStep] = useState<Step>('file');
    const [file, setFile] = useState<{ name: string; sheet: Sheet } | null>(null);
    const [memory, setMemory] = useState<Row[]>([]);
    const [chosen, setChosen] = useState<Record<string, string>>({});
    const [levels, setLevels] = useState<Separator>(undefined);
    const [list, setList] = useState<Separator>(null);
    const [making, setMaking] = useState<string | null>(null);
    const [createMissing, setCreateMissing] = useState(true);
    const [plan, setPlan] = useState<Plan | null>(null);
    const [key, setKey] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [over, setOver] = useState(false);
    const picker = useRef<HTMLInputElement>(null);
    const top = useRef<HTMLDivElement>(null);

    // What was confirmed before is a help. Without it the names and the values still speak.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { ask('import.mappings', {}).then((r) => setMemory(r.items ?? []), () => undefined); }, []);
    // Each step starts at its top, and says so to a screen reader.
    useEffect(() => { if (step !== 'file') top.current?.focus(); }, [step, making]);

    const { headers, rows, lines } = file?.sheet ?? { headers: [], rows: [], lines: [] };
    const suggestions = useMemo(() => matchColumns({
        headers, rows, fields: fields.map((f) => f.key), known, types: Object.fromEntries(fields.flatMap((f) => (f.type ? [[f.key, f.type]] : []))), labels: Object.fromEntries(fields.map((f) => [f.key, [f.label, ...(f.names ?? [])]])),
        memory: Object.fromEntries(memory.map((m) => [m.key, m.field ?? ''])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [file, fields, known, memory]);
    // What a person chose stays, whatever is guessed again.
    const fieldOf = (h: string): string => { const field = chosen[h] ?? suggestions[h]?.field ?? ''; return fields.some((f) => f.key === field) ? field : ''; };
    const used = headers.map(fieldOf).filter(Boolean);
    const missing = REQUIRED[entity].filter((f) => !used.includes(f));
    // Somebody nobody can reach is not a lead.
    const unreachable = entity === 'lead' && !used.includes('email') && !used.includes('phone');
    const twice = [...new Set(used.filter((f, i) => used.indexOf(f) !== i))];
    const nameOf = (field: string) => fields.find((f) => f.key === field)?.label ?? field;
    const filed = headers.find((h) => fieldOf(h) === 'categoryPath');
    const level = levels === undefined ? (filed ? levelSeparator(rows.map((r) => r[filed])) : null) : levels;

    const take = async (picked: File | undefined) => {
        if (!picked || busy) return;
        setError('');
        if (/\.(xlsx?|xlsm|ods|numbers)$/i.test(picked.name)) return setError(tr('Save this sheet as CSV first, then upload that file.', 'احفظ هذا الجدول بصيغة CSV أولًا، ثم ارفع الملف الجديد.'));
        if (picked.size > BYTES_MAX) return setError(tr('This file is larger than 8 MB. Split it into smaller files.', 'حجم الملف أكبر من 8 ميجابايت. قسّمه إلى ملفات أصغر.'));
        setBusy(true);
        try {
            const sheet = readSheet(await readCsv(picked));
            const own = { ...sheet, headers: sheet.headers.filter((h) => h !== PROBLEM) };
            if (!own.headers.length || !own.rows.length) return setError(tr('There are no rows in this file.', 'لا توجد صفوف في هذا الملف.'));
            if (own.rows.length > ROWS_MAX) return setError(tr(`This file has ${num(own.rows.length)} rows. Up to ${num(ROWS_MAX)} at a time.`, `في هذا الملف ${num(own.rows.length)} صف. الحد الأقصى ${num(ROWS_MAX)} في المرة الواحدة.`));
            setFile({ name: picked.name, sheet: own });
            setChosen({});
            setLevels(undefined);
            setList(null);
            setPlan(null);
            touch();
            setStep('map');
        } catch {
            setError(tr('This file could not be read. Export it as CSV and try again.', 'تعذرت قراءة الملف. صدّره بصيغة CSV وحاول مرة أخرى.'));
        } finally {
            setBusy(false);
            if (picker.current) picker.current.value = '';
        }
    };

    const question = (words: boolean) => ({
        rows: rows.map((r) => Object.fromEntries(headers.flatMap((h) => (fieldOf(h) ? [[fieldOf(h), r[h]]] : [])))), ...(entity === 'lead' ? {} : { createMissing: words, categorySeparator: level, listSeparator: list }), ...input,
    });
    const check = async (words = createMissing) => {
        setBusy(true);
        setError('');
        setCreateMissing(words);
        try {
            setPlan((await ask('import', { ...question(words), dryRun: true })) as Plan);
            // One key for what is on the screen now, so that pressing twice brings it in once.
            setKey(crypto.randomUUID());
            setStep('check');
        } catch (e) {
            const no = refusal(e);
            // Every row was refused. The answer still says why, for each of them.
            if (no.reason_code === 'import_no_valid_rows' && no.plan?.length) { setPlan({ ...(no as Plan), created: 0, updated: 0 }); setStep('check'); } else setError(messageOf(e, lang));
        } finally {
            setBusy(false);
        }
    };
    const commit = async () => {
        setBusy(true);
        setError('');
        try {
            const columns = headers.map((h) => ({ header: h, key: plain(h), field: fieldOf(h), guessed: suggestions[h]?.field ?? '', source: suggestions[h]?.source ?? 'none' }));
            setPlan((await ask('import', { ...question(createMissing), columns, idempotencyKey: key })) as Plan);
            clean();
            setStep('done');
            onDone();
        } catch (e) {
            setError(messageOf(e, lang));
        } finally {
            setBusy(false);
        }
    };
    const forget = async (h: string) => {
        setError('');
        try { await ask('import.forgetMapping', { key: plain(h) }); setMemory((s) => s.filter((m) => m.key !== plain(h))); } catch (e) { setError(messageOf(e, lang)); }
    };
    const refused = plan?.plan.filter((r) => r.action === 'error') ?? [];
    /** The same columns with one more, so the file can be put right and brought back as it is. */
    const saveRefused = () => saveCsv(`${entity}-${tr('rows-to-fix', 'صفوف-للتصحيح')}`, [[...headers, PROBLEM], ...refused.map((r) => [...headers.map((h) => rows[r.row - 1]?.[h]), [say(rowSays(r)), r.value && `(${r.value})`].filter(Boolean).join(' ')])]);

    const at = STEPS.findIndex(([s]) => s === step);
    const coins: [string, string[]][] = plan && step === 'check' ? [
        [tr('Categories', 'تصنيفات'), plan.newCategories ?? []], [tr('Tags', 'وسوم'), plan.newTags ?? []], ...(plan.newOptions ?? []).map((o): [string, string[]] => [tr(`Choices of ${nameOf(o.fieldKey)}`, `اختيارات ${nameOf(o.fieldKey)}`), o.values]),
        [tr('Add-ons', 'إضافات'), (plan.newAdditions ?? []).map((a) => `${a.name} (${num(a.price, 2)})`)],
    ].filter((c): c is [string, string[]] => c[1].length > 0) : [];
    // Those to put right come first. The rest say nothing the numbers above did not.
    const shown = plan ? [...plan.plan].sort((a, b) => Number(b.action === 'error') - Number(a.action === 'error')).slice(0, SHOWN) : [];
    const good = plan ? plan.created + plan.updated : 0;

    return (
        <div ref={top} tabIndex={-1} className="space-y-5 outline-none">
            <ol className="flex items-center gap-2">
                {STEPS.map(([s, words], i) => (
                    <li key={s} aria-current={i === at ? 'step' : undefined} className="flex min-w-0 flex-1 items-center gap-2">
                        <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold', i < at || step === 'done' ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : i === at ? 'border-carbon-900 text-carbon-900' : 'border-carbon-300 text-carbon-500')}>{i < at || step === 'done' ? <Check size={12} aria-hidden /> : i + 1}</span>
                        <span className={cn('truncate text-xs', i === at ? 'font-medium text-carbon-900' : 'hidden text-carbon-500 sm:inline')}>{say(words)}</span>
                        {i < STEPS.length - 1 && <span aria-hidden className="h-px min-w-2 flex-1 bg-carbon-200" />}
                    </li>
                ))}
            </ol>
            {error && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-body-sm text-red-800 dark:text-red-300">{error}</p>}

            {step === 'file' && (
                <>
                    <input ref={picker} type="file" accept=".csv,.txt,text/csv" aria-label={tr('CSV file', 'ملف CSV')} className="sr-only" tabIndex={-1} onChange={(e) => void take(e.target.files?.[0])} />
                    <button
                        type="button" disabled={busy} onClick={() => picker.current?.click()} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files?.[0]); }}
                        className={cn('flex w-full flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center transition-colors hover:bg-carbon-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30', over ? 'border-carbon-900 bg-carbon-50' : 'border-carbon-300')}
                    >
                        <Upload size={22} className="text-carbon-500" aria-hidden />
                        <span className="text-body-sm font-semibold text-carbon-900">{tr('Drop a CSV here, or choose one', 'أفلت ملف CSV هنا أو اختره')}</span>
                        <span className="text-xs text-carbon-500">{tr(`Up to ${num(ROWS_MAX)} rows. Nothing is saved until you confirm.`, `حتى ${num(ROWS_MAX)} صف. لا يُحفظ شيء حتى تؤكد.`)}</span>
                    </button>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button variant="ghost" onClick={() => saveCsv(`${entity}-template`, template())}><Download size={16} />{tr('Download a template', 'تنزيل نموذج')}</Button>
                        <Button variant="ghost" onClick={leave}>{tr('Cancel', 'إلغاء')}</Button>
                    </div>
                </>
            )}

            {step === 'map' && file && making !== null && create?.(making, () => setMaking(null), (field) => { setChosen((s) => ({ ...s, [making]: field })); setMaking(null); })}
            {step === 'map' && file && making === null && (
                <>
                    <p className="flex flex-wrap items-center gap-2 text-body-sm"><FileText size={16} className="shrink-0 text-carbon-500" aria-hidden /><b dir="auto" className="min-w-0 font-medium text-carbon-900 [overflow-wrap:anywhere]">{file.name}</b><span className="text-carbon-500">{tr(`${num(rows.length)} rows`, `${num(rows.length)} صف`)}</span></p>
                    <details className="rounded-lg bg-carbon-50 px-3 py-2 text-body-sm text-carbon-700">
                        <summary className="cursor-pointer font-medium text-carbon-900">{tr('Show me how this works', 'كيف يعمل هذا؟')}</summary>
                        <ul className="mt-2 list-disc space-y-1.5 ps-5">
                            <li>{tr('Each box is one column of your file, with a value from it.', 'كل خانة هي عمود من ملفك ومعه قيمة منه.')}</li>
                            <li>{tr('Pick the field it belongs to. A column that is left out is not imported.', 'اختر الحقل المناسب لكل عمود. العمود الذي تتجاهله لا يُستورد.')}</li>
                            <li>{tr('The label beside each name says where the guess came from: its name, its values, or what you confirmed before.', 'الكلمة بجانب كل اسم توضح مصدر التخمين: الاسم أو القيم أو ما أكدته من قبل.')}</li>
                            {create && <li>{tr('Something you do not have a field for? Choose “Create a new field” at the end of the list.', 'ليس لديك حقل مناسب؟ اختر «إنشاء حقل جديد» في آخر القائمة.')}</li>}
                            {entity !== 'lead' && <li>{tr('Where a cell holds several values, say what separates them and see at once what the first one becomes.', 'إذا كان في الخانة أكثر من قيمة، فحدد ما يفصل بينها وسترى فورًا شكل أول قيمة.')}</li>}
                            <li>{tr('The next step shows what would be added, updated or skipped. Nothing is saved before you confirm there.', 'تعرض الخطوة التالية ما سيُضاف أو يُحدّث أو لن يُستورد. لا يُحفظ شيء قبل تأكيدك هناك.')}</li>
                        </ul>
                    </details>
                    <MapColumns
                        headers={headers} rows={rows} fields={fields} required={REQUIRED[entity]} suggestions={suggestions} chosen={chosen} fieldOf={fieldOf} choose={(h, field) => setChosen((s) => ({ ...s, [h]: field }))}
                        remembered={Object.fromEntries(memory.map((m) => [m.key, m.lastConfirmedAt]))} forget={(h) => void forget(h)} create={create && setMaking} levels={level} setLevels={setLevels} list={list} setList={setList} roots={roots}
                    />
                    {more}
                    {(missing.length > 0 || unreachable) && <p className="text-body-sm font-medium text-carbon-900">{tr('Still needed', 'ما زال مطلوبًا')}: {[...missing.map(nameOf), ...(unreachable ? [tr('Email or Phone', 'البريد أو الهاتف')] : [])].join(tr(', ', '، '))}</p>}
                    {twice.length > 0 && <p role="alert" className="text-body-sm font-medium text-error">{tr('Several columns have the same field', 'أكثر من عمود له نفس الحقل')}: {twice.map(nameOf).join(tr(', ', '، '))}</p>}
                    <div className="flex flex-wrap justify-between gap-2">
                        <Button variant="ghost" disabled={busy} onClick={() => setStep('file')}>{tr('Another file', 'ملف آخر')}</Button>
                        <Button loading={busy} disabled={missing.length > 0 || unreachable || twice.length > 0} onClick={() => void check()}>{tr('Check the file', 'مراجعة الملف')}</Button>
                    </div>
                </>
            )}

            {step === 'check' && plan && (
                <>
                    <dl className="grid grid-cols-3 gap-2">
                        {[[tr('New', 'جديد'), plan.created], [tr('Will update', 'سيُحدّث'), plan.updated], [tr('Skipped', 'لن يُستورد'), plan.errors + (plan.skipped ?? 0)]].map(([label, n]) => <div key={label} className="flex flex-col-reverse rounded-xl border border-carbon-200 px-3 py-2.5"><dt className="text-xs text-carbon-500">{label}</dt><dd className="font-display text-xl font-bold tabular-nums text-carbon-900">{num(Number(n))}</dd></div>)}
                    </dl>
                    {plan.updated > 0 && <p className="text-body-sm text-carbon-600">{say(updates)}</p>}
                    {coins.length > 0 && (
                        <section aria-label={tr('These will be created too', 'سيُنشأ أيضًا')} className="space-y-1.5 rounded-xl bg-carbon-50 px-4 py-3 text-body-sm text-carbon-700">
                            <h3 className="font-semibold text-carbon-900">{tr('These will be created too', 'سيُنشأ أيضًا')}</h3>
                            {coins.map(([label, names]) => <p key={label} className="max-h-24 overflow-y-auto [overflow-wrap:anywhere]"><b className="font-medium">{label}:</b> <span dir="auto">{names.join(' · ')}</span></p>)}
                            <button type="button" disabled={busy} onClick={() => void check(false)} className="rounded text-start font-medium text-carbon-900 underline underline-offset-2">{tr('Do not create these, show me the rows instead', 'لا تُنشئ هذه، واعرض الصفوف بدلًا منها')}</button>
                        </section>
                    )}
                    {!createMissing && refused.length > 0 && <button type="button" disabled={busy} onClick={() => void check(true)} className="rounded text-start text-body-sm font-medium text-carbon-900 underline underline-offset-2">{shape ? tr('Create what is missing for me: categories, tags, choices and add-ons', 'أنشئ الناقص: التصنيفات والوسوم والاختيارات والإضافات') : tr('Create what is missing for me: tags and add-ons', 'أنشئ الناقص: الوسوم والإضافات')}</button>}
                    {good === 0 && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-body-sm text-red-800 dark:text-red-300">{refused.length ? tr('No row of this file can be imported. Put right what is listed below and try again.', 'لا يمكن استيراد أي صف من هذا الملف. صحّح ما في القائمة وحاول مرة أخرى.') : tr('Everybody in this file is already here.', 'كل من في هذا الملف موجودون بالفعل.')}</p>}
                    {refused.length > 0 && <Button size="sm" variant="secondary" onClick={saveRefused}><Download size={14} />{tr(`Download the ${num(refused.length)} rows to fix`, `تنزيل الصفوف المطلوب تصحيحها (${num(refused.length)})`)}</Button>}
                    <ul aria-label={tr('Rows of the file', 'صفوف الملف')} className="divide-y divide-carbon-100 rounded-xl border border-carbon-200">
                        {shown.map((r) => {
                            const help = r.action === 'error' ? rowHelp(r) : null;
                            return (
                                <li key={r.row} className="flex items-start gap-3 px-3 py-2.5 text-body-sm sm:px-4">
                                    <span className="w-9 shrink-0 pt-0.5 text-xs tabular-nums text-carbon-500" title={tr('Line in the file', 'السطر في الملف')}>{lines[r.row - 1] ?? r.row}</span>
                                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                                        <span dir="auto" className="text-carbon-900">{r.name || '—'}</span>{r.sku && <span dir="ltr" className="ms-2 text-xs text-carbon-500">{r.sku}</span>}
                                        {(r.action === 'error' || r.action === 'skip') && <p className={cn('text-xs', r.action === 'error' ? 'text-error' : 'text-carbon-500')}>{say(rowSays(r))}{r.value && <> <bdi>“{r.value}”</bdi></>}</p>}
                                        {help && <p className="text-xs text-carbon-500">{say(help)}</p>}
                                        {r.deleted && <p className="text-xs text-carbon-500">{tr('It was deleted before. Its data is updated, and it stays deleted.', 'حُذف من قبل. ستُحدّث بياناته ويبقى محذوفًا.')}</p>}
                                    </div>
                                    <Badge tone={DOES[r.action][1]}>{say(DOES[r.action][0])}</Badge>
                                </li>
                            );
                        })}
                        {plan.plan.length > shown.length && <li className="px-4 py-2.5 text-center text-xs text-carbon-500">{tr(`and ${num(plan.plan.length - shown.length)} more rows`, `و${num(plan.plan.length - shown.length)} صف آخر`)}</li>}
                    </ul>
                    <div className="flex flex-wrap justify-between gap-2">
                        <Button variant="ghost" disabled={busy} onClick={() => setStep('map')}>{tr('Back', 'رجوع')}</Button>
                        <Button loading={busy} disabled={!good} onClick={() => void commit()}>{tr(`Import ${num(good)} rows`, `استيراد ${num(good)} صف`)}</Button>
                    </div>
                </>
            )}

            {step === 'done' && plan && (
                <>
                    <div role="status" className="py-4 text-center">
                        <span className="mx-auto flex size-11 items-center justify-center rounded-full bg-success-bg"><Check size={22} aria-hidden /></span>
                        <p className="mt-3 text-body font-semibold text-carbon-900">{tr('The import is finished', 'انتهى الاستيراد')}</p>
                        <p className="mt-1 text-body-sm text-carbon-600">{tr(`${num(plan.created)} added, ${num(plan.updated)} updated, ${num(plan.errors + (plan.skipped ?? 0))} skipped.`, `أُضيف ${num(plan.created)}، وحُدّث ${num(plan.updated)}، ولم يُستورد ${num(plan.errors + (plan.skipped ?? 0))}.`)}</p>
                    </div>
                    {after?.(plan)}
                    <div className="flex flex-wrap justify-end gap-2">
                        {refused.length > 0 && <Button variant="secondary" onClick={saveRefused}><Download size={16} />{tr(`Download the ${num(refused.length)} rows to fix`, `تنزيل الصفوف المطلوب تصحيحها (${num(refused.length)})`)}</Button>}
                        <Button onClick={close}>{tr('Close', 'إغلاق')}</Button>
                    </div>
                </>
            )}
        </div>
    );
}
