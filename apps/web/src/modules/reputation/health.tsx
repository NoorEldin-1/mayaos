'use client';

import { Bell, Gauge, Lightbulb, ShieldAlert } from 'lucide-react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Badge, Bars, Loading, Option, Row, useApi, useIsManager, useRun, useWords } from '../kit';
import { LEVEL_TONE, LEVELS, reputation } from './parts';

const PARTS: readonly Option[] = [['overall', ['Overall', 'الإجمالي']], ['trust', ['Trust', 'الثقة']], ['satisfaction', ['Satisfaction', 'الرضا']], ['communication', ['Communication', 'التواصل']]];
const RISKS: readonly Option[] = [['low', ['Low crisis risk', 'خطر الأزمات منخفض']], ['medium', ['Medium crisis risk', 'خطر الأزمات متوسط']], ['high', ['High crisis risk', 'خطر الأزمات مرتفع']]];
const KINDS: readonly Option[] = [['crisis', ['Crisis', 'أزمة']], ['negative_spike', ['More negative feedback', 'زيادة في الآراء السلبية']], ['response_delay', ['Slow answers', 'تأخر الردود']], ['quality_drop', ['Quality', 'الجودة']], ['escalation_surge', ['Escalations', 'التصعيد']], ['positive_trend', ['Good news', 'أخبار جيدة']]];
const STATUSES: readonly Option[] = [['active', ['Open', 'مفتوح']], ['acknowledged', ['Seen', 'تمت رؤيته']], ['resolved', ['Solved', 'تم الحل']], ['dismissed', ['Dismissed', 'تم التجاهل']]];

function List({ title, items }: { title: string; items: string[] }) {
    if (!items?.length) return null;
    return <div className="min-w-0"><h3 className="text-xs font-semibold text-carbon-600">{title}</h3><ul className="mt-1.5 list-disc space-y-1 ps-5 text-body-sm text-carbon-700">{items.map((x, i) => <li key={i} dir="auto">{x}</li>)}</ul></div>;
}

