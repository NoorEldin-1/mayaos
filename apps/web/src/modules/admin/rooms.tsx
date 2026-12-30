'use client';

import axios from 'axios';
import { Pencil, Zap } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { SECTIONS } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { Badge, Bars, Column, Columns, Empty, Field, Form, inputClass, isoToday, Loading, Option, post, Records, Row, useApi, useDialogs, useRun, useWords } from '../kit';
import { KINDS } from '../legal';
import LegalLibrary from './legal-library';
import { FEATURES } from '../usage';
import { LIMIT_FIELDS, limitsIn, limitsOut, modulesOut, SECTION_FIELDS } from './licenses';
import { Pager, SearchBox, TIERS, useSearch, useUsd } from './tenants';

const BASE = '/api/admin/records';

/* ── Plans ────────────────────────────────────────────────────────────── */

const PLAN_FIELDS: Field[] = [
    { name: 'amount_monthly', label: ['Price a month', 'السعر شهريًا'], type: 'number', required: true, half: true }, { name: 'amount_yearly', label: ['Price a year', 'السعر سنويًا'], type: 'number', required: true, half: true },
    { name: 'channels', label: ['Channels', 'القنوات'], type: 'number', step: '1', half: true, hint: ['-1 means unlimited.', '-1 تعني بلا حدود.'] }, { name: 'posts_per_month', label: ['Posts a month', 'المنشورات شهريًا'], type: 'number', step: '1', half: true },
    { name: 'team_members', label: ['Extra people', 'أشخاص إضافيون'], type: 'number', step: '1', half: true }, { name: 'ai_images', label: ['AI images a month', 'صور الذكاء الاصطناعي شهريًا'], type: 'number', step: '1', half: true },
    { name: 'analytics', label: ['Analytics', 'التحليلات'], type: 'switch' }, { name: 'webhooks', label: ['Webhooks', 'Webhooks'], type: 'switch' }, { name: 'visible', label: ['Offered to new customers', 'معروضة للعملاء الجدد'], type: 'switch' },
    { name: 'stripe_monthly', label: ['Stripe price id, monthly', 'معرّف سعر Stripe الشهري'], half: true, hint: ['Stripe charges the price behind this id. Change both together.', 'يحصّل Stripe السعر المرتبط بهذا المعرّف. غيّر الاثنين معًا.'] }, { name: 'stripe_yearly', label: ['Stripe price id, yearly', 'معرّف سعر Stripe السنوي'], half: true },
];

