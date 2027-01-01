'use client';

import { Check } from '@components/Controls';
import axios from 'axios';
import { ListChecks, RefreshCw, Search } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { useOrganization } from '@hooks/useOrganization';
import { Link } from '@/lib/inertia';
import { BusinessData, Competitors, GooglePosts } from './places';
import { ScoreScene } from '@/scenes/growth';
import { Boost, Details, Gaps, google, LEVEL, LEVELS, PROFILE, Stars } from './google/parts';
import { Columns, Empty, Loading, post, Row, Section, useApi, useIsManager, useRun, useWords, Words } from './kit';
import { CHECKS, UrlForm } from './website';

const PARTS: [string, Words, string][] = [
    ['reviews', ['Reviews', 'التقييمات'], '/reputation-intelligence#reviews'], ['seo', ['Search (SEO)', 'محركات البحث'], '/website'], ['profile', ['Business Profile', 'الملف التجاري'], ''], ['local', ['Local search', 'البحث المحلي'], '/website'],
];

export default function Google() {
    const { tr, say, day, num, lang } = useWords();
    const manager = useIsManager();
    const { data, error, reload } = useApi<Row>('/api/google/score');
    const { busy, run, notice } = useRun();
    const org = useOrganization();
    const last = data?.history[0];
    // Shown at once; the server's answer follows.
    const [ticks, setTicks] = useState<Row>({});
    const tick = (key: string, on: boolean) => {
        const next = { ...data!.checklist, ...ticks, [key]: on };
        setTicks(next);
        void run('tick', () => axios.put('/api/google/checklist', next)).then((saved) => { if (!saved) setTicks({}); reload(); });
    };
    const plan = () => {
        const items = [...last.parts.profile.missing.map((k: string) => ({ key: `profile_${k}`, title: `${tr('Google profile', 'الملف التجاري')}: ${say(PROFILE[k])}` })), ...last.parts.failed.map((k: string) => ({ key: k, title: say(CHECKS[k].fix) }))];
        void run('plan', () => post('/api/google/tasks', { items })).then((r) => r && notice(r.created ? tr(`${r.created} tasks added to Time Management.`, `أُضيفت ${r.created} مهمة إلى إدارة الوقت.`) : tr('All of them are already tasks.', 'كلها مهام موجودة بالفعل.')));
    };
    return (
        <Section module="google-scoring" wide={['score']} tabs={[{ key: 'score', label: ['Score', 'الدرجة'] }, { key: 'tools', label: ['Posts and data', 'منشورات وبيانات'] }, { key: 'competitors', label: ['Competitors', 'المنافسون'] }]}>
            {(tab) => (tab === 'tools' ? <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2"><GooglePosts /><BusinessData name={org?.name ?? ''} /></div> : tab === 'competitors' ? <Competitors mine={last} /> : !data ? <Loading error={error} reload={reload} /> : (
                <div className="space-y-5">
                    <Panel title={tr('Measure now', 'قِس الآن')} sub={tr('Four parts, each with the weight you give it. A part without data counts as zero.', 'أربعة أجزاء، لكل جزء الوزن الذي تحدده. والجزء الذي بلا بيانات يُحسب صفرًا.')} action={<Button size="sm" variant="secondary" loading={busy === 'again'} disabled={busy !== null} onClick={() => void run('again', () => google('calculate_score')).then(reload)}><RefreshCw size={14} />{tr('Count again', 'احسب من جديد')}</Button>}>
                        <UrlForm initial={data.website ?? ''} submit={tr('Measure', 'قِس')} busy={busy === 'score'} onSubmit={(url) => void run('score', () => post('/api/google/score', { url, language: lang })).then(reload)} />
                    </Panel>
                    <ScoreScene
                        last={last} parts={PARTS} tasks={data.tasks} levels={{ names: LEVELS, tones: LEVEL }}
                        fixes={last ? [...last.parts.profile.missing.map((k: string) => ({ id: `profile-${k}`, title: say(PROFILE[k]) })), ...last.parts.failed.map((k: string) => ({ id: k, title: say(CHECKS[k].name) }))] : []}
                    >
                    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                        <div className="space-y-5 lg:col-span-2">
                            {!last ? <Empty icon={<Search size={20} />} text={tr('Tick what your Google profile has, add your Google reviews in Reputation Intelligence, then measure.', 'علّم على ما يتوفر في ملفك على جوجل، وأضف تقييمات جوجل في قسم ذكاء السمعة، ثم قِس.')} /> : (
                                <>
                                    <Panel>
                                        <div className="flex flex-wrap items-end justify-between gap-3">
                                            <p className="font-display text-5xl font-bold tabular-nums">{last.total}<span className="text-body-lg font-medium text-carbon-500"> / 100</span></p>
                                            {data.history[1] && <p className="text-body-sm text-carbon-600">{tr('Last time', 'المرة السابقة')}: <b className="tabular-nums">{data.history[1].total}</b> · {day(data.history[1].created_at)}{last.delta !== 0 && <> · <bdi dir="ltr" className={last.delta > 0 ? 'text-success' : 'text-error'}>{last.delta > 0 ? '+' : ''}{num(last.delta, 1)}</bdi></>}</p>}
                                        </div>
                                        <ul className="mt-6 space-y-4">
                                            {PARTS.map(([key, name, href]) => {
                                                const p = last.parts[key];
                                                return (
                                                    <li key={key}>
                                                        <div className="mb-1 flex justify-between gap-3 text-body-sm"><span>{href ? <Link href={href} className="underline underline-offset-4">{say(name)}</Link> : say(name)} <span className="text-carbon-500">· {p.weight}%</span></span><b className="tabular-nums">{p.score}</b></div>
                                                        <div className="h-2 rounded-e bg-carbon-100"><div className="h-2 rounded-e bg-carbon-700" style={{ width: `${p.score}%` }} /></div>
                                                        {key === 'reviews' && <p className="mt-1 text-xs text-carbon-500">{p.count ? tr(`${num(p.average, 1)} stars from ${p.count} reviews, ${p.replied}% answered`, `${num(p.average, 1)} نجوم من ${p.count} تقييم، وتم الرد على ${p.replied}%`) : tr('No Google reviews were added yet.', 'لم تُضف تقييمات من جوجل بعد.')}</p>}
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </Panel>
                                    {data.history.length > 1 && <Panel title={tr('Score over time', 'الدرجة عبر الوقت')}><Columns title={tr('Score over time', 'الدرجة عبر الوقت')} series={[tr('Score', 'الدرجة')]} rows={data.history.slice(0, 12).reverse().map((h: Row) => ({ name: day(h.created_at), values: [h.total] }))} format={(n) => num(n)} />{data.history.slice(0, 12).some((h: Row) => h.overall_score === null) && <p className="mt-3 text-xs text-carbon-500">{tr('The way of counting changed since the oldest of these scores.', 'تغيرت طريقة الحساب بعد أقدم هذه الدرجات.')}</p>}</Panel>}
                                    <Panel title={tr('Fix next', 'ما يجب إصلاحه')} action={(last.parts.profile.missing.length > 0 || last.parts.failed.length > 0) && <Button size="sm" variant="secondary" loading={busy === 'plan'} onClick={plan}><ListChecks size={14} />{tr('Make them tasks', 'تحويلها إلى مهام')}</Button>}>
                                        <ul className="list-disc space-y-2 ps-5 text-body-sm text-carbon-700">
                                            {last.parts.profile.missing.map((k: string) => <li key={k}>{tr('Google profile', 'الملف التجاري')}: {say(PROFILE[k])}</li>)}
                                            {last.parts.failed.map((k: string) => <li key={k}>{say(CHECKS[k].fix)}</li>)}
                                            {!last.parts.profile.missing.length && !last.parts.failed.length && <li>{tr('Nothing. Keep asking happy customers for reviews.', 'لا شيء. استمر في طلب التقييمات من عملائك السعداء.')}</li>}
                                        </ul>
                                    </Panel>
                                </>
                            )}
                            <div id="google-tasks" className="scroll-mt-20"><Boost tasks={data.tasks} reload={reload} /></div>
                        </div>
                        <div className="space-y-5">
                        <Panel title={tr('Your Google profile', 'ملفك على جوجل')} sub={tr('Tick what is true. Google shows this only to the owner, so it cannot be read for you.', 'علّم على ما هو صحيح. جوجل يعرض هذا للمالك فقط، فلا يمكن قراءته نيابة عنك.')}>
                            <ul className="space-y-3">
                                {[...data.items, ...data.extras].map((k: string) => <li key={k}><label className="flex items-start gap-2.5 text-body-sm"><Check type="checkbox" disabled={!manager || busy === 'tick'} checked={Boolean(ticks[k] ?? data.checklist[k])} onChange={(e) => tick(k, e.target.checked)} className="mt-0.5 shrink-0" /><span>{say(PROFILE[k])}{data.extras.includes(k) && <span className="text-carbon-500"> · {tr('not counted', 'لا يُحسب')}</span>}</span></label></li>)}
                            </ul>
                        </Panel>
                        {manager && <Details profile={data.profile} reload={reload} />}
                        <Gaps audit={data.audit} reload={reload} />
                        <Stars stars={data.stars} />
                        </div>
                    </div>
                    </ScoreScene>
                </div>
            ))}
        </Section>
    );
}
