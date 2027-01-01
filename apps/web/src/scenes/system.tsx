'use client';

/** The machine room: automations as chains, their runs on the line of time, and the connections around the workspace. */
import { ArrowRight, ChevronsRight, Play } from 'lucide-react';
import { ReactNode, useRef } from 'react';
import Loops from '@components/Brand/Loops';
import { Details, type Item, LINE, Ribbon, type Span, Stage, State, type Tone, usePicked, useSize } from '@components/Scene';
import { cn } from '@/lib/utils';
import { Option, Row, useWords } from '@/modules/kit';

const MOST = 8;

/** Every automation as what it is: something happens, then one step after another. */
export function ChainScene({ rows, nameOf, startOf, onOpen, children }: { rows: Row[]; nameOf: (type: string) => string; startOf: (trigger: string) => string; onOpen?: (row: Row) => void; children: ReactNode }) {
    const { tr, num } = useWords();
    const items: Item[] = rows.map((a) => ({
        id: a.id, title: a.name, status: a.active ? tr('Working', 'تعمل') : tr('Stopped', 'متوقفة'), tone: a.failed > 0 && a.active ? 'warn' : a.active ? 'good' : 'neutral',
        facts: [[tr('Starts when', 'تبدأ عندما'), startOf(a.trigger)], [tr('Steps', 'الخطوات'), num(a.steps.length)], [tr('Finished', 'اكتملت'), num(a.done)], [tr('Did not work', 'لم تنجح'), a.failed ? num(a.failed) : null]],
        onOpen: onOpen && (() => onOpen(a)), open: tr('Open it', 'فتحها'),
    }));
    const [item, pick] = usePicked(items);
    const chosen = rows.find((a) => a.id === item?.id);
    const chip = 'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium';
    return (
        <Stage
            id="automations" label={tr('each automation from its start to its last step', 'كل أتمتة من بدايتها إلى آخر خطوة')} list={children} empty={rows.length ? undefined : <></>}
            scene={(
                <div className="space-y-2.5">
                    {rows.slice(0, MOST).map((a, k) => (
                        <button key={a.id} type="button" aria-pressed={a.id === item?.id} aria-label={[items[k].title, items[k].status].join(', ')} onClick={() => pick(a as { id: string })} className={cn('block w-full rounded-3xl border p-3.5 text-start transition-colors', a.id === item?.id ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-glass hover:border-carbon-300')}>
                            <span className="mb-2.5 flex items-baseline justify-between gap-3"><span dir="auto" className="min-w-0 truncate text-body-sm font-semibold text-carbon-900">{a.name}</span><span className="shrink-0 text-xs"><State tone={items[k].tone}>{items[k].status}</State></span></span>
                            <span className="flex flex-wrap items-center gap-1.5">
                                <span className={cn(chip, 'bg-card text-carbon-900')} style={{ borderColor: LINE[3] }}><Play size={12} aria-hidden className="shrink-0 text-warning" /><span className="truncate">{startOf(a.trigger)}</span></span>
                                {a.steps.slice(0, 6).map((s: Row, i: number) => (
                                    <span key={i} className="inline-flex min-w-0 max-w-full items-center gap-1.5">
                                        <ArrowRight size={13} aria-hidden className="shrink-0 rtl:-scale-x-100" style={{ color: LINE[i % 3] }} />
                                        <span className={cn(chip, 'border-carbon-200 bg-card text-carbon-800')}><span className="truncate">{nameOf(s.type)}</span></span>
                                    </span>
                                ))}
                                {a.steps.length > 6 && <span className="inline-flex items-center gap-1 text-xs text-carbon-500"><ChevronsRight size={13} aria-hidden className="rtl:-scale-x-100" />{tr(`${num(a.steps.length - 6)} more`, `و${num(a.steps.length - 6)} أخرى`)}</span>}
                            </span>
                        </button>
                    ))}
                    {rows.length > MOST && <p className="text-xs text-carbon-500">{tr(`${num(rows.length - MOST)} more in the list below`, `و${num(rows.length - MOST)} أخرى في القائمة بالأسفل`)}</p>}
                </div>
            )}
            panel={(
                <Details item={item} eyebrow={tr('Automation', 'الأتمتة')}>
                    {chosen && chosen.steps.length > 0 && <div className="space-y-1.5 text-body-sm">{chosen.steps.map((s: Row, i: number) => <p key={i} className="flex items-center gap-2 text-carbon-700"><span className="grid size-5 shrink-0 place-items-center rounded-full bg-carbon-100 text-xs font-semibold tabular-nums">{i + 1}</span><span className="min-w-0">{nameOf(s.type)}</span></p>)}</div>}
                </Details>
            )}
        />
    );
}

/** The runs on the line of time, a row for each automation. */
export function RunScene({ runs, states, tones, startedBy, children }: { runs: Row[]; states: readonly Option[]; tones: Record<string, Tone>; startedBy: readonly Option[]; children: ReactNode }) {
    const { tr, label, moment, clock, num, lang } = useWords();
    const now = Date.now();
    const first = Math.min(...runs.map((r) => Date.parse(r.created_at)), now - 3_600_000);
    const to = now + (now - first) * 0.06;
    const names = [...new Set(runs.map((r) => r.name ?? ''))];
    const spans: (Span & { of: string })[] = runs.map((r) => ({
        id: r.id, of: r.name ?? '', title: label(startedBy, r.started_by), when: clock(r.created_at), status: label(states, r.status), tone: tones[r.status], from: Date.parse(r.created_at),
        facts: [[tr('Automation', 'الأتمتة'), r.name], [tr('Began', 'بدأت'), moment(r.created_at)], [tr('Steps done', 'خطوات تمت'), num(r.log.length)]], open: tr('Show its steps', 'عرض خطواتها'),
        onOpen: () => { const el = document.getElementById(`run-${r.id}`) as HTMLDetailsElement | null; if (el) { el.open = true; el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } },
    }));
    const [item, pick] = usePicked(spans);
    const short = now - first < 2 * 86_400_000;
    const mark = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', short ? { hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short' });
    return (
        <Stage
            id="runs" label={tr('what ran, and when', 'ما الذي عمل ومتى')} list={children}
            scene={(
                <>
                    <Ribbon
                        from={first} to={to} now={now} picked={item?.id} onPick={pick} none="" marks={Array.from({ length: 5 }, (_, i) => first + ((now - first) * i) / 5).map((at) => ({ at, text: mark.format(at) }))}
                        rows={names.slice(0, MOST).map((name) => { const mine = spans.filter((s) => s.of === name); return { id: name || '-', title: name || tr('Deleted automation', 'أتمتة محذوفة'), note: tr(mine.length === 1 ? '1 run' : `${num(mine.length)} runs`, `العمليات: ${num(mine.length)}`), items: mine }; })}
                    />
                    {names.length > MOST && <p className="mt-2 text-xs text-carbon-500">{tr(`${num(names.length - MOST)} more automations in the list below`, `و${num(names.length - MOST)} أخرى في القائمة بالأسفل`)}</p>}
                </>
            )}
            panel={<Details item={item} eyebrow={tr('Run', 'العملية')} />}
        />
    );
}

