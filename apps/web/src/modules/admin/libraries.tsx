'use client';

import { Select } from '@components/Controls';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import Tabs from '@components/UI/Tabs';
import { cn } from '@/lib/utils';
import { Back, Badge, Empty, Field, inputClass, Loading, Option, patch, post, Row, useApi, useDialogs, useWords, Words } from '../kit';
import { SearchBox } from './tenants';

const BY: readonly Option[] = [['onboarding', ['The first setup', 'الإعداد الأول']], ['admin', ['A platform admin asked', 'طلبها مدير المنصة']], ['admin_edit', ['Edited by a platform admin', 'عدلها مدير المنصة']], ['admin_restore', ['An older version came back', 'استعادة إصدار أقدم']], ['settings', ['Edited in the workspace', 'عُدلت داخل المساحة']], ['regenerate', ['Written again', 'أُعيدت كتابتها']], ['weekly_evolution', ['The weekly lessons', 'دروس الأسبوع']]];
const RUN: Record<string, readonly ['good' | 'bad' | 'info', Words]> = { completed: ['good', ['Done', 'اكتمل']], failed: ['bad', ['Failed', 'فشل']], running: ['info', ['Running', 'يعمل']], assembling: ['info', ['Running', 'يعمل']] };

/** [field, its name, where it comes from, what reads it (null: nothing reads it yet), kind] */
type Known = readonly [key: string, label: Words, source: Words, used: Words | null, kind: 'text' | 'data'];
const SETUP: Words = ['Setup', 'الإعداد'];
const GROUPS: readonly (readonly [string, Words, readonly Known[]])[] = [
    ['identity', ['Identity and voice', 'الهوية والنبرة'], [
        ['brand_tagline', ['Tagline', 'الشعار'], SETUP, ['The profile of the brand', 'ملف العلامة'], 'text'], ['brand_voice_block', ['Voice', 'النبرة'], SETUP, ['Every AI call', 'كل طلب ذكاء اصطناعي'], 'text'], ['domain_context', ['Field of work', 'مجال العمل'], SETUP, ['Posts and plans', 'المنشورات والخطط'], 'text'], ['narrative_arc', ['Story line', 'خط القصة'], SETUP, ['Carousels', 'منشورات الصور المتتابعة'], 'data'],
    ]],
    ['system', ['Instructions of the sections', 'تعليمات الأقسام'], [
        ['system_marketing', ['Marketing', 'التسويق'], SETUP, ['Marketing', 'التسويق'], 'text'], ['system_support', ['Support', 'الدعم'], SETUP, ['Support and inbox', 'الدعم وصندوق الوارد'], 'text'], ['system_sales', ['Sales', 'المبيعات'], SETUP, ['Sales', 'المبيعات'], 'text'], ['system_hr', ['HR', 'الموارد البشرية'], SETUP, ['HR', 'الموارد البشرية'], 'text'],
        ['system_finance', ['Finance', 'المالية'], SETUP, ['Finance', 'المالية'], 'text'], ['system_operations', ['Operations', 'العمليات'], SETUP, ['Operations and the agent', 'العمليات والوكيل'], 'text'], ['agent_instructions', ['Added by the owner', 'أضافها المالك'], ['Settings of the workspace', 'إعدادات المساحة'], ['Every section, after its own instructions', 'كل قسم بعد تعليماته'], 'data'],
    ]],
    ['content', ['Content', 'المحتوى'], [
        ['content_pillars', ['Themes', 'المحاور'], SETUP, ['Posts and plans', 'المنشورات والخطط'], 'data'], ['content_formats', ['Formats', 'الأشكال'], SETUP, ['Plans', 'الخطط'], 'data'], ['cta_library', ['Calls to act', 'دعوات الإجراء'], SETUP, ['Posts', 'المنشورات'], 'data'], ['caption_templates', ['Caption templates', 'قوالب النصوص'], SETUP, ['Posts and plans', 'المنشورات والخطط'], 'data'], ['brand_hashtag_taxonomy', ['Hashtags', 'الوسوم'], SETUP, ['Posts', 'المنشورات'], 'data'],
    ]],
    ['visual', ['Pictures', 'الصور'], [
        ['visual_styles', ['Styles', 'الأنماط'], SETUP, ['Pictures and plans', 'الصور والخطط'], 'data'], ['image_base_style', ['Base style', 'النمط الأساسي'], SETUP, ['Pictures', 'الصور'], 'text'], ['image_negative_prompt', ['Never in a picture', 'ما لا يظهر في الصور'], SETUP, ['Pictures', 'الصور'], 'text'], ['image_templates', ['Picture templates', 'قوالب الصور'], SETUP, ['Pictures and plans', 'الصور والخطط'], 'data'],
    ]],
    ['language', ['Language and limits', 'اللغة والحدود'], [
        ['languages', ['Languages', 'اللغات'], SETUP, ['Every text', 'كل نص'], 'data'], ['safe_language_allowed', ['Words to use', 'كلمات مسموحة'], SETUP, null, 'data'], ['safe_language_forbidden', ['Words to avoid', 'كلمات ممنوعة'], SETUP, ['Posts', 'المنشورات'], 'data'], ['forbidden_topics', ['Topics to avoid', 'مواضيع ممنوعة'], SETUP, ['Posts and plans', 'المنشورات والخطط'], 'data'], ['authoritative_sources', ['Trusted sources', 'مصادر موثوقة'], SETUP, null, 'data'],
    ]],
];
const ALL = GROUPS.flatMap(([, , fields]) => fields);
const written = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v));

