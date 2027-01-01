'use client';

import { Check, DateInput, NumberInput, Select } from '@components/Controls';
import { Check as Tick, Copy, Plus, Sparkles, Trash2 } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { AGGREGATES, type FlowNode, type NodeResult } from '@shared/flows';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { Badge, inputClass, type Option, Picker, type Row, useApi, useWords } from '../kit';
import { useNames } from './board';
import ConditionEditor from './condition';
import { FIELD_NAMES } from './fields';
import { type Board, type Branch, branchesOf, circles, detailOf, type FlowTool, NODES, RESULT, RESULT_TONE, type StepEdge, type StepNode, type Token, TOOL_MODULES, TRIGGER_KINDS } from './flow';

export type Hook = { url: string | null; secret: string | null; signed: boolean; onSigned: (on: boolean) => void };
const small = cn(inputClass, 'h-9 px-2.5 text-[13px]');
const FREQUENCY: readonly Option[] = [['hourly', ['Every hour', 'كل ساعة']], ['daily', ['Every day', 'كل يوم']], ['weekly', ['Every week', 'كل أسبوع']], ['monthly', ['Every month', 'كل شهر']]];
const DAYS: readonly Option[] = [['0', ['Sunday', 'الأحد']], ['1', ['Monday', 'الاثنين']], ['2', ['Tuesday', 'الثلاثاء']], ['3', ['Wednesday', 'الأربعاء']], ['4', ['Thursday', 'الخميس']], ['5', ['Friday', 'الجمعة']], ['6', ['Saturday', 'السبت']]];
const MODES: Record<(typeof AGGREGATES)[number], readonly [string, string]> = { array: ['A list', 'قائمة'], join: ['One text', 'نص واحد'], csv: ['A table (CSV)', 'جدول (CSV)'], merge: ['All values in one', 'كل القيم معًا'], count: ['How many', 'العدد'], sum: ['The sum', 'المجموع'], group_by: ['Groups', 'مجموعات'] };
const MARK = /^\s*\{\{[^{}]*\}\}\s*$/;

function Labelled({ label, needed, hint, action, children }: { label: string; needed?: boolean; hint?: string; action?: ReactNode; children: (id: string) => ReactNode }) {
    const id = useId();
    return (
        <div className="space-y-1">
            <div className="flex items-center justify-between gap-2"><label htmlFor={id} dir="auto" className="text-xs font-medium text-carbon-700">{label}{needed && <span className="text-error" aria-hidden> *</span>}</label>{action}</div>
            {children(id)}
            {hint && <p className="text-xs text-carbon-500">{hint}</p>}
        </div>
    );
}

function CopyRow({ label, value }: { label: string; value: string }) {
    const { tr } = useWords();
    const [copied, setCopied] = useState(false);
    return (
        <Labelled label={label}>{(id) => (
            <div className="flex gap-1.5">
                <input id={id} readOnly dir="ltr" value={value} onFocus={(e) => e.target.select()} className={cn(small, 'font-mono text-xs')} />
                <Button type="button" size="sm" variant="secondary" className="h-9" aria-label={`${tr('Copy', 'نسخ')}: ${label}`} onClick={() => void navigator.clipboard.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? <Tick size={14} /> : <Copy size={14} />}</Button>
            </div>
        )}</Labelled>
    );
}