/** What is connected turns close to the middle; what could be connected turns further out. */
export function OrbitScene({ near, far, core, children }: { near: Item[]; far: Item[]; core: string; children: ReactNode }) {
    const { tr, num } = useWords();
    const box = useRef<HTMLDivElement>(null);
    const { w } = useSize(box);
    const [item, pick] = usePicked([...near, ...far]);
    const rings = [{ items: near.slice(0, 8), rx: 25, ry: 27, size: near.length }, { items: far.slice(0, 16), rx: 43, ry: 43, size: far.length }];
    const left = near.length + far.length - rings[0].items.length - rings[1].items.length;
    const face = (i: Item, ring: number, k: number) => (
        <>
            <span aria-hidden className={cn('grid size-9 shrink-0 place-items-center overflow-hidden rounded-full border-2 text-xs font-bold', ring ? 'border-carbon-300 bg-card text-carbon-600' : 'bg-card text-carbon-900')} style={ring ? undefined : { borderColor: i.tone === 'bad' || i.tone === 'warn' ? LINE[3] : LINE[k % 3] }}>{i.image ? <img src={i.image} alt="" className="size-full object-cover" /> : [...i.title][0]?.toUpperCase()}</span>
            <span className="min-w-0 max-w-full"><span dir="auto" className="block truncate text-xs font-semibold text-carbon-900">{i.title}</span>{i.status && <span className="block text-xs leading-tight"><State tone={i.tone}>{i.status}</State></span>}</span>
        </>
    );
    const look = (i: Item) => cn('rounded-2xl border transition-colors', i.id === item?.id ? 'border-blaze-400 bg-carbon-100' : 'border-transparent hover:border-carbon-300 hover:bg-card');
    return (
        <Stage
            id="integrations" label={tr('what is connected to the workspace', 'ما هو مربوط بمساحة العمل')} list={children} empty={near.length + far.length ? undefined : <></>}
            scene={(
                <div ref={box}>
                    {w > 0 && w < 760 ? (
                        <div className="space-y-4">
                            {rings.map((r, ring) => r.items.length > 0 && (
                                <div key={ring}>
                                    <p className="mb-1.5 text-xs font-semibold text-carbon-500">{ring ? tr('Ready for you', 'جاهزة لك') : tr('Around you now', 'حولك الآن')}</p>
                                    <div className="grid grid-cols-2 gap-1.5">{r.items.map((i, k) => <button key={i.id} type="button" aria-pressed={i.id === item?.id} onClick={() => pick(i)} className={cn(look(i), 'flex min-h-12 min-w-0 items-center gap-2 border-carbon-200 bg-card px-2.5 py-2 text-start')}>{face(i, ring, k)}</button>)}</div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="relative h-[600px]">
                            <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full">
                                {rings.map((r, ring) => <ellipse key={ring} cx={50} cy={50} rx={r.rx} ry={r.ry} fill="none" stroke="rgb(var(--carbon-300))" strokeWidth={1} strokeDasharray={ring ? '3 5' : undefined} vectorEffect="non-scaling-stroke" />)}
                                {rings[0].items.map((i, k, all) => { const a = ((k / all.length) * 2 - 0.5) * Math.PI; return <line key={i.id} x1={50} y1={50} x2={50 + 25 * Math.cos(a)} y2={50 + 27 * Math.sin(a)} stroke={LINE[k % 3]} strokeWidth={i.id === item?.id ? 3 : 1.5} vectorEffect="non-scaling-stroke" />; })}
                            </svg>
                            <div className="absolute inset-0 m-auto grid size-36 place-items-center rounded-full bg-carbon-50 text-center"><span className="absolute inset-0"><Loops size="100%" thin spin lit={near.length ? 3 : 1} /></span><span className="relative"><span className="block font-display text-3xl font-semibold tabular-nums text-carbon-900">{num(near.length)}</span><span className="block text-xs text-carbon-500">{core}</span></span></div>
                            {rings.map((r, ring) => r.items.map((i, k) => {
                                const a = ((k / r.items.length) * 2 - 0.5 + (ring ? 1 / Math.max(r.items.length, 1) : 0)) * Math.PI;
                                return <button key={i.id} type="button" aria-pressed={i.id === item?.id} onClick={() => pick(i)} className={cn(look(i), 'absolute flex w-[112px] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 bg-carbon-50 p-1.5 text-center')} style={{ left: `${50 + r.rx * Math.cos(a)}%`, top: `${50 + r.ry * Math.sin(a)}%` }}>{face(i, ring, k)}</button>;
                            }))}
                        </div>
                    )}
                    {left > 0 && <p className="mt-2 text-center text-xs text-carbon-500">{tr(`${num(left)} more in the list below`, `و${num(left)} أخرى في القائمة بالأسفل`)}</p>}
                </div>
            )}
            panel={<Details item={item} eyebrow={item && near.includes(item) ? tr('Connected account', 'حساب مربوط') : tr('Can be connected', 'يمكن ربطه')} />}
        />
    );
}