export function Plans() {
    const { tr, num, label } = useWords();
    const dialogs = useDialogs();
    const { data, error, reload, setData } = useApi<Row>('/api/admin/plans');
    if (!data) return <Loading error={error} reload={reload} />;
    const nameOf = (p: Row) => p.name ?? label(TIERS, p.key);
    const included = (p: Row): Row => ({ own_modules: p.modules !== null, modules: p.modules ?? SECTIONS.map(([k]) => k), ...limitsIn(p.limits) });
    const save = (key: string, body: Row) => axios.put(`/api/admin/plans/${key}`, { ...Object.fromEntries(Object.entries(body).filter(([k]) => !/^(count_|price_|own_modules$|modules$|ai_(monthly|daily)_usd$|ai_rate_limit)/.test(k))), modules: modulesOut(body), ...limitsOut(body) }).then((r) => r.data);
    const edit = (p: Row) => dialogs.form(nameOf(p), { fields: [...(p.own ? [{ name: 'name', label: ['Name', 'الاسم'], required: true } as Field] : []), ...PLAN_FIELDS, ...SECTION_FIELDS, ...LIMIT_FIELDS], initial: { ...p, ...included(p) }, keepEmpty: true, save: (body) => save(p.key, body), onDone: setData });
    const free = () => dialogs.form(tr('The free plan', 'الباقة المجانية'), { fields: [...SECTION_FIELDS, ...LIMIT_FIELDS], initial: included(data.free_plan), keepEmpty: true, save: (body) => save('FREE', body), onDone: setData });
    const add = () => dialogs.form(tr('Add a plan', 'إضافة باقة'), {
        fields: [{ name: 'key', label: ['Short name', 'اسم مختصر'], required: true, half: true, hint: ['English letters, for example AGENCY. It cannot change later.', 'بحروف إنجليزية مثل AGENCY، ولا يتغير لاحقًا.'] }, { name: 'name', label: ['Name customers see', 'الاسم الظاهر للعملاء'], required: true, half: true }, ...PLAN_FIELDS.slice(0, 2)],
        save: (body) => post('/api/admin/plans', body), onDone: setData,
    });
    const many = (n: number) => (n === -1 ? tr('Unlimited', 'بلا حدود') : num(n));
    return (
        <div className="space-y-4">
            <p className="text-pretty text-body-sm text-carbon-600">{tr('A change shows at once on the public prices page and on the billing page, and new payments use it. Running subscriptions keep their price. The limits are shown to customers; the program does not stop anyone who passes them.', 'يظهر أي تغيير فورًا في صفحة الأسعار العامة وصفحة الفواتير، وتستخدمه المدفوعات الجديدة. الاشتراكات الجارية تحتفظ بسعرها. الحدود معروضة للعملاء، والبرنامج لا يوقف من يتجاوزها.')}</p>
            <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-body-sm text-carbon-500">{tr(`${num(data.free)} workspaces are on the free plan.`, `${num(data.free)} مساحة عمل على الباقة المجانية.`)}</p><span className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={free}>{tr('What the free plan includes', 'ما تشمله الباقة المجانية')}</Button><Button size="sm" onClick={add}>{tr('Add a plan', 'إضافة باقة')}</Button></span></div>
            <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">{data.plans.map((p: Row) => (
                <li key={p.key} className="flex flex-col rounded-2xl border border-carbon-200 bg-card p-5">
                    <div className="flex items-center justify-between gap-2"><h3 dir="auto" className="font-semibold">{nameOf(p)}</h3>{!p.visible && <Badge>{tr('Hidden', 'مخفية')}</Badge>}</div>
                    <p className="mt-3 text-2xl font-bold tabular-nums"><bdi dir="ltr">${num(p.amount_monthly, 2)}</bdi> <span className="text-xs font-normal text-carbon-500">{tr('a month', 'شهريًا')}</span></p>
                    <p className="text-xs tabular-nums text-carbon-500"><bdi dir="ltr">${num(p.amount_yearly, 2)}</bdi> {tr('a year', 'سنويًا')}</p>
                    <dl className="my-4 flex-1 space-y-1.5 text-body-sm">{([[tr('Customers', 'العملاء'), num(p.customers)], [tr('Channels', 'القنوات'), many(p.channels)], [tr('Posts a month', 'المنشورات شهريًا'), many(p.posts_per_month)], [tr('Extra people', 'أشخاص إضافيون'), many(p.team_members)], [tr('AI images', 'صور الذكاء الاصطناعي'), many(p.ai_images)]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-carbon-500">{k}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}</dl>
                    <Button variant="secondary" size="sm" aria-label={`${tr('Edit', 'تعديل')} ${nameOf(p)}`} onClick={() => edit(p)}><Pencil size={14} />{tr('Edit', 'تعديل')}</Button>
                </li>
            ))}</ul>
        </div>
    );
}

/* ── AI models ────────────────────────────────────────────────────────── */

const MODEL_FIELDS: Field[] = [
    { name: 'name', label: ['Name at the AI service', 'الاسم لدى خدمة الذكاء الاصطناعي'], required: true, half: true, hint: ['For example gpt-4o-mini.', 'مثال: gpt-4o-mini.'] }, { name: 'kind', label: ['Makes', 'ينتج'], type: 'select', options: [['text', ['Text', 'نصوص']], ['image', ['Images', 'صور']]], half: true },
    { name: 'input_price', label: ['Dollars for a million tokens read', 'دولار لكل مليون توكن مقروء'], type: 'number', half: true, when: (v) => v.kind !== 'image' }, { name: 'output_price', label: ['Dollars for a million tokens written', 'دولار لكل مليون توكن مكتوب'], type: 'number', half: true, when: (v) => v.kind !== 'image' },
    { name: 'image_price', label: ['Dollars for one image', 'دولار للصورة الواحدة'], type: 'number', half: true, when: (v) => v.kind === 'image' }, { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 }, { name: 'active', label: ['Can be chosen', 'متاح للاختيار'], type: 'switch' },
];

