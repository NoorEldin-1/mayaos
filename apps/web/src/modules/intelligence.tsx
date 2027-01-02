'use client';

/** Four questions a salesperson asks every morning. The lists are counted here; the AI is asked only on a press. */
import { Select } from '@components/Controls';
import { Sparkles } from 'lucide-react';
import { ReactNode, useState } from 'react';
import Button from '@components/UI/Button';
import Tabs from '@components/UI/Tabs';
import { cn } from '@/lib/utils';
import { sales } from './customer';
import { Badge, inputClass, Loading, Row, Tone, useApi, useRun, useWords, Words } from './kit';
import { aiNote, CopyText, TONE } from './leads';
import { chanceOf, HEAT, isClosed, isoDays, LEAD_STATUS } from './shared';

const NEXT: Record<string, Words> = { new: ['Reach out today', 'تواصل معه اليوم'], contacted: ['Send a proposal', 'أرسل له عرضًا'], qualified: ['Convert to a deal', 'حوّله إلى صفقة'] };
const SOON = 14;
/** Which deal to push first, and why. */
const priority = (deal: Row, left: number | null): [Words, Tone] => {
    const chance = chanceOf(deal);
    if (left !== null && left <= SOON && chance >= 0.6) return [['Closing soon', 'تُغلق قريبًا'], 'good'];
    if (chance < 0.5) return [['At risk', 'معرّضة للخسارة'], 'bad'];
    return deal.value >= 20_000 ? [['High value', 'قيمة عالية'], 'info'] : [['On track', 'تسير جيدًا'], 'neutral'];
};
const Title = ({ children }: { children: ReactNode }) => <h3 className="text-xs font-semibold text-carbon-500">{children}</h3>;
const List = ({ items }: { items: ReactNode[] }) => <ul dir="auto" className="list-disc space-y-1 ps-5 text-body-sm text-carbon-700">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;