/** One version beside another: only what differs. */
function Diff({ versions, from }: { versions: Row[]; from: number }) {
    const { tr, say, num } = useWords();
    const others = versions.filter((v) => v.version !== from);
    const [to, setTo] = useState<number>(others.find((v) => v.version < from)?.version ?? others[0]?.version);
    const [a, b] = [versions.find((v) => v.version === from)!, versions.find((v) => v.version === to)];
    const changed = b ? ALL.filter(([k]) => written(a.shape[k]) !== written(b.shape[k])) : [];
    return (
        <div className="space-y-4">
            <label className="flex flex-wrap items-center gap-2 text-body-sm">{tr('Compare with', 'قارن مع')}<Select value={to} onChange={(e) => setTo(Number(e.target.value))} className={cn(inputClass, 'h-9 w-auto')}>{others.map((v) => <option key={v.version} value={v.version}>{tr('Version', 'الإصدار')} {num(v.version)}</option>)}</Select></label>
            {!changed.length ? <p className="text-body-sm text-carbon-500">{tr('Both are the same.', 'الإصداران متطابقان.')}</p> : <ul className="max-h-[60vh] space-y-4 overflow-y-auto">{changed.map(([k, words]) => (
                <li key={k} className="space-y-1.5 text-xs"><p className="text-body-sm font-medium">{say(words)}</p>
                    <div className="grid gap-2 sm:grid-cols-2">{([[to, b!.shape[k]], [from, a.shape[k]]] as const).map(([n, v]) => <div key={n} className="min-w-0"><p className="mb-1 text-carbon-500">{tr('Version', 'الإصدار')} {num(n)}</p><pre dir="auto" className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-carbon-100 p-3 font-sans">{written(v) || '—'}</pre></div>)}</div></li>
            ))}</ul>}
        </div>
    );
}

function Library({ id, onBack }: { id: string; onBack: () => void }) {
    const { tr, say, num, moment, label } = useWords();
    const dialogs = useDialogs();
    const url = `/api/admin/libraries/${id}`;
    const { data, error, reload, setData } = useApi<Row>(url);
    const [tab, setTab] = useState('identity');
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const group = GROUPS.find(([k]) => k === tab);
    const edit = () => {
        const fields = group![2].map(([name, words, , , kind]): Field => ({ name, label: words, type: 'textarea', rows: name.startsWith('system_') || name === 'brand_voice_block' ? 8 : 4, hint: kind === 'data' ? ['Keep the brackets and quotes: this is JSON.', 'حافظ على الأقواس وعلامات التنصيص: هذا نص JSON.'] : undefined }));
        dialogs.form(say(group![1]), {
            fields, initial: Object.fromEntries(group![2].map(([k]) => [k, written(data.active?.[k])])), keepEmpty: true, onDone: setData,
            save: (body) => patch(url, Object.fromEntries(group![2].map(([k, , , , kind]) => {
                if (kind === 'text' || !body[k]) return [k, body[k]];
                try { return [k, JSON.parse(String(body[k]))]; } catch { return [k, body[k]]; } // The server names the field that is wrong.
            }))),
        });
    };
    const again = () => dialogs.confirm(tr('Write it again', 'إعادة الكتابة'), tr('The AI writes a new version from the answers of the setup. It takes a few minutes and counts against the AI of this workspace.', 'يكتب الذكاء الاصطناعي إصدارًا جديدًا من إجابات الإعداد. يستغرق دقائق ويُحسب من حصة هذه المساحة.'), tr('Write it again', 'إعادة الكتابة'), () => post(`${url}/regenerate`), reload);
    const tabs = [...GROUPS.map(([key, words]) => ({ key, label: say(words) })), { key: 'map', label: tr('Who reads what', 'من يقرأ ماذا') }, { key: 'versions', label: tr('Versions', 'الإصدارات'), count: data.versions.length }, { key: 'runs', label: tr('Runs', 'مرات الكتابة'), count: data.runs.length }];
    return (
        <div className="space-y-5">
            <Back onClick={onBack} />
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><h2 dir="auto" className="text-xl font-bold">{data.name}</h2><p className="mt-1 text-body-sm text-carbon-500">{data.active ? <>{tr('Version', 'الإصدار')} {num(data.active.version)} · {label(BY, data.active.generated_by)} · {moment(data.active.generated_at)}</> : tr('It has no instructions of its own yet: general ones are used.', 'لا توجد لها تعليمات خاصة بعد، وتُستخدم التعليمات العامة.')}</p></div>
                <div className="flex flex-wrap gap-2">{group && <Button size="sm" variant="secondary" onClick={edit}>{tr('Edit this part', 'تعديل هذا الجزء')}</Button>}<Button size="sm" disabled={!data.can_generate} title={data.can_generate ? undefined : tr('The workspace has not finished its setup.', 'لم تُكمل المساحة الإعداد.')} onClick={again}>{tr('Write it again', 'إعادة الكتابة')}</Button></div>
            </div>
            <Tabs tabs={tabs} active={tab} onChange={setTab} ariaLabel={tr('Parts of the library', 'أجزاء المكتبة')} />
            {group && (data.active ? <div className="space-y-4">{group[2].map(([k, words, source, used]) => (
                <Panel key={k} title={say(words)} sub={`${say(source)} · ${used ? `${tr('read by', 'يقرؤها')}: ${say(used)}` : tr('kept, nothing reads it yet', 'محفوظة ولا يقرؤها شيء بعد')}`}><pre dir="auto" className="max-h-96 overflow-auto whitespace-pre-wrap break-words font-sans text-body-sm">{written(data.active[k]) || '—'}</pre></Panel>
            ))}</div> : <Empty text={tr('Nothing is written yet.', 'لم يُكتب شيء بعد.')} />)}
            {tab === 'map' && <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{ALL.map(([k, words, source, used]) => <li key={k} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-body-sm"><span className="min-w-0 flex-1 basis-40 font-medium">{say(words)}</span><span className="text-xs text-carbon-500">{say(source)}</span><span className="text-xs text-carbon-700">{used ? say(used) : ''}</span><Badge tone={used ? 'good' : 'neutral'}>{used ? tr('In use', 'مستخدمة') : tr('Not read yet', 'لا تُقرأ بعد')}</Badge></li>)}</ul>}
            {tab === 'versions' && (data.versions.length ? <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{data.versions.map((v: Row) => (
                <li key={v.version} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-body-sm"><span className="min-w-0 flex-1 basis-56"><span className="flex items-center gap-2 font-medium">{tr('Version', 'الإصدار')} {num(v.version)}{v.is_active && <Badge tone="good">{tr('In use', 'مستخدم')}</Badge>}</span><span className="text-xs text-carbon-500">{label(BY, v.generated_by)} · {moment(v.generated_at)}</span></span>
                    {data.versions.length > 1 && <Button size="sm" variant="ghost" aria-label={`${tr('Compare version', 'قارن الإصدار')} ${v.version}`} onClick={() => dialogs.open(`${tr('Version', 'الإصدار')} ${num(v.version)}`, <Diff versions={data.versions} from={v.version} />)}>{tr('Compare', 'مقارنة')}</Button>}
                    {!v.is_active && <Button size="sm" variant="ghost" aria-label={`${tr('Restore version', 'استعادة الإصدار')} ${v.version}`} onClick={() => dialogs.confirm(tr('Bring this version back', 'استعادة هذا الإصدار'), tr('It is added as a new version and used from the next request.', 'يُضاف كإصدار جديد ويُستخدم من الطلب التالي.'), tr('Bring back', 'استعادة'), () => post(`${url}/restore`, { version: v.version }).then(setData), () => undefined)}>{tr('Restore', 'استعادة')}</Button>}</li>
            ))}</ul> : <Empty text={tr('No versions yet.', 'لا توجد إصدارات بعد.')} />)}
            {tab === 'runs' && (data.runs.length ? <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{data.runs.map((r: Row) => <li key={r.id} className="px-4 py-3 text-body-sm"><p className="flex flex-wrap items-center gap-2"><Badge tone={RUN[r.status]?.[0]}>{say(RUN[r.status]?.[1] ?? [r.status, r.status])}</Badge>{r.version && <span>{tr('Version', 'الإصدار')} {num(r.version)}</span>}{r.duration_ms && <span className="text-carbon-500">{num(r.duration_ms / 1000)} {tr('seconds', 'ثانية')}</span>}</p><p className="mt-1 text-xs text-carbon-500">{label(BY, r.generated_by)} · {moment(r.started_at)}</p>{r.error_message && <p dir="auto" className="mt-1 break-words text-xs text-error">{r.error_message}</p>}</li>)}</ul> : <Empty text={tr('It was never written by the AI.', 'لم يكتبها الذكاء الاصطناعي من قبل.')} />)}
        </div>
    );
}

export default function Libraries() {
    const { tr, num, moment, label } = useWords();
    const [open, setOpen] = useState<string | null>(null);
    const [typed, setTyped] = useState('');
    const { data, error, reload } = useApi<Row>(open ? null : '/api/admin/libraries');
    if (open) return <Library id={open} onBack={() => { setOpen(null); reload(); }} />;
    if (!data) return <Loading error={error} reload={reload} />;
    const rows = (data.rows as Row[]).filter((r) => r.name.toLowerCase().includes(typed.trim().toLowerCase()));
    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <KpiCard accent="neutral" label={tr('Workspaces', 'مساحات العمل')} value={num(data.stats.total)} /><KpiCard accent="neutral" label={tr('With instructions of their own', 'لها تعليمات خاصة')} value={num(data.stats.with_library)} /><KpiCard accent="neutral" label={tr('Ready for marketing', 'جاهزة للتسويق')} value={num(data.stats.marketing_ready)} />
            </div>
            <SearchBox value={typed} onChange={setTyped} label={tr('Workspace name', 'اسم مساحة العمل')} />
            {!rows.length ? <Empty text={tr('No workspace matches.', 'لا توجد مساحة عمل مطابقة.')} /> : <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{rows.map((r) => (
                <li key={r.id}><button type="button" onClick={() => setOpen(r.id)} className="flex w-full flex-wrap items-center gap-x-6 gap-y-1 px-4 py-3 text-start text-body-sm hover:bg-carbon-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30">
                    <span className="min-w-0 flex-1 basis-56"><span className="flex items-center gap-2"><bdi className="min-w-0 truncate font-medium">{r.name}</bdi>{r.marketing_ready ? <Badge tone="good">{tr('Ready for marketing', 'جاهزة للتسويق')}</Badge> : !r.has_library && <Badge>{tr('General instructions', 'تعليمات عامة')}</Badge>}</span>{r.brand_tagline && <bdi className="block truncate text-xs text-carbon-500">{r.brand_tagline}</bdi>}</span>
                    {r.has_library && <span className="text-xs tabular-nums text-carbon-600">{tr('Version', 'الإصدار')} {num(r.version)} · {tr(`${num(r.fields_filled)} of ${num(r.fields_total)} parts`, `${num(r.fields_filled)} من ${num(r.fields_total)} جزءًا`)} · {label(BY, r.generated_by)} · {moment(r.generated_at)}</span>}
                </button></li>
            ))}</ul>}
        </div>
    );
}