/** The score, what needs attention, and what to do about it. */
export default function Health() {
    const { tr, num, label, moment, lang } = useWords();
    const manager = useIsManager();
    const { data, error, reload } = useApi<Row>(`/api/reputation/desk?language=${lang}`);
    const { busy, run, notice } = useRun();
    if (!data) return <Loading error={error} reload={reload} />;
    const { calculate_score: score, generate_recommendations: advice, detect_crises: checked } = data.recent as Record<string, Row | undefined>;
    const ask = (action: string, done: (r: Row) => string) =>
        void run(action, () => reputation(action, { language: lang })).then((r) => {
            if (!r) return;
            if (r.ai_failure) notice(tr('The AI did not answer. Try again in a minute.', 'لم يرد الذكاء الاصطناعي. حاول مرة أخرى بعد دقيقة.'), false);
            else notice(done(r));
            reload();
        });
    const set = (id: string, status: string) => void run(id + status, () => reputation('update_alert', { alert_id: id, status }), tr('Saved.', 'تم الحفظ.')).then((r) => r && reload());
    const { mentions, support } = data.overview;
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <Panel
                title={tr('Reputation score', 'درجة السمعة')} sub={data.parts.length ? tr(`Worked out ${moment(data.parts[0].at)}`, `حُسبت ${moment(data.parts[0].at)}`) : tr('Out of 100', 'من 100')}
                action={manager && <Button size="sm" variant="secondary" loading={busy === 'calculate_score'} onClick={() => ask('calculate_score', (r) => (r.cached ? tr('Still up to date. It is worked out once an hour at most.', 'ما زالت محدثة. تُحسب مرة كل ساعة على الأكثر.') : tr('The score is ready.', 'الدرجة جاهزة.')))}><Gauge size={15} />{tr('Work out', 'احسب')}</Button>}
            >
                {data.parts.length ? (
                    <div className="space-y-5">
                        <Bars of={100} empty="" rows={data.parts.map((p: Row) => ({ name: label(PARTS, p.type), value: p.score, text: `${num(p.score)}${p.delta ? ` (${p.delta > 0 ? '+' : '−'}${num(Math.abs(p.delta))})` : ''}` }))} />
                        {score && <div className="space-y-4 border-t border-carbon-100 pt-4"><Badge tone={LEVEL_TONE[score.crisis_risk]}>{label(RISKS, score.crisis_risk)}</Badge>{score.summary && <p dir="auto" className="text-pretty text-body-sm leading-6 text-carbon-700">{score.summary}</p>}<div className="grid grid-cols-1 gap-4 sm:grid-cols-2"><List title={tr('Strong', 'نقاط القوة')} items={score.top_strengths} /><List title={tr('Weak', 'نقاط الضعف')} items={score.top_weaknesses} /></div></div>}
                    </div>
                ) : <p className="text-body-sm text-carbon-500">{mentions.read ? tr(`From the mood of ${num(mentions.read)} opinions alone it would be ${num(mentions.weighted_score)}. The full score also looks at support and communication.`, `من مزاج ${num(mentions.read)} رأي فقط تكون الدرجة ${num(mentions.weighted_score)}. الدرجة الكاملة تنظر أيضًا إلى الدعم والتواصل.`) : tr('No score yet. Read some feedback first.', 'لا توجد درجة بعد. اقرأ بعض الآراء أولًا.')}</p>}
                <dl className="mt-5 grid grid-cols-3 gap-3 border-t border-carbon-100 pt-4 text-body-sm">
                    {[[tr('Waiting for a reply', 'بانتظار رد'), num(mentions.pending_responses)], [tr('Open tickets', 'تذاكر مفتوحة'), num(support.open_tickets)], [tr('Support rating', 'تقييم الدعم'), support.csat_avg === null ? '—' : `${num(support.csat_avg)}/5`]].map(([name, value]) => <div key={name}><dt className="text-xs text-carbon-500">{name}</dt><dd className="mt-0.5 font-semibold tabular-nums">{value}</dd></div>)}
                </dl>
            </Panel>
            <Panel
                title={tr('Alerts', 'التنبيهات')}
                action={manager && <Button size="sm" variant="secondary" loading={busy === 'detect_crises'} onClick={() => ask('detect_crises', (r) => (r.alerts_raised ? tr(`${num(r.alerts_raised)} new alerts.`, `${num(r.alerts_raised)} تنبيه جديد.`) : tr('Nothing new to worry about.', 'لا يوجد ما يدعو للقلق.')))}><ShieldAlert size={15} />{tr('Check now', 'افحص الآن')}</Button>}
            >
                {checked?.summary && <p dir="auto" className="mb-4 text-body-sm text-carbon-700">{checked.summary}</p>}
                {!data.alerts.length ? <p className="text-body-sm text-carbon-500">{tr('No open alerts.', 'لا توجد تنبيهات مفتوحة.')}</p> : (
                    <ul className="divide-y divide-carbon-100">
                        {data.alerts.map((a: Row) => (
                            <li key={a.id} className="py-3 first:pt-0 last:pb-0">
                                <div className="flex flex-wrap items-center gap-2"><Badge tone={LEVEL_TONE[a.severity]}>{label(LEVELS, a.severity)}</Badge><span className="text-xs text-carbon-500">{label(KINDS, a.alert_type)} · {moment(a.created_at)}</span>{a.status === 'acknowledged' && <Badge>{label(STATUSES, a.status)}</Badge>}</div>
                                <p dir="auto" className="mt-1.5 text-body-sm font-medium">{a.title === 'Negative feedback rose sharply this week' ? tr(a.title, 'ارتفعت الآراء السلبية بشدة هذا الأسبوع') : a.title}</p>
                                {a.description && <p dir="auto" className="mt-1 text-body-sm text-carbon-600">{a.description}</p>}
                                {manager && <div className="mt-2 flex flex-wrap gap-2">
                                    {a.status === 'active' && <Button size="sm" variant="ghost" loading={busy === `${a.id}acknowledged`} onClick={() => set(a.id, 'acknowledged')}>{tr('I saw it', 'رأيته')}</Button>}
                                    <Button size="sm" variant="ghost" loading={busy === `${a.id}resolved`} onClick={() => set(a.id, 'resolved')}>{tr('Solved', 'تم الحل')}</Button>
                                    <Button size="sm" variant="ghost" loading={busy === `${a.id}dismissed`} onClick={() => set(a.id, 'dismissed')}>{tr('Dismiss', 'تجاهل')}</Button>
                                </div>}
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>
            <Panel
                title={tr('Recommendations', 'التوصيات')} className="lg:col-span-2"
                action={manager && <Button size="sm" variant="secondary" loading={busy === 'generate_recommendations'} onClick={() => ask('generate_recommendations', () => tr('The recommendations are ready.', 'التوصيات جاهزة.'))}><Lightbulb size={15} />{tr('Recommend', 'اقترح')}</Button>}
            >
                {!advice ? <p className="text-body-sm text-carbon-500">{tr('What to do about the score, from the feedback and the support work.', 'ما يجب فعله لتحسين الدرجة، من الآراء وعمل الدعم.')}</p> : (
                    <div className="space-y-4">
                        {advice.executive_summary && <p dir="auto" className="text-pretty text-body-sm text-carbon-700">{advice.executive_summary}</p>}
                        <ol className="divide-y divide-carbon-100">
                            {advice.recommendations.map((r: Row, i: number) => (
                                <li key={i} className="py-3 first:pt-0 last:pb-0">
                                    <div className="flex flex-wrap items-center gap-2"><b dir="auto" className="min-w-0 text-body-sm">{r.title}</b><Badge tone={LEVEL_TONE[r.priority]}>{tr('Priority', 'الأولوية')}: {label(LEVELS, r.priority)}</Badge><Badge>{tr('Effort', 'الجهد')}: {label(LEVELS, r.effort)}</Badge></div>
                                    {r.description && <p dir="auto" className="mt-1 text-body-sm text-carbon-600">{r.description}</p>}
                                    {r.expected_impact && <p dir="auto" className="mt-1 text-xs text-carbon-500">{r.expected_impact}</p>}
                                </li>
                            ))}
                        </ol>
                    </div>
                )}
            </Panel>
            <Panel title={tr('Timeline', 'الخط الزمني')} className="lg:col-span-2">
                {!data.timeline.length ? <p className="text-body-sm text-carbon-500">{tr('Scores and alerts are listed here as they come.', 'تظهر هنا الدرجات والتنبيهات فور حدوثها.')}</p> : (
                    <ul className="space-y-3 text-body-sm">
                        {data.timeline.map((e: Row, i: number) => (
                            <li key={i} className="flex items-start gap-3">
                                {e.kind === 'alert' ? <Bell size={15} className="mt-0.5 shrink-0 text-carbon-500" aria-hidden /> : <Gauge size={15} className="mt-0.5 shrink-0 text-carbon-500" aria-hidden />}
                                <span className="min-w-0 flex-1" dir="auto">{e.kind === 'alert' ? `${label(KINDS, e.type)} · ${label(STATUSES, e.status)}` : `${label(PARTS, e.type)}: ${num(e.value)}${e.delta ? ` (${e.delta > 0 ? '+' : '−'}${num(Math.abs(e.delta))})` : ''}`}</span>
                                <span className="shrink-0 text-xs text-carbon-500">{moment(e.at)}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>
        </div>
    );
}