function ModelChoice() {
    const { tr, say, label, notice } = { ...useWords(), ...useRun() };
    const { data, error, reload, setData } = useApi<Row>('/api/admin/settings');
    const [own, setOwn] = useState<Record<string, string> | null>(null);
    if (!data) return <Loading error={error} reload={reload} />;
    const options = (kind: string, server: string): Option[] => [['', [`Server default (${server})`, `افتراضي الخادم (${server})`]], ...data.models.filter((m: Row) => m.kind === kind).map((m: Row) => [m.name, [m.name, m.name]] as Option)];
    const features = own ?? data.settings.feature_models;
    return (
        <Panel title={tr('What answers', 'من يجيب')} sub={tr('Used by every workspace from the next request.', 'يُستخدم لكل مساحات العمل من الطلب التالي.')}>
            <Form
                key={JSON.stringify(data.settings)} initial={data.settings} keepEmpty
                fields={[
                    { name: 'ai_enabled', label: ['AI is on for everyone', 'الذكاء الاصطناعي يعمل للجميع'], type: 'switch', hint: data.server.ai_key ? undefined : ['The server has no AI key, so nothing answers yet.', 'لا يوجد مفتاح ذكاء اصطناعي على الخادم، لذلك لا شيء يجيب بعد.'] },
                    { name: 'agent_enabled', label: ['The AI agent is open for everyone', 'وكيل الذكاء الاصطناعي متاح للجميع'], type: 'switch' },
                    { name: 'website_builder', label: ['The website builder is open for everyone', 'باني المواقع متاح للجميع'], type: 'switch' }, { name: 'website_hosting', label: ['Sites can be published', 'يمكن نشر المواقع'], type: 'switch' }, { name: 'website_analytics', label: ['Visitors of sites are counted', 'يُحسب زوار المواقع'], type: 'switch' },
                    { name: 'website_monthly_usd', label: ['Dollars a month for the builder, all workspaces together', 'ميزانية الباني الشهرية بالدولار لكل المساحات معا'], type: 'number', half: true },
                    { name: 'text_model', label: ['Texts', 'النصوص'], type: 'select', options: options('text', data.server.text_model), half: true }, { name: 'reasoning_model', label: ['Harder thinking', 'التفكير الأعمق'], type: 'select', options: options('text', data.server.reasoning_model), half: true },
                    { name: 'image_model', label: ['Images', 'الصور'], type: 'select', options: options('image', data.server.image_model), half: true },
                ]}
                save={(body) => axios.put('/api/admin/settings', { ...body, feature_models: Object.fromEntries(Object.entries(features).filter(([, v]) => v)) }).then((r) => r.data)}
                onDone={(r) => { setData(r); setOwn(null); notice(tr('Saved.', 'تم الحفظ.')); }}
            >
                <details>
                    <summary className="cursor-pointer text-body-sm font-medium">{tr('Another model for one section', 'نموذج مختلف لقسم معين')}</summary>
                    <div className="mt-4 grid gap-4 sm:grid-cols-2">{data.features.map((f: string) => <label key={f} className="block space-y-1.5 text-sm font-medium">{label(FEATURES, f)}<select value={features[f] ?? ''} onChange={(e) => setOwn({ ...features, [f]: e.target.value })} className={cn(inputClass, 'h-10 font-normal')}><option value="">{tr('Same as texts', 'مثل النصوص')}</option>{options('text', '').slice(1).map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</select></label>)}</div>
                </details>
            </Form>
        </Panel>
    );
}

export function Models() {
    const { tr, moment, notice, busy, run, ...w } = { ...useWords(), ...useRun() };
    const [turn, setTurn] = useState(0);
    const price = (n: unknown) => (n === null || n === undefined ? '—' : `$${w.num(Number(n), 4)}`);
    const test = (id: string, reload: () => void) => void run(id, () => post(`/api/admin/models/${id}/test`)).then((r) => { if (r) notice(r.ok ? tr(`It works. Answered in ${w.num(r.ms / 1000, 1)} seconds.`, `يعمل. أجاب خلال ${w.num(r.ms / 1000, 1)} ثانية.`) : r.result); reload(); });
    return (
        <div className="space-y-5">
            <ModelChoice key={turn} />
            <Records
                base={BASE} resource="models" fields={MODEL_FIELDS} defaults={{ active: true }} add={['Add model', 'إضافة نموذج']} empty={['No models yet.', 'لا توجد نماذج بعد.']} onChanged={() => setTurn((n) => n + 1)}
                columns={[
                    { key: 'name', label: ['Model', 'النموذج'] }, { key: 'kind', label: ['Makes', 'ينتج'], render: (r) => (r.kind === 'image' ? tr('Images', 'صور') : tr('Text', 'نصوص')) },
                    { key: 'price', label: ['Price', 'السعر'], render: (r) => <span dir="ltr">{r.kind === 'image' ? price(r.image_price) : `${price(r.input_price)} / ${price(r.output_price)}`}</span> },
                    { key: 'tested_at', label: ['Last test', 'آخر اختبار'], render: (r) => (r.tested_at ? <span title={r.test_result}><Badge tone={r.test_result === 'ok' ? 'good' : 'bad'}>{r.test_result === 'ok' ? tr('Works', 'يعمل') : tr('Failed', 'فشل')}</Badge> <span className="text-xs">{moment(r.tested_at)}</span></span> : '—') },
                    { key: 'active', label: ['State', 'الحالة'], render: (r) => <Badge tone={r.active ? 'good' : 'neutral'}>{r.active ? tr('On', 'مفعل') : tr('Off', 'معطل')}</Badge> },
                ]}
                actions={(r, reload) => r.kind === 'text' && <Button size="sm" variant="ghost" loading={busy === r.id} aria-label={`${tr('Test', 'اختبار')} ${r.name}`} onClick={() => test(r.id, reload)}><Zap size={14} />{tr('Test', 'اختبار')}</Button>}
            />
        </div>
    );
}

/* ── AI use ───────────────────────────────────────────────────────────── */

export function AiUse() {
    const { tr, num, label, day } = useWords();
    const usd = useUsd();
    const [month, setMonth] = useState(isoToday().slice(0, 7));
    const { data, error, reload } = useApi<Row>(`/api/admin/usage?month=${month}`);
    const calls = (n: number) => tr(`${num(n)} requests`, `${num(n)} طلب`);
    return (
        <div className="space-y-5">
            <input type="month" aria-label={tr('Month', 'الشهر')} value={month} max={isoToday().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} className={cn(inputClass, 'h-10 w-auto')} />
            {!data ? <Loading error={error} reload={reload} /> : <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <KpiCard accent="neutral" label={tr('Estimated cost', 'التكلفة التقديرية')} value={<span dir="ltr" className="text-2xl">{usd(data.total.cost)}</span>} hint={tr(`${usd(data.previous.cost)} the month before`, `${usd(data.previous.cost)} الشهر السابق`)} />
                    <KpiCard accent="neutral" label={tr('Requests', 'الطلبات')} value={num(data.total.calls)} hint={tr(`${num(data.previous.calls)} the month before`, `${num(data.previous.calls)} الشهر السابق`)} />
                    <KpiCard accent="neutral" label={tr('Tokens', 'التوكنز')} value={new Intl.NumberFormat('en', { notation: 'compact' }).format(data.total.tokens)} />
                    <KpiCard accent="neutral" label={tr('Images', 'الصور')} value={num(data.total.images)} />
                </div>
                {data.unpriced.length > 0 && <p role="note" className="rounded-xl bg-warning-bg px-4 py-3 text-body-sm">{tr('These models have no price in the registry, so their cost is missing here:', 'هذه النماذج بلا سعر في السجل، لذلك لا تظهر تكلفتها هنا:')} <bdi>{data.unpriced.map((u: Row) => `${u.model} (${u.calls})`).join(', ')}</bdi></p>}
                <Panel title={tr('Cost by day', 'التكلفة يوميًا')}><Columns title={tr('Cost by day', 'التكلفة يوميًا')} series={[tr('Dollars', 'دولار')]} rows={data.days.map((d: Row) => ({ name: day(d.day), values: [d.cost] }))} format={usd} /></Panel>
                <div className="grid items-start gap-5 lg:grid-cols-3 [&>*]:min-w-0">
                    <Panel title={tr('By workspace', 'حسب مساحة العمل')}><Bars rows={data.tenants.map((t: Row) => ({ name: t.name, value: t.cost || 0.000001 * t.calls, text: `${usd(t.cost)}${t.cap !== null ? ` / ${usd(t.cap)}` : ''} · ${calls(t.calls)}` }))} empty={tr('No AI was used in this month.', 'لم يُستخدم الذكاء الاصطناعي في هذا الشهر.')} /></Panel>
                    <Panel title={tr('By section', 'حسب القسم')}><Bars rows={data.features.map((f: Row) => ({ name: label(FEATURES, f.name), value: f.cost || 0.000001 * f.calls, text: `${usd(f.cost)} · ${calls(f.calls)}` }))} empty="—" /></Panel>
                    <Panel title={tr('By model', 'حسب النموذج')}><Bars rows={data.models.map((f: Row) => ({ name: f.name, value: f.cost || 0.000001 * f.calls, text: `${usd(f.cost)} · ${calls(f.calls)}` }))} empty="—" /></Panel>
                </div>
            </>}
        </div>
    );
}

/* ── Prompts and legal sources ────────────────────────────────────────── */

const PROMPT_KINDS: readonly Option[] = [['starter', ['Ready prompt for people', 'طلب جاهز للمستخدمين']], ['rule', ['Rule the AI always follows', 'قاعدة يلتزم بها الذكاء الاصطناعي دائمًا']]];
const ON_OFF: Column = { key: 'active', label: ['State', 'الحالة'], render: (r) => <OnOff on={r.active} /> };
function OnOff({ on }: { on: boolean }) {
    const { tr } = useWords();
    return <Badge tone={on ? 'good' : 'neutral'}>{on ? tr('On', 'مفعل') : tr('Off', 'معطل')}</Badge>;
}

export function Prompts() {
    const { tr, label, num } = useWords();
    const sections: Option[] = [['all', ['Everywhere', 'كل الأقسام']], ...FEATURES.filter(([v]) => !['google', 'other'].includes(v))];
    return (
        <div className="space-y-4">
            <p className="text-pretty text-body-sm text-carbon-600">{tr('Ready prompts appear beside the box where people write to the AI. Rules are added to every request of a section, for all workspaces.', 'تظهر الطلبات الجاهزة بجوار مربع الكتابة للذكاء الاصطناعي. أما القواعد فتُضاف إلى كل طلب في القسم ولكل مساحات العمل.')}</p>
            <Records
                base={BASE} resource="prompts" add={['Add prompt', 'إضافة طلب']} empty={['No prompts yet.', 'لا توجد طلبات بعد.']} defaults={{ active: true, kind: 'starter', feature: 'content' }}
                fields={[{ name: 'title', label: ['Title', 'العنوان'], required: true }, { name: 'kind', label: ['Type', 'النوع'], type: 'select', options: PROMPT_KINDS }, { name: 'feature', label: ['Section', 'القسم'], type: 'select', options: sections, half: true }, { name: 'language', label: ['Shown in', 'تظهر في'], type: 'select', options: [['', ['Both languages', 'اللغتين']], ['ar', ['Arabic', 'العربية']], ['en', ['English', 'الإنجليزية']]], half: true, when: (v) => v.kind !== 'rule' }, { name: 'body', label: ['Text', 'النص'], type: 'textarea', rows: 8, required: true }, { name: 'active', label: ['On', 'مفعل'], type: 'switch' }]}
                filters={[{ name: 'kind', label: ['Type', 'النوع'], options: PROMPT_KINDS }, { name: 'feature', label: ['Section', 'القسم'], options: sections }]}
                columns={[{ key: 'title', label: ['Title', 'العنوان'] }, { key: 'kind', label: ['Type', 'النوع'], render: (r) => (r.kind === 'rule' ? <Badge tone="info">{tr('Rule', 'قاعدة')}</Badge> : <Badge>{tr('Ready prompt', 'طلب جاهز')}</Badge>) }, { key: 'feature', label: ['Section', 'القسم'], render: (r) => label(sections, r.feature) }, { key: 'uses', label: ['Used', 'الاستخدام'], end: true, render: (r) => (r.kind === 'rule' ? '—' : num(r.uses)) }, ON_OFF]}
            />
        </div>
    );
}

function LegalSources() {
    const { tr, label, day } = useWords();
    const kinds: Option[] = [['all', ['All documents', 'كل المستندات']], ...KINDS];
    return (
        <div className="space-y-4">
            <p className="text-pretty text-body-sm text-carbon-600">{tr('The Legal Advisor reads these texts when it writes or reviews a document of the same type, and names the ones it used. Add only texts that a lawyer checked.', 'يقرأ المستشار القانوني هذه النصوص عند كتابة أو مراجعة مستند من النوع نفسه، ويذكر ما استخدمه منها. أضف فقط نصوصًا راجعها محامٍ.')}</p>
            <Records
                base={BASE} resource="sources" add={['Add text', 'إضافة نص']} empty={['No legal texts yet. Without them the Legal Advisor works from general knowledge only.', 'لا توجد نصوص قانونية بعد. وبدونها يعمل المستشار القانوني من المعرفة العامة فقط.']} defaults={{ active: true, kind: 'all' }}
                fields={[{ name: 'title', label: ['Title', 'العنوان'], required: true }, { name: 'country', label: ['Country', 'الدولة'], half: true }, { name: 'kind', label: ['Used for', 'تُستخدم في'], type: 'select', options: kinds, half: true }, { name: 'body', label: ['Text', 'النص'], type: 'textarea', rows: 10, required: true }, { name: 'source_url', label: ['Where it comes from', 'المصدر'], type: 'url' }, { name: 'reviewed_on', label: ['Checked by a lawyer on', 'تاريخ مراجعة المحامي'], type: 'date', half: true }, { name: 'active', label: ['On', 'مفعل'], type: 'switch' }]}
                filters={[{ name: 'kind', label: ['Used for', 'تُستخدم في'], options: kinds }]}
                columns={[{ key: 'title', label: ['Title', 'العنوان'] }, { key: 'country', label: ['Country', 'الدولة'] }, { key: 'kind', label: ['Used for', 'تُستخدم في'], render: (r) => label(kinds, r.kind) }, { key: 'reviewed_on', label: ['Checked', 'المراجعة'], render: (r) => (r.reviewed_on ? day(r.reviewed_on) : <Badge tone="warn">{tr('Not yet', 'ليس بعد')}</Badge>) }, ON_OFF]}
            />
        </div>
    );
}

/** The laws the adviser answers from, then the short texts that help it write a document. */
export function LegalRoom() {
    const { tr } = useWords();
    return (
        <div className="space-y-10">
            <LegalLibrary />
            <section className="space-y-3"><h2 className="text-base font-semibold text-carbon-900">{tr('Texts for writing documents', 'نصوص لصياغة المستندات')}</h2><LegalSources /></section>
        </div>
    );
}

/* ── Audit log ────────────────────────────────────────────────────────── */

const ENTITIES: readonly Option[] = [
    ['tenants', ['Workspaces', 'مساحات العمل']], ['users', ['Users', 'المستخدمون']], ['plans', ['Plans', 'الباقات']], ['licenses', ['Licenses', 'التراخيص']], ['license_keys', ['License keys', 'مفاتيح التراخيص']], ['models', ['AI models', 'النماذج']], ['prompts', ['Prompts', 'الطلبات الجاهزة']], ['sources', ['Legal texts', 'النصوص القانونية']], ['legal_library', ['Legal library', 'المكتبة القانونية']],
    ['settings', ['Settings', 'الإعدادات']], ['announcements', ['Announcements', 'الإعلانات']], ['incidents', ['Incidents', 'الأعطال']], ['stories', ['Customer stories', 'قصص العملاء']],
];
const ACTIONS: readonly Option[] = [
    ['created', ['Added', 'إضافة']], ['updated', ['Changed', 'تعديل']], ['deleted', ['Deleted', 'حذف']], ['suspended', ['Suspended', 'إيقاف']], ['resumed', ['Opened again', 'إعادة فتح']], ['tested', ['Tested', 'اختبار']], ['extended', ['Extended', 'تمديد']], ['cancelled', ['Ended a subscription', 'إنهاء اشتراك']], ['released', ['Released', 'إخلاء']],
    ['disabled', ['Disabled', 'تعطيل']], ['restored', ['Restored', 'استعادة']], ['impersonated', ['Signed in as', 'دخول باسم مستخدم']], ['returned', ['Went back to their own account', 'عودة إلى حسابه']],
    ['import_processed', ['Added articles', 'إضافة مواد']], ['fetch_source', ['Added from a link', 'إضافة من رابط']], ['activate_source', ['Switched on', 'تشغيل']], ['deactivate_source', ['Switched off', 'إيقاف']], ['reprocess_source', ['Read again', 'إعادة قراءة']], ['delete_source', ['Deleted', 'حذف']],
    ['taxonomy_upsert', ['Changed the lists', 'تعديل القوائم']], ['taxonomy_delete', ['Removed from the lists', 'حذف من القوائم']], ['unanswered_update', ['Settled a question', 'البت في سؤال']], ['settings_update', ['Changed the rules', 'تعديل القواعد']],
];

export function AuditLog() {
    const { tr, say, label, moment } = useWords();
    const [page, setPage] = useState(1);
    const [entity, setEntity] = useState('');
    const [typed, setTyped, q] = useSearch(() => setPage(1));
    const { data, error, reload } = useApi<Row>(`/api/admin/log?${new URLSearchParams({ q, entity, page: String(page) })}`);
    const plain = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap gap-2"><SearchBox value={typed} onChange={setTyped} label={tr('Email or name', 'بريد أو اسم')} /><select aria-label={tr('Where', 'أين')} value={entity} onChange={(e) => { setEntity(e.target.value); setPage(1); }} className={cn(inputClass, 'h-10 w-auto')}><option value="">{tr('Everything', 'الكل')}</option>{ENTITIES.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</select></div>
            {!data ? <Loading error={error} reload={reload} /> : !data.data.length ? <Empty text={tr('Everything platform admins do is kept here. Nothing yet.', 'يُحفظ هنا كل ما يفعله مديرو المنصة. لا يوجد شيء بعد.')} /> : (
                <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{data.data.map((l: Row) => (
                    <li key={l.id} className="px-4 py-3 text-body-sm">
                        <p className="flex flex-wrap items-baseline gap-x-2"><b className="font-semibold">{label(ACTIONS, l.action)}</b><span className="text-carbon-500">{label(ENTITIES, l.entity)}</span>{l.label && <bdi className="min-w-0 break-words">{l.label}</bdi>}</p>
                        <p className="mt-0.5 text-xs text-carbon-500"><bdi>{l.user_email ?? '—'}</bdi> · {moment(l.created_at)}</p>
                        {l.details && <details className="mt-1.5"><summary className="cursor-pointer text-xs text-carbon-500 hover:text-carbon-900">{tr('What changed', 'ما الذي تغيّر')}</summary>
                            {l.details.after ? <dl className="mt-2 space-y-1 text-xs">{Object.keys(l.details.after).map((k) => <div key={k} className="break-words"><dt className="inline font-mono text-carbon-500">{k}: </dt><dd className="inline"><bdi>{plain(l.details.before?.[k])}</bdi> → <bdi className="font-medium">{plain(l.details.after[k])}</bdi></dd></div>)}</dl> : <p dir="ltr" className="mt-2 break-words font-mono text-xs">{plain(l.details)}</p>}
                        </details>}
                    </li>
                ))}</ul>
            )}
            {data && <Pager page={page} last={data.last_page} onChange={setPage} />}
        </div>
    );
}