export function Intelligence({ currency, onChanged }: { currency: string; onChanged: () => void }) {
    const { tr, say, label, money, num, lang } = useWords();
    const { busy, run } = useRun();
    const [tab, setTab] = useState<'leads' | 'deals' | 'pipeline' | 'outreach'>('leads');
    const leads = useApi<Row>('/api/records/leads?all=1');
    const deals = useApi<Row>('/api/records/deals?all=1');
    const team = useApi<Row>('/api/team');
    const [lead, setLead] = useState('');
    const [deal, setDeal] = useState('');
    const [scored, setScored] = useState<Row | null>(null);
    const [chance, setChance] = useState<Row | null>(null);
    const [insight, setInsight] = useState<Row | null>(null);
    const [draft, setDraft] = useState<Row | null>(null);
    if (!leads.data || !deals.data) return <Loading error={leads.error ?? deals.error} />;
    const people: Row[] = leads.data.data.filter((l: Row) => !['converted', 'won', 'lost'].includes(l.lead_status));
    const open: Row[] = deals.data.data.filter((d: Row) => !isClosed(d)).sort((a: Row, b: Row) => b.value * chanceOf(b) - a.value * chanceOf(a));
    const person = people.find((l) => l.id === lead) ?? people[0];
    const chosen = open.find((d) => d.id === deal) ?? open[0];
    const weighted = (rows: Row[]) => rows.reduce((s, d) => s + d.value * chanceOf(d), 0);
    const total = open.reduce((s, d) => s + d.value, 0);
    const owners = new Map<string, number>();
    for (const d of open) if (d.owner_id) owners.set(d.owner_id, (owners.get(d.owner_id) ?? 0) + d.value * chanceOf(d));
    const [top] = [...owners].sort((a, b) => b[1] - a[1]);
    const owner = top && team.data?.members.find((m: Row) => m.user.id === top[0])?.user.name;
    const soon = open.filter((d) => { const left = isoDays(d.expected_close); return left !== null && left <= SOON; }).length;
    const risky = open.filter((d) => chanceOf(d) < 0.5).length;
    const qualified = leads.data.data.filter((l: Row) => l.lead_status === 'qualified').length;
    const again = () => { leads.reload(); deals.reload(); onChanged(); };
    const askLead = () => run('ai', () => sales('qualify_lead', { lead_id: person.id, force_rescore: scored?.lead_id === person.id, language: lang })).then((r) => { if (r) { setScored(r); again(); } });
    const askDeal = () => run('ai', () => sales('auto_score_deal', { deal_id: chosen.id, language: lang })).then((r) => { if (r) { setChance(r); again(); } });
    const askAll = () => run('ai', () => sales('generate_insights', { language: lang })).then((r) => { if (r) setInsight(r); });
    const write = () => run('ai', () => sales('generate_message', { customer_name: person.name, product: person.company ?? '', context: `Company: ${person.company ?? ''} · Industry: ${person.industry ?? ''} · Source: ${person.source} · Status: ${person.lead_status}`, type: person.lead_status === 'new' ? 'initial' : 'follow_up', language: lang })).then((r) => { if (r) setDraft({ ...r, lead_id: person.id }); });
    /** A plain message to start from when the AI is away. */
    const plain = (p: Row): string => {
        const name = String(p.name).replace(/^(Dr|Mr|Ms|Mrs)\.\s+/i, '').split(' ')[0];
        const start = p.lead_status === 'new' ? tr(`Hello ${name}, thank you for your interest in what we do.`, `أهلًا ${name}، شكرًا لاهتمامك بما نقدمه.`) : p.lead_status === 'contacted' ? tr(`Hello ${name}, I am writing to follow up on our last conversation.`, `أهلًا ${name}، أتابع معك حديثنا الأخير.`) : tr(`Hello ${name}, it was good to talk. I would like to send you an offer made for you.`, `أهلًا ${name}، سعدت بحديثنا، وأود أن أرسل لك عرضًا مناسبًا لك.`);
        return `${start}\n\n${p.lead_status === 'qualified' ? tr('May I send it today?', 'هل يناسبك أن أرسله اليوم؟') : tr('Do you have 15 minutes for a call this week?', 'هل لديك 15 دقيقة لمكالمة هذا الأسبوع؟')}`;
    };
    const failed = (r: Row | null) => r?.ai_failure && <p role="alert" className="rounded-lg bg-warning-bg px-3 py-2 text-body-sm text-warning">{aiNote(tr, r)}</p>;
    const select = cn(inputClass, 'h-10');
    const pickPerson = <Select aria-label={tr('Lead', 'العميل المحتمل')} value={person?.id ?? ''} onChange={(e) => setLead(e.target.value)} className={select}>{people.map((l) => <option key={l.id} value={l.id}>{l.name}{l.company ? ` · ${l.company}` : ''} ({num(l.score ?? 0)})</option>)}</Select>;
    const none = (text: string) => <p className="py-6 text-center text-body-sm text-carbon-500">{text}</p>;
    const line = 'flex items-center justify-between gap-3 py-2.5 text-body-sm';
    return (
        <div>
            <Tabs tabs={[{ key: 'leads', label: tr('Hot leads', 'الأكثر اهتمامًا') }, { key: 'deals', label: tr('Deals to close', 'صفقات للإغلاق') }, { key: 'pipeline', label: tr('Overall', 'الصورة العامة') }, { key: 'outreach', label: tr('Write a message', 'كتابة رسالة') }] as const} active={tab} onChange={setTab} ariaLabel={tr('Sales intelligence', 'ذكاء المبيعات')} />
            {tab === 'leads' && (!person ? none(tr('Add your first lead to see who to call.', 'أضف أول عميل محتمل لتعرف بمن تتصل.')) : (
                <div className="space-y-5">
                    <div><Title>{tr('Highest score first', 'الأعلى تقييمًا أولًا')}</Title><ul className="divide-y divide-carbon-100">{people.slice(0, 5).map((l) => <li key={l.id} className={line}><span dir="auto" className="min-w-0 [overflow-wrap:anywhere]"><b className="font-medium text-carbon-900">{l.name}</b><span className="block text-xs text-carbon-500">{say(NEXT[l.lead_status] ?? ['Follow up', 'تابع معه'])}</span></span><span className="inline-flex shrink-0 items-center gap-2 tabular-nums">{num(l.score ?? 0)}{l.classification && <Badge tone={TONE[l.classification]}>{label(HEAT, l.classification)}</Badge>}</span></li>)}</ul></div>
                    <div className="space-y-3 border-t border-carbon-100 pt-4">
                        <Title>{tr('Ask the AI about one of them', 'اسأل الذكاء الاصطناعي عن أحدهم')}</Title>
                        {pickPerson}
                        <Button variant="secondary" loading={busy === 'ai'} onClick={() => void askLead()}><Sparkles size={16} />{scored?.lead_id === person.id ? tr('Score again', 'إعادة التقييم') : tr('Score with AI', 'تقييم بالذكاء الاصطناعي')}</Button>
                        {scored?.lead_id === person.id && <div className="space-y-2">{failed(scored)}<p className="text-body font-bold tabular-nums">{num(scored!.score)} / 100 {scored!.classification && <Badge tone={TONE[scored!.classification]}>{label(HEAT, scored!.classification)}</Badge>}</p>{!scored!.ai_failure && <p dir="auto" className="text-body-sm text-carbon-700">{scored!.reasoning}</p>}{scored!.next_steps?.length > 0 && <List items={scored!.next_steps} />}</div>}
                    </div>
                </div>
            ))}
            {tab === 'deals' && (!chosen ? none(tr('No open deals yet.', 'لا توجد صفقات مفتوحة بعد.')) : (
                <div className="space-y-5">
                    <div><Title>{tr('By expected value', 'حسب القيمة المتوقعة')}</Title><ul className="divide-y divide-carbon-100">{open.slice(0, 5).map((d) => { const left = isoDays(d.expected_close); const [words, tone] = priority(d, left); return <li key={d.id} className={line}><span dir="auto" className="min-w-0 [overflow-wrap:anywhere]"><b className="font-medium text-carbon-900">{d.title}</b><span className="block text-xs tabular-nums text-carbon-500">{money(d.value, currency)} · {Math.round(chanceOf(d) * 100)}%{left !== null && ` · ${left < 0 ? tr('past its date', 'فات موعدها') : tr(`${left} days left`, `باقي ${left} يوم`)}`}</span></span><Badge tone={tone}>{say(words)}</Badge></li>; })}</ul></div>
                    <div className="space-y-3 border-t border-carbon-100 pt-4">
                        <Title>{tr('Chance of winning, by the AI', 'احتمال الفوز بتقدير الذكاء الاصطناعي')}</Title>
                        <Select aria-label={tr('Deal', 'الصفقة')} value={chosen.id} onChange={(e) => setDeal(e.target.value)} className={select}>{open.map((d) => <option key={d.id} value={d.id}>{d.title} ({Math.round(chanceOf(d) * 100)}%)</option>)}</Select>
                        <Button variant="secondary" loading={busy === 'ai'} onClick={() => void askDeal()}><Sparkles size={16} />{chance?.deal_id === chosen.id ? tr('Score again', 'إعادة التقييم') : tr('Score with AI', 'تقييم بالذكاء الاصطناعي')}</Button>
                        {chance?.deal_id === chosen.id && <div className="space-y-2">{failed(chance)}<p className="text-body font-bold tabular-nums">{Math.round(chance!.win_probability * 100)}%</p>{chance!.recommended_action && <p dir="auto" className="text-body-sm text-carbon-700">{chance!.recommended_action}</p>}{chance!.risk_factors?.length > 0 && <List items={chance!.risk_factors} />}</div>}
                    </div>
                </div>
            ))}
            {tab === 'pipeline' && (
                <div className="space-y-5">
                    <dl className="grid grid-cols-2 gap-4 text-body-sm">
                        {([[tr('Open deals', 'صفقات مفتوحة'), money(total, currency)], [tr('Expected', 'المتوقع'), money(weighted(open), currency)], [tr('Average deal', 'متوسط الصفقة'), money(open.length ? total / open.length : 0, currency)], [tr('Qualified leads', 'المؤهلون'), `${leads.data.data.length ? Math.round((qualified / leads.data.data.length) * 100) : 0}%`]] as const).map(([k, v]) => <div key={k}><dt className="text-carbon-500">{k}</dt><dd className="mt-0.5 font-semibold tabular-nums text-carbon-900 [overflow-wrap:anywhere]">{v}</dd></div>)}
                    </dl>
                    <div className="space-y-2"><Title>{tr('What to watch', 'ما يحتاج انتباهك')}</Title><List items={[tr(`Closing within 14 days: ${soon}`, `تُغلق خلال 14 يومًا: ${soon}`), tr(`Below a 50% chance: ${risky}`, `احتمالها أقل من 50%: ${risky}`), ...(owner ? [tr(`${owner} carries the most: ${money(top[1], currency)} expected`, `الأكثر توقعًا عند ${owner}: ${money(top[1], currency)}`)] : [])]} /></div>
                    <div className="space-y-3 border-t border-carbon-100 pt-4">
                        {insight && <>{failed(insight)}{insight.summary && <p dir="auto" className="text-body-sm text-carbon-800">{insight.summary}</p>}{insight.insights.length > 0 && <List items={insight.insights} />}{insight.recommendations.length > 0 && <><Title>{tr('What the AI suggests', 'ما يقترحه الذكاء الاصطناعي')}</Title><List items={insight.recommendations} /></>}</>}
                        <Button variant="secondary" loading={busy === 'ai'} onClick={() => void askAll()}><Sparkles size={16} />{insight ? tr('Read them again', 'قراءة جديدة') : tr('Let the AI read the numbers', 'دع الذكاء الاصطناعي يقرأ الأرقام')}</Button>
                    </div>
                </div>
            )}
            {tab === 'outreach' && (!person ? none(tr('Add a lead to write to.', 'أضف عميلًا محتملًا لتكتب له.')) : (
                <div className="space-y-3">
                    {pickPerson}
                    <Button variant="secondary" loading={busy === 'ai'} onClick={() => void write()}><Sparkles size={16} />{draft?.lead_id === person.id ? tr('Write another', 'كتابة رسالة أخرى') : tr('Write the message', 'كتابة الرسالة')}</Button>
                    {draft?.lead_id === person.id && (
                        <div className="space-y-2">
                            {failed(draft)}
                            {(draft!.ai_failure || !draft!.message) && <Title>{tr('A plain message to start from', 'رسالة بسيطة تبدأ منها')}</Title>}
                            <div className="rounded-lg border border-carbon-200 p-3">
                                {draft!.subject && <p dir="auto" className="mb-1 text-body-sm font-medium text-carbon-900">{draft!.subject}</p>}
                                <p dir="auto" className="whitespace-pre-wrap text-body-sm text-carbon-700">{draft!.message || plain(person)}</p>
                                <CopyText text={draft!.message || plain(person)} />
                            </div>
                            <p className="text-xs text-carbon-500">{label(LEAD_STATUS, person.lead_status)} · {tr('Read it before you send it.', 'راجعها قبل الإرسال.')}</p>
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
}