function StartFields({ node, board, hook, onConfig }: { node: FlowNode; board: Board; hook: Hook; onConfig: (part: Row) => void }) {
    const { tr, say } = useWords();
    const config: Row = node.config ?? {};
    const kind = config.trigger_type ?? 'manual';
    const frequency = config.frequency ?? 'daily';
    const saved = tr('Save the flow to get this.', 'احفظ المسار للحصول عليه.');
    return (
        <div className="space-y-3">
            <Labelled label={tr('Starts', 'يبدأ')}>{(id) => <Select id={id} value={kind} onChange={(e) => onConfig({ trigger_type: e.target.value })} className={small}>{TRIGGER_KINDS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>}</Labelled>
            {kind === 'scheduled' && (
                <>
                    <Labelled label={tr('How often', 'كل متى')}>{(id) => <Select id={id} value={frequency} onChange={(e) => onConfig({ frequency: e.target.value })} className={small}>{FREQUENCY.filter(([v]) => board.frequencies.includes(v)).map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>}</Labelled>
                    {frequency === 'weekly' && <Labelled label={tr('Day', 'اليوم')}>{(id) => <Select id={id} value={String(config.day_of_week ?? 1)} onChange={(e) => onConfig({ day_of_week: Number(e.target.value) })} className={small}>{DAYS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>}</Labelled>}
                    {frequency === 'monthly' && <Labelled label={tr('Day of the month', 'اليوم من الشهر')} hint={tr('In a shorter month, its last day.', 'في الشهر الأقصر يكون آخر يوم فيه.')}>{(id) => <NumberInput id={id} min={1} max={31} value={config.day_of_month ?? 1} onChange={(e) => onConfig({ day_of_month: e.target.value === '' ? '' : Number(e.target.value) })} className={small} />}</Labelled>}
                    {frequency !== 'hourly' && (
                        <>
                            <Labelled label={tr('Time', 'الساعة')}>{(id) => <DateInput id={id} type="time" value={config.time ?? '09:00'} onChange={(e) => onConfig({ time: e.target.value || '09:00' })} className={small} />}</Labelled>
                            <Labelled label={tr('Time zone', 'المنطقة الزمنية')}>{(id) => <Select id={id} dir="ltr" value={config.timezone ?? board.timezone} onChange={(e) => onConfig({ timezone: e.target.value })} className={small}>{[...new Set([board.timezone, 'UTC', ...(config.timezone ? [String(config.timezone)] : []), ...Intl.supportedValuesOf('timeZone')])].map((z) => <option key={z} value={z}>{z}</option>)}</Select>}</Labelled>
                        </>
                    )}
                </>
            )}
            {kind === 'event' && (
                <Labelled label={tr('What happens', 'ما الذي يحدث')} hint={tr('What it brings can be used in the next steps.', 'يمكن استخدام بياناته في الخطوات التالية.')}>
                    {(id) => <Select id={id} value={config.event ?? ''} onChange={(e) => onConfig({ event: e.target.value })} className={small}><option value="">{tr('Choose what happens', 'اختر الحدث')}</option>{board.events.map((e) => <option key={e.key} value={e.key}>{say(e.label)}</option>)}</Select>}
                </Labelled>
            )}
            {kind === 'webhook' && (
                <>
                    {hook.url ? <CopyRow label={tr('Address to call', 'العنوان المطلوب استدعاؤه')} value={hook.url} /> : <p className="text-xs text-carbon-500">{tr('Address to call', 'العنوان المطلوب استدعاؤه')}: {saved}</p>}
                    <p className="text-xs text-carbon-500">{tr('Send a POST with JSON. A field called name is {{trigger.name}} in the steps.', 'أرسل طلب POST بصيغة JSON. الحقل name يصبح {{trigger.name}} في الخطوات.')}</p>
                    <label className="flex items-center gap-2.5 text-xs font-medium text-carbon-800"><Check type="checkbox" checked={hook.signed} onChange={(e) => hook.onSigned(e.target.checked)} />{tr('Accept signed calls only', 'قبول الطلبات الموقّعة فقط')}</label>
                    {hook.signed && (hook.secret ? <CopyRow label={tr('Secret to sign with', 'المفتاح السري للتوقيع')} value={hook.secret} /> : <p className="text-xs text-carbon-500">{tr('Secret to sign with', 'المفتاح السري للتوقيع')}: {saved}</p>)}
                    {hook.signed && <p dir="ltr" className="text-start font-mono text-[11px] text-carbon-500">X-Signature-256: sha256=HMAC-SHA256(body, secret)</p>}
                </>
            )}
        </div>
    );
}

/** One answer of a step: typed, or taken from an earlier step. */
function Input({ field, tool, value, tokens, onChange }: { field: FlowTool['fields'][number]; tool: string; value: unknown; tokens: Token[]; onChange: (value: unknown) => void }) {
    const { tr, say } = useWords();
    const { data: channels } = useApi<Row[]>(tool === 'step.post' && field.name === 'integration_id' ? '/api/integrations?organic=1' : null);
    const text = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    const taken = MARK.test(text);
    const name = Object.hasOwn(FIELD_NAMES, field.name) ? say(FIELD_NAMES[field.name]) : field.name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
    const insert = tokens.length > 0 && (
        <Select aria-label={`${tr('Take from a step', 'أخذ من خطوة')}: ${name}`} value="" onChange={(e) => e.target.value && onChange(field.type === 'long' && text && !taken ? `${text}${e.target.value}` : e.target.value)} className="h-7 max-w-32 rounded-md border border-carbon-200 bg-card px-1.5 text-[11px] text-carbon-600">
            <option value="">{tr('From a step…', 'من خطوة…')}</option>
            {tokens.map((t) => <option key={t.token} value={t.token}>{t.label}</option>)}
        </Select>
    );
    return (
        <Labelled label={name} needed={field.needed} action={insert} hint={field.type === 'list' ? tr('Separate them with commas.', 'افصل بينها بفاصلة.') : field.type === 'secret' ? tr('Leave empty to use the connected app. Kept encrypted.', 'اتركه فارغًا لاستخدام التطبيق المربوط. يُحفظ مشفّرًا.') : field.type === 'object' ? tr('As JSON, for example {"Name": "{{trigger.name}}"}', 'بصيغة JSON، مثل {"Name": "{{trigger.name}}"}') : undefined}>
            {(id) => {
                if (taken) return <div className="flex gap-1"><input id={id} readOnly dir="ltr" value={tokens.find((t) => t.token === text.trim())?.label ?? text} title={text} className={cn(small, 'bg-carbon-50')} /><Button type="button" size="sm" variant="ghost" className="h-9 px-2" aria-label={`${tr('Clear', 'مسح')}: ${name}`} onClick={() => onChange('')}><Trash2 size={14} /></Button></div>;
                if (tool === 'step.task' && field.name === 'assignee_id') return <Picker id={id} from="member" value={text} onChange={(v) => onChange(v)} />;
                if (channels) return <Select id={id} value={text} onChange={(e) => onChange(e.target.value)} className={small}><option value="">{tr('Choose a channel', 'اختر قناة')}</option>{channels.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.identifier}</option>)}</Select>;
                if (field.options) return <Select id={id} value={text} onChange={(e) => onChange(e.target.value)} className={small}><option value="">{tr('Not set', 'غير محدد')}</option>{field.options.map((o) => <option key={o} value={o}>{o}</option>)}</Select>;
                if (field.type === 'flag') return <Select id={id} value={text} onChange={(e) => onChange(e.target.value === '' ? '' : e.target.value === 'true')} className={small}><option value="">{tr('Not set', 'غير محدد')}</option><option value="true">{tr('Yes', 'نعم')}</option><option value="false">{tr('No', 'لا')}</option></Select>;
                if (field.type === 'long' || field.type === 'object') return <textarea id={id} dir="auto" rows={3} value={text} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'px-2.5 py-2 text-[13px] leading-relaxed')} />;
                if (field.type === 'secret') return <input id={id} dir="ltr" type="password" autoComplete="new-password" value={text} onChange={(e) => onChange(e.target.value)} className={small} />;
                return <input id={id} dir="auto" inputMode={field.type === 'number' ? 'decimal' : undefined} value={text} onChange={(e) => onChange(e.target.value)} className={small} />;
            }}
        </Labelled>
    );
}