/* ── Settings ─────────────────────────────────────────────────────────── */

const COLORS: readonly Option[] = [['INFO', ['Information', 'معلومة']], ['WARNING', ['Warning', 'تنبيه']], ['SUCCESS', ['Good news', 'خبر جيد']]];
const INCIDENT: readonly Option[] = [['investigating', ['Looking into it', 'جارٍ الفحص']], ['monitoring', ['Fixed, watching', 'تم الإصلاح ونتابع']], ['resolved', ['Resolved', 'تم الحل']]];

function General() {
    const { tr, notice } = { ...useWords(), ...useRun() };
    const { data, error, reload, setData } = useApi<Row>('/api/admin/settings');
    if (!data) return <Loading error={error} reload={reload} />;
    const { server, settings } = data;
    return (
        <div className="grid items-start gap-5 lg:grid-cols-3 [&>*]:min-w-0">
            <Panel className="lg:col-span-2" title={tr('General', 'عام')}>
                <Form
                    key={JSON.stringify(settings)} initial={settings} keepEmpty
                    fields={[
                        { name: 'registration_open', label: ['New people can create an account', 'يمكن لأشخاص جدد إنشاء حساب'], type: 'switch', hint: ['When off, only people invited to a workspace can join.', 'عند الإيقاف ينضم المدعوون إلى مساحة عمل فقط.'] },
                        { name: 'send_enabled', label: ['Messages to customers go out', 'الرسائل تصل إلى العملاء'], type: 'switch', hint: ['When off, no workspace can send a reply, an email or a reminder to a customer.', 'عند الإيقاف لا تستطيع أي مساحة عمل إرسال رد أو بريد أو تذكير إلى عميل.'] },
                        { name: 'maintenance', label: ['Updating the platform: look, but change nothing', 'وضع الصيانة: مشاهدة بلا تعديل'], type: 'switch', hint: ['Platform admins keep working. Scheduled posts still go out.', 'يستمر عمل مديري المنصة، وتُنشر المنشورات المجدولة كالمعتاد.'] },
                        { name: 'maintenance_message', label: ['Message people see meanwhile', 'الرسالة الظاهرة أثناء الصيانة'], type: 'textarea', rows: 2, when: (v) => v.maintenance },
                        { name: 'support_email', label: ['Support email', 'بريد الدعم'], type: 'email', hint: ['Shown to a suspended workspace.', 'يظهر لمساحة العمل الموقوفة.'] },
                        { name: 'ops_alerts_enabled', label: ['Tell us when a customer costs more AI than they pay', 'أخبرنا عندما يكلف عميل ذكاءً اصطناعيًا أكثر مما يدفع'], type: 'switch' }, { name: 'ops_alert_email', label: ['Send it to', 'أرسله إلى'], type: 'email', hint: ['Empty means all platform admins.', 'إذا تركته فارغًا يصل إلى كل مديري المنصة.'], when: (v) => v.ops_alerts_enabled },
                    ]}
                    save={(body) => axios.put('/api/admin/settings', body).then((r) => r.data)} onDone={(r) => { setData(r); notice(tr('Saved.', 'تم الحفظ.')); }}
                />
            </Panel>
            <Panel title={tr('This server', 'هذا الخادم')} sub={tr('Set on the server, not here.', 'تُضبط على الخادم وليس من هنا.')}>
                <dl className="space-y-3 text-body-sm">{([[tr('AI key', 'مفتاح الذكاء الاصطناعي'), server.ai_key], [tr('Email sending', 'إرسال البريد'), server.mail], [tr('Publishing scheduled posts', 'نشر المنشورات المجدولة'), server.publishing]] as [string, boolean][]).map(([name, on]) => <div key={name} className="flex justify-between gap-3"><dt className="text-carbon-600">{name}</dt><dd><Badge tone={on ? 'good' : 'warn'}>{on ? tr('Ready', 'جاهز') : tr('Not set', 'غير مُعد')}</Badge></dd></div>)}</dl>
            </Panel>
        </div>
    );
}

