'use client';

import { Select } from '@components/Controls';
import { Plus, Trash2 } from 'lucide-react';
import type { FlowCondition, Operator } from '@shared/flows';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { inputClass, type Option, useWords } from '../kit';
import type { Token } from './flow';

type Rule = Extract<FlowCondition, { operator: Operator }>;
type Group = Extract<FlowCondition, { op: string }>;

const OPERATORS: readonly Option[] = [
    ['eq', ['is', 'يساوي']], ['neq', ['is not', 'لا يساوي']], ['contains', ['contains', 'يحتوي على']], ['not_contains', ['does not contain', 'لا يحتوي على']], ['gt', ['is more than', 'أكبر من']], ['gte', ['is at least', 'لا يقل عن']], ['lt', ['is less than', 'أقل من']], ['lte', ['is at most', 'لا يزيد عن']],
    ['starts_with', ['starts with', 'يبدأ بـ']], ['ends_with', ['ends with', 'ينتهي بـ']], ['in', ['is one of (a, b, c)', 'واحد من (أ، ب، ج)']], ['regex', ['fits the pattern', 'يطابق النمط']], ['exists', ['is known', 'موجود']], ['is_empty', ['is empty', 'فارغ']], ['is_not_empty', ['is not empty', 'غير فارغ']],
];
const GROUPS: readonly Option[] = [['and', ['All of these are true', 'كل ما يلي صحيح']], ['or', ['Any of these is true', 'أي مما يلي صحيح']], ['not', ['These are not all true', 'ما يلي ليس كله صحيحًا']]];
const NO_VALUE = ['exists', 'is_empty', 'is_not_empty'];
/** The five checks of the simple rules, said as a field against a value. */
const OLD: Record<string, [string, Operator]> = { keyword: ['content', 'contains'], amount_gte: ['amount', 'gte'], amount_lte: ['amount', 'lte'], days_overdue_gte: ['days_overdue', 'gte'] };

const asRule = (c: FlowCondition): Rule | Group | null => ('type' in c ? (Object.hasOwn(OLD, c.type) ? { field: OLD[c.type][0], operator: OLD[c.type][1], value: c.value } : null) : c);
const asGroup = (c: FlowCondition | null | undefined): Group => {
    const one = c ? asRule(c) : null;
    return !one ? { op: 'and', rules: [] } : 'op' in one ? one : { op: 'and', rules: [one] };
};
/** One check needs no group around it, and no checks are no condition. */
const least = (g: Group): FlowCondition | null => (!g.rules.length ? null : g.op === 'and' && g.rules.length === 1 ? g.rules[0] : g);

/** Checks on what came before, joined by "all", "any" or "not". */
export default function ConditionEditor({ value, tokens, onChange }: { value: FlowCondition | null | undefined; tokens: Token[]; onChange: (value: FlowCondition | null) => void }) {
    const { tr } = useWords();
    const group = asGroup(value);
    return (
        <div className="space-y-2">
            {!group.rules.length && <p className="text-xs text-carbon-500">{tr('No condition: it always goes on.', 'لا يوجد شرط: يكمل دائمًا.')}</p>}
            <Checks group={group} tokens={tokens} depth={0} onChange={(g) => onChange(least(g))} />
        </div>
    );
}

function Checks({ group, tokens, depth, onChange }: { group: Group; tokens: Token[]; depth: number; onChange: (group: Group) => void }) {
    const { tr, say } = useWords();
    const small = cn(inputClass, 'h-9 px-2 text-xs');
    const put = (i: number, rule: FlowCondition) => onChange({ ...group, rules: group.rules.map((r, n) => (n === i ? rule : r)) });
    const list = `flow-tokens-${depth}`;
    return (
        <div className="space-y-2">
            {(group.rules.length > 1 || group.op !== 'and') && <Select aria-label={tr('How the checks are joined', 'طريقة جمع الشروط')} value={group.op} onChange={(e) => onChange({ ...group, op: e.target.value as Group['op'] })} className={small}>{GROUPS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>}
            {tokens.length > 0 && <datalist id={list}>{tokens.map((t) => <option key={t.token} value={t.token}>{t.label}</option>)}</datalist>}
            {group.rules.map((given, i) => {
                const rule = asRule(given);
                const away = <Button type="button" size="sm" variant="ghost" className="shrink-0 px-2" aria-label={`${tr('Remove check', 'حذف الشرط')} ${i + 1}`} onClick={() => onChange({ ...group, rules: group.rules.filter((_, n) => n !== i) })}><Trash2 size={14} /></Button>;
                if (!rule) return <div key={i} className="flex items-center justify-between gap-2 text-xs text-carbon-600">{tr('Always true', 'صحيح دائمًا')}{away}</div>;
                if ('op' in rule) return <div key={i} className="flex items-start gap-1 rounded-lg border border-carbon-200 p-2"><div className="min-w-0 flex-1"><Checks group={rule} tokens={tokens} depth={depth + 1} onChange={(g) => put(i, g)} /></div>{away}</div>;
                return (
                    <div key={i} className="flex items-start gap-1">
                        <div className="grid min-w-0 flex-1 grid-cols-1 gap-1.5">
                            <input dir="auto" list={tokens.length ? list : undefined} aria-label={tr('What to look at', 'ما يُفحص')} placeholder={tokens[0]?.token ?? 'amount'} value={rule.field} onChange={(e) => put(i, { ...rule, field: e.target.value })} className={cn(small, 'font-mono')} />
                            <div className="flex gap-1.5">
                                <Select aria-label={tr('Comparison', 'المقارنة')} value={rule.operator} onChange={(e) => put(i, { ...rule, operator: e.target.value as Operator })} className={small}>{OPERATORS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>
                                {!NO_VALUE.includes(rule.operator) && <input dir="auto" aria-label={tr('Value', 'القيمة')} placeholder={tr('Value', 'القيمة')} value={String(rule.value ?? '')} onChange={(e) => put(i, { ...rule, value: e.target.value })} className={small} />}
                            </div>
                        </div>
                        {away}
                    </div>
                );
            })}
            <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={() => onChange({ ...group, rules: [...group.rules, { field: tokens[0]?.token ?? '', operator: 'eq', value: '' }] })}><Plus size={13} />{tr('Add a check', 'إضافة شرط')}</Button>
                {depth < 2 && group.rules.length > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ ...group, rules: [...group.rules, { op: 'or', rules: [{ field: '', operator: 'eq', value: '' }] }] })}><Plus size={13} />{tr('Add a group', 'إضافة مجموعة')}</Button>}
            </div>
        </div>
    );
}