function ActionFields({ node, board, tokens, thinking, onNode, onAsk }: { node: FlowNode; board: Board; tokens: Token[]; thinking: boolean; onNode: (part: Partial<FlowNode>) => void; onAsk: (hint: string) => Promise<boolean> }) {
    const { tr, say, lang } = useWords();
    const tool = board.tools.find((t) => t.id === node.tool);
    const [module, setModule] = useState(tool?.module ?? '');
    const [hint, setHint] = useState('');
    const [all, setAll] = useState(false);
    const modules = TOOL_MODULES.filter(([m]) => board.tools.some((t) => t.module === m));
    const inputs = node.inputs ?? {};
    // A post alone can be given more than twenty things; what is needed and what is filled comes first.
    const main = (tool?.fields ?? []).filter((f, i) => f.needed || i < 6 || (inputs[f.name] ?? '') !== '');
    const fields = all ? (tool?.fields ?? []) : main;
    const ask = async () => { if (hint.trim() && (await onAsk(hint.trim()))) setHint(''); };
    return (
        <div className="space-y-3">
            <Labelled label={tr('Section', 'القسم')}>{(id) => <Select id={id} value={module} onChange={(e) => setModule(e.target.value)} className={small}><option value="">{tr('Choose a section', 'اختر قسمًا')}</option>{modules.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>}</Labelled>
            <Labelled label={tr('Action', 'الإجراء')}>{(id) => (
                <Select id={id} value={node.tool ?? ''} disabled={!module} onChange={(e) => onNode({ tool: e.target.value || undefined, inputs: {} })} className={small}>
                    <option value="">{tr('Choose an action', 'اختر إجراءً')}</option>
                    {board.tools.filter((t) => t.module === module || t.id === node.tool).map((t) => <option key={t.id} value={t.id}>{t.label[lang === 'ar' ? 1 : 0]}</option>)}
                </Select>
            )}</Labelled>
            {node.tool && !tool && <p className="text-xs text-error">{tr('This action is not available now. Its section may be switched off.', 'هذا الإجراء غير متاح الآن. ربما أُوقف قسمه.')}</p>}
            {tool && tool.risk !== 'safe' && <p className="rounded-lg bg-warning-bg px-2.5 py-2 text-xs text-warning">{tr('This one sends, spends or cannot be undone. Try the flow in test mode first.', 'هذا الإجراء يرسل أو ينفق أو لا يمكن التراجع عنه. جرّب المسار في وضع التجربة أولًا.')}</p>}
            {tool && tool.fields.length > 0 && (
                <div className="flex gap-1.5">
                    <input dir="auto" maxLength={4000} aria-label={tr('Describe this step', 'صف هذه الخطوة')} placeholder={tr('Describe this step', 'صف هذه الخطوة')} value={hint} onChange={(e) => setHint(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void ask(); } }} className={small} />
                    <Button type="button" size="sm" variant="secondary" className="h-9 shrink-0" loading={thinking} disabled={!hint.trim()} onClick={() => void ask()}><Sparkles size={13} />{tr('Fill in', 'املأها')}</Button>
                </div>
            )}
            {tool && !tool.fields.length && <p className="text-xs text-carbon-500">{tr('Nothing to fill in here.', 'لا يوجد ما يُملأ هنا.')}</p>}
            {tool && fields.map((f) => <Input key={`${tool.id}.${f.name}`} field={f} tool={tool.id} value={inputs[f.name]} tokens={tokens} onChange={(v) => onNode({ inputs: { ...inputs, [f.name]: v } })} />)}
            {tool && (all || main.length < tool.fields.length) && <Button type="button" size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>{all ? tr('Show less', 'عرض أقل') : tr(`${tool.fields.length - main.length} more fields`, `حقول أخرى (${tool.fields.length - main.length})`)}</Button>}
            {tool && tool.gives.length > 0 && <p className="text-xs text-carbon-500">{tr('The next steps can use:', 'يمكن للخطوات التالية استخدام:')} <span dir="ltr" className="font-mono">{tool.gives.join(', ')}</span></p>}
        </div>
    );
}