export function PlatformSettings() {
    const { tr, label, day, moment } = useWords();
    const heading = (title: string, sub: string) => <div><h2 className="font-semibold">{title}</h2><p className="text-body-sm text-carbon-500">{sub}</p></div>;
    return (
        <div className="space-y-8">
            <General />
            <section className="space-y-3">
                {heading(tr('Announcements', 'الإعلانات'), tr('A line on top of the app for everyone who signs in.', 'سطر أعلى التطبيق يراه كل من يسجل الدخول.'))}
                <Records
                    base={BASE} resource="announcements" add={['Add announcement', 'إضافة إعلان']} empty={['No announcements.', 'لا توجد إعلانات.']} defaults={{ active: true, color: 'INFO' }}
                    fields={[{ name: 'title', label: ['Title in English', 'العنوان بالإنجليزية'], required: true, half: true }, { name: 'title_ar', label: ['Title in Arabic', 'العنوان بالعربية'], half: true }, { name: 'description', label: ['Text in English', 'النص بالإنجليزية'], type: 'textarea', rows: 2 }, { name: 'description_ar', label: ['Text in Arabic', 'النص بالعربية'], type: 'textarea', rows: 2 }, { name: 'color', label: ['Kind', 'النوع'], type: 'select', options: COLORS, half: true }, { name: 'ends_on', label: ['Last day', 'آخر يوم'], type: 'date', half: true }, { name: 'active', label: ['On', 'مفعل'], type: 'switch' }]}
                    columns={[{ key: 'title', label: ['Title', 'العنوان'] }, { key: 'color', label: ['Kind', 'النوع'], render: (r) => label(COLORS, r.color) }, { key: 'ends_on', label: ['Last day', 'آخر يوم'], render: (r) => day(r.ends_on) }, ON_OFF]}
                />
            </section>
            <section className="space-y-3">
                {heading(tr('Incidents', 'الأعطال'), tr('Written by you, shown on the public status page.', 'تكتبها أنت وتظهر في صفحة الحالة العامة.'))}
                <Records
                    base={BASE} resource="incidents" add={['Report an incident', 'تسجيل عطل']} empty={['No incidents.', 'لا توجد أعطال.']} defaults={{ state: 'investigating' }}
                    fields={[{ name: 'title', label: ['Title in English', 'العنوان بالإنجليزية'], required: true, half: true }, { name: 'title_ar', label: ['Title in Arabic', 'العنوان بالعربية'], half: true }, { name: 'body', label: ['What happens, in English', 'ما الذي يحدث بالإنجليزية'], type: 'textarea', rows: 3, required: true }, { name: 'body_ar', label: ['What happens, in Arabic', 'ما الذي يحدث بالعربية'], type: 'textarea', rows: 3 }, { name: 'state', label: ['State', 'الحالة'], type: 'select', options: INCIDENT }]}
                    columns={[{ key: 'title', label: ['Title', 'العنوان'] }, { key: 'state', label: ['State', 'الحالة'], render: (r) => <Badge tone={r.state === 'resolved' ? 'good' : 'warn'}>{label(INCIDENT, r.state)}</Badge> }, { key: 'started_at', label: ['Started', 'البداية'], render: (r) => moment(r.started_at) }]}
                />
            </section>
            <section className="space-y-3">
                {heading(tr('Customer stories', 'قصص العملاء'), tr('Shown on the public Customers page. Publish one only after the customer agreed in writing.', 'تظهر في صفحة العملاء العامة. لا تنشر قصة إلا بعد موافقة العميل كتابيًا.'))}
                <Records
                    base={BASE} resource="stories" add={['Add story', 'إضافة قصة']} empty={['No stories yet.', 'لا توجد قصص بعد.']}
                    fields={[{ name: 'company', label: ['Company', 'الشركة'], required: true, half: true }, { name: 'website', label: ['Website', 'الموقع'], type: 'url', half: true }, { name: 'sector', label: ['Field, in English', 'المجال بالإنجليزية'], half: true }, { name: 'sector_ar', label: ['Field, in Arabic', 'المجال بالعربية'], half: true }, { name: 'quote', label: ['Their words, in English', 'كلامهم بالإنجليزية'], type: 'textarea', required: true }, { name: 'quote_ar', label: ['Their words, in Arabic', 'كلامهم بالعربية'], type: 'textarea' }, { name: 'person', label: ['Who said it', 'صاحب الكلام'] }, { name: 'role', label: ['Their job, in English', 'وظيفته بالإنجليزية'], half: true }, { name: 'role_ar', label: ['Their job, in Arabic', 'وظيفته بالعربية'], half: true }, { name: 'consent', label: ['The customer agreed in writing', 'وافق العميل كتابيًا'], type: 'switch' }, { name: 'published', label: ['Show it on the site', 'إظهارها على الموقع'], type: 'switch' }]}
                    columns={[{ key: 'company', label: ['Company', 'الشركة'] }, { key: 'person', label: ['Who said it', 'صاحب الكلام'] }, { key: 'published', label: ['State', 'الحالة'], render: (r) => <Badge tone={r.published ? 'good' : 'neutral'}>{r.published ? tr('On the site', 'على الموقع') : tr('Hidden', 'مخفية')}</Badge> }]}
                />
            </section>
        </div>
    );
}