function BranchFields({ node, onNode, onBranches }: { node: FlowNode; onNode: (part: Partial<FlowNode>) => void; onBranches: (branches: Branch[]) => void }) {
    const { tr } = useWords();
    const branches = branchesOf(node);
    const add = () => {
        let n = branches.length + 1;
        while (branches.some((b) => b.id === `b${n}`)) n++;
        onBranches([...branches, { id: `b${n}`, label: String(n) }]);
    };
    return (
        <div className="space-y-2">
            {branches.map((b, i) => (
                <div key={b.id} className="flex gap-1">
                    <input dir="auto" maxLength={60} aria-label={`${tr('Branch', 'الفرع')} ${i + 1}`} value={b.label} onChange={(e) => onNode({ config: { ...node.config, branches: branches.map((x) => (x.id === b.id ? { ...x, label: e.target.value } : x)) } })} className={small} />
                    <Button type="button" size="sm" variant="ghost" className="h-9 px-2" disabled={branches.length < 2} aria-label={`${tr('Remove branch', 'حذف الفرع')} ${i + 1}`} onClick={() => onBranches(branches.filter((x) => x.id !== b.id))}><Trash2 size={14} /></Button>
                </div>
            ))}
            <Button type="button" size="sm" variant="secondary" disabled={branches.length >= 10} onClick={add}><Plus size={13} />{tr('Add a branch', 'إضافة فرع')}</Button>
        </div>
    );
}

/** Kept as a list while it is typed, so that a name being changed does not jump or swallow another one. */
function ValueFields({ node, tokens, onNode }: { node: FlowNode; tokens: Token[]; onNode: (part: Partial<FlowNode>) => void }) {
    const { tr } = useWords();
    const [rows, setRows] = useState(() => Object.entries(node.inputs ?? {}).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)] as [string, string]));
    const put = (next: [string, string][]) => {
        setRows(next);
        onNode({ inputs: Object.fromEntries(next.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v])) });
    };
    return (
        <div className="space-y-3">
            {rows.map(([k, v], i) => (
                <div key={i} className="space-y-1.5 rounded-lg border border-carbon-200 p-2">
                    <div className="flex gap-1">
                        <input dir="ltr" maxLength={60} aria-label={`${tr('Name of value', 'اسم القيمة')} ${i + 1}`} placeholder="full_name" value={k} onChange={(e) => put(rows.map((r, n) => (n === i ? [e.target.value.replace(/\W/g, '_'), v] : r)))} className={cn(small, 'font-mono')} />
                        <Button type="button" size="sm" variant="ghost" className="h-9 px-2" aria-label={`${tr('Remove value', 'حذف القيمة')} ${i + 1}`} onClick={() => put(rows.filter((_, n) => n !== i))}><Trash2 size={14} /></Button>
                    </div>
                    <input dir="ltr" list="flow-value-tokens" aria-label={`${tr('Value', 'القيمة')} ${i + 1}`} placeholder="{{ upper(trigger.name) }}" value={v} onChange={(e) => put(rows.map((r, n) => (n === i ? [k, e.target.value] : r)))} className={cn(small, 'font-mono')} />
                </div>
            ))}
            <datalist id="flow-value-tokens">{tokens.map((t) => <option key={t.token} value={t.token}>{t.label}</option>)}</datalist>
            <Button type="button" size="sm" variant="secondary" onClick={() => put([...rows, [`value_${rows.length + 1}`, '']])}><Plus size={13} />{tr('Add a value', 'إضافة قيمة')}</Button>
            <details className="text-xs text-carbon-500"><summary className="cursor-pointer font-medium">{tr('What can be written', 'ما الذي يمكن كتابته')}</summary><p dir="ltr" className="mt-1.5 text-start font-mono leading-relaxed">concat(a, b) · upper(a) · lower(a) · trim(a) · replace(a, x, y) · split(a, &apos;,&apos;) · add(a, b) · sub · mul · div · round(a, 2) · if(a, yes, no) · default(a, b) · formatDate(a, &apos;d/m/Y&apos;) · addDays(a, 3) · first(list) · join(list, &apos;, &apos;) · count(list)</p></details>
        </div>
    );
}

function LoopFields({ node, tokens, onConfig }: { node: FlowNode; tokens: Token[]; onConfig: (part: Row) => void }) {
    const { tr } = useWords();
    const config: Row = node.config ?? {};
    return (
        <div className="space-y-3">
            <Labelled label={tr('The list', 'القائمة')} needed>{(id) => <><input id={id} dir="ltr" list={`${id}-tokens`} placeholder="{{nodes.n1.records}}" value={String(config.source ?? '')} onChange={(e) => onConfig({ source: e.target.value })} className={cn(small, 'font-mono')} /><datalist id={`${id}-tokens`}>{tokens.map((t) => <option key={t.token} value={t.token}>{t.label}</option>)}</datalist></>}</Labelled>
            <Labelled label={tr('At most (items)', 'الحد الأقصى (عنصر)')}>{(id) => <NumberInput id={id} min={1} max={1000} value={config.max ?? 1000} onChange={(e) => onConfig({ max: e.target.value === '' ? '' : Number(e.target.value) })} className={small} />}</Labelled>
        </div>
    );
}

function GatherFields({ node, onConfig }: { node: FlowNode; onConfig: (part: Row) => void }) {
    const { tr, say } = useWords();
    const config: Row = node.config ?? {};
    const mode = config.mode ?? 'array';
    const box = (name: string, label: string, hint?: string, usual = '') => <Labelled label={label} hint={hint}>{(id) => <input id={id} dir="ltr" value={String(config[name] ?? usual)} onChange={(e) => onConfig({ [name]: e.target.value })} className={cn(small, 'font-mono')} />}</Labelled>;
    return (
        <div className="space-y-3">
            <Labelled label={tr('Make of them', 'اجعلها')}>{(id) => <Select id={id} value={mode} onChange={(e) => onConfig({ mode: e.target.value })} className={small}>{AGGREGATES.map((m) => <option key={m} value={m}>{say(MODES[m])}</option>)}</Select>}</Labelled>
            {!['merge', 'group_by'].includes(mode) && box('field', tr('Field of each result', 'الحقل من كل نتيجة'), tr('Empty takes all of it.', 'اتركه فارغًا لأخذها كاملة.'))}
            {mode === 'join' && box('separator', tr('Between them', 'الفاصل بينها'), undefined, ', ')}
            {mode === 'group_by' && box('key', tr('Field to group by', 'الحقل الذي تُجمع حسبه'))}
        </div>
    );
}

/** The lines into a step, so that a flow can be put together without drawing. */
function Lines({ step, nodes, edges, tokens, onEdge, onConnect, onDisconnect }: { step: StepNode; nodes: StepNode[]; edges: StepEdge[]; tokens: Token[]; onEdge: (id: string, part: Partial<StepEdge>) => void; onConnect: (source: string, branch?: string) => void; onDisconnect: (id: string) => void }) {
    const { tr } = useWords();
    const { title } = useNames();
    const into = edges.filter((e) => e.target === step.id);
    const name = (key: string) => { const n = nodes.find((x) => x.id === key); return n ? `${title(n.data.node)}${n.data.node.type === 'trigger' ? '' : ` (${key})`}` : key; };
    const ways = nodes.filter((n) => !circles(n.id, step.id, edges)).flatMap((n) => (n.data.node.type === 'router' ? branchesOf(n.data.node).map((b) => ({ source: n.id, branch: b.id as string | undefined, label: `${name(n.id)} · ${b.label}` })) : [{ source: n.id, branch: undefined, label: name(n.id) }]))
        .filter((w) => !into.some((e) => e.source === w.source && (e.sourceHandle ?? undefined) === w.branch));
    return (
        <fieldset className="space-y-2 border-t border-carbon-100 pt-3">
            <legend className="float-start mb-1 text-xs font-semibold text-carbon-800">{tr('Comes after', 'يأتي بعد')}</legend>
            <div className="clear-both space-y-2">
                {!into.length && <p className="text-xs text-error">{tr('Nothing leads here yet, so it starts at once and gets no data.', 'لا شيء يؤدي إلى هنا بعد، فتبدأ فورًا ودون بيانات.')}</p>}
                {into.map((e) => {
                    const from = nodes.find((n) => n.id === e.source)?.data.node;
                    const branch = from?.type === 'router' ? branchesOf(from).find((b) => b.id === e.sourceHandle)?.label : undefined;
                    const text = `${name(e.source)}${branch ? ` · ${branch}` : ''}`;
                    return (
                        <div key={e.id} className="rounded-lg border border-carbon-200 p-2">
                            <div className="flex items-center justify-between gap-2"><span dir="auto" className="min-w-0 truncate text-xs text-carbon-800">{text}</span><Button type="button" size="sm" variant="ghost" className="px-2" aria-label={`${tr('Remove line from', 'حذف الخط من')} ${text}`} onClick={() => onDisconnect(e.id)}><Trash2 size={14} /></Button></div>
                            <details open={Boolean(e.data?.condition)}><summary className="cursor-pointer text-xs font-medium text-carbon-600">{tr('Condition', 'الشرط')}</summary><div className="mt-2"><ConditionEditor value={e.data?.condition} tokens={tokens} onChange={(condition) => onEdge(e.id, { data: { ...e.data, condition: condition ?? undefined } })} /></div></details>
                        </div>
                    );
                })}
                {ways.length > 0 && (
                    <Select aria-label={tr('Add a line from', 'إضافة خط من')} value="" onChange={(e) => { const w = ways[Number(e.target.value)]; if (e.target.value !== '' && w) onConnect(w.source, w.branch); }} className={small}>
                        <option value="">{tr('+ After another step', '+ بعد خطوة أخرى')}</option>
                        {ways.map((w, i) => <option key={`${w.source}.${w.branch ?? ''}`} value={i}>{w.label}</option>)}
                    </Select>
                )}
            </div>
        </fieldset>
    );
}

const shownValue = (v: unknown): string => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
function Data({ title, data }: { title: string; data: unknown }) {
    const rows = data && typeof data === 'object' ? Object.entries(data) : [];
    if (!rows.length) return null;
    return (
        <div>
            <p className="mb-1 text-xs font-medium text-carbon-500">{title}</p>
            <dl className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-carbon-200 bg-card p-2 text-xs">{rows.map(([k, v]) => <div key={k} className="flex gap-3"><dt dir="ltr" className="shrink-0 font-mono text-carbon-500">{k}</dt><dd dir="auto" className="min-w-0 flex-1 whitespace-pre-wrap text-end text-carbon-800 [overflow-wrap:anywhere]">{shownValue(v)}</dd></div>)}</dl>
        </div>
    );
}

/** What this step did the last time: what went in, and what came out. */
export function LastResult({ result }: { result: NodeResult }) {
    const { tr, label, lang } = useWords();
    const text = detailOf(result.detail ?? result.summary, result.tool, lang);
    return (
        <section aria-label={tr('Last run of this step', 'آخر تشغيل لهذه الخطوة')} className="space-y-2 rounded-xl bg-carbon-50 p-3">
            <div className="flex items-center justify-between gap-2"><h3 className="text-xs font-semibold text-carbon-800">{tr('Last run', 'آخر تشغيل')}</h3><Badge tone={RESULT_TONE[result.status]}>{label(RESULT, result.status)}</Badge></div>
            {text && <p dir="auto" className="text-xs text-carbon-700 [overflow-wrap:anywhere]">{text}</p>}
            {result.iterations !== undefined && <p className="text-xs text-carbon-500">{tr(`Done ${result.iterations} times; this is the last one.`, `نُفّذت ${result.iterations} مرة، وهذه آخرها.`)}</p>}
            <Data title={tr('What went in', 'ما دخل إليها')} data={result.input} />
            <Data title={tr('What came out', 'ما خرج منها')} data={result.output} />
        </section>
    );
}

export type InspectorProps = {
    step: StepNode; nodes: StepNode[]; edges: StepEdge[]; board: Board; tokens: Token[]; hook: Hook; result?: NodeResult; thinking: boolean;
    onNode: (part: Partial<FlowNode>) => void; onBranches: (branches: Branch[]) => void; onEdge: (id: string, part: Partial<StepEdge>) => void; onConnect: (source: string, branch?: string) => void; onDisconnect: (id: string) => void; onAsk: (hint: string) => Promise<boolean>; onDelete: () => void;
};

/** Everything about the chosen step. Give it the key of the step, so that nothing typed for one is left for another. */
export default function Inspector({ step, nodes, edges, board, tokens, hook, result, thinking, onNode, onBranches, onEdge, onConnect, onDisconnect, onAsk, onDelete }: InspectorProps) {
    const { tr, say } = useWords();
    const { kind, title } = useNames();
    const { node } = step.data;
    const config = (part: Row) => onNode({ config: { ...node.config, ...part } });
    return (
        <div className="space-y-4">
            <div>
                <h2 dir="auto" className="text-sm font-bold text-carbon-900">{title(node)}</h2>
                <p className="mt-0.5 text-xs text-carbon-500">{node.type === 'action' ? `${kind(node)} · ${step.id}` : say(NODES[node.type].about)}</p>
            </div>
            {result && <LastResult result={result} />}
            {node.type === 'trigger' && <StartFields node={node} board={board} hook={hook} onConfig={config} />}
            {node.type === 'action' && <ActionFields node={node} board={board} tokens={tokens} thinking={thinking} onNode={onNode} onAsk={onAsk} />}
            {node.type === 'router' && <BranchFields node={node} onNode={onNode} onBranches={onBranches} />}
            {node.type === 'filter' && <ConditionEditor value={(node.config?.condition ?? null) as Parameters<typeof ConditionEditor>[0]['value']} tokens={tokens} onChange={(condition) => config({ condition })} />}
            {node.type === 'transform' && <ValueFields node={node} tokens={tokens} onNode={onNode} />}
            {node.type === 'iterator' && <LoopFields node={node} tokens={tokens} onConfig={config} />}
            {node.type === 'aggregator' && <GatherFields node={node} onConfig={config} />}
            {node.type !== 'trigger' && <Lines step={step} nodes={nodes} edges={edges} tokens={tokens} onEdge={onEdge} onConnect={onConnect} onDisconnect={onDisconnect} />}
            {node.type !== 'trigger' && <Button type="button" size="sm" variant="ghost" className="text-error" onClick={onDelete}><Trash2 size={14} />{tr('Delete this step', 'حذف هذه الخطوة')}</Button>}
        </div>
    );
}
