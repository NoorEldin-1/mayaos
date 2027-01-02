'use client';

import { Bot, Check, Headset, type LucideIcon, Megaphone, MessageCircle, Package, Pause, Play, TrendingUp, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { LINE } from '@components/Scene';
import { cn } from '@/lib/utils';
import { useWords, type Words } from '@/modules/kit';
import Loops from './Loops';

/** Around the core, in the order they take their turn. `to` is the section that the finished work lands in. */
const PLACES: { id: string; name: Words; icon: LucideIcon; x: number; y: number; to: number; comes: Words; done: Words }[] = [
    { id: 'inbox', name: ['Inbox', 'الرسائل'], icon: MessageCircle, x: -132, y: -104, to: 3, comes: ['A customer asks where the order is', 'عميل يسأل أين وصل طلبه'], done: ['A reply is drafted from the order', 'ردّ مكتوب من بيانات الطلب'] },
    { id: 'sales', name: ['Sales', 'المبيعات'], icon: TrendingUp, x: 132, y: -104, to: 2, comes: ['A customer accepts a quote', 'عميل يقبل عرض السعر'], done: ['The invoice is prepared', 'الفاتورة جاهزة'] },
    { id: 'finance', name: ['Finance', 'المالية'], icon: Wallet, x: 168, y: 0, to: 0, comes: ['An invoice is late', 'فاتورة تأخر سدادها'], done: ['A reminder is drafted', 'رسالة تذكير مكتوبة'] },
    { id: 'support', name: ['Support', 'الدعم'], icon: Headset, x: 132, y: 104, to: 0, comes: ['A ticket waits for an answer', 'تذكرة تنتظر الرد'], done: ['An answer is suggested', 'إجابة مقترحة'] },
    { id: 'marketing', name: ['Marketing', 'التسويق'], icon: Megaphone, x: -132, y: 104, to: 0, comes: ['People comment on a post', 'تعليقات جديدة على منشور'], done: ['The replies are drafted', 'الردود مكتوبة'] },
    { id: 'stock', name: ['Warehouse', 'المستودع'], icon: Package, x: -168, y: 0, to: 2, comes: ['A product is running low', 'منتج قارب على النفاد'], done: ['A purchase is suggested', 'أمر شراء مقترح'] },
];
const TURN = 7000;
const W = 400;
const H = 300;

/** From a section to the edge of the core. */
const thread = ({ x, y }: { x: number; y: number }): string => {
    const far = Math.hypot(x, y);
    return `M${x} ${y}Q${x * 0.42} ${y * 0.95} ${(x / far) * 56} ${(y / far) * 56}`;
};
const spot = ({ x, y }: { x: number; y: number }) => ({ left: `${50 + (x / W) * 100}%`, top: `${50 + (y / H) * 100}%` });

/**
 * What a day inside looks like: something arrives in a section, runs along its thread to the core,
 * and comes out as work that waits for a yes. Each answer of the form lights one of the wide orbits.
 */
export default function AuthScene({ lit }: { lit: number }) {
    const { say, tr } = useWords();
    const [turn, setTurn] = useState({ at: 0, n: 0 });
    const [still, setStill] = useState(false);
    const now = PLACES[turn.at];
    const next = PLACES[now.to];

    useEffect(() => { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setStill(true); }, []);
    useEffect(() => {
        if (still) return;
        const timer = setTimeout(() => setTurn((t) => ({ at: (t.at + 1) % PLACES.length, n: t.n + 1 })), TURN);
        return () => clearTimeout(timer);
    }, [still, turn]);

    const steps: [LucideIcon, string, string][] = [[now.icon, say(now.comes), LINE[3]], [Bot, say(now.done), LINE[0]], [Check, tr('It waits for your yes', 'ينتظر موافقتك'), LINE[1]]];
    return (
        <div className={cn('auth-scene flex w-full flex-col items-center gap-6', still && 'auth-still')}>
            <div className="relative" style={{ width: 'min(100%, 46rem, max(16rem, (100dvh - var(--rest, 35rem)) * 1.333))', aspectRatio: `${W} / ${H}` }}>
                <span aria-hidden className="absolute left-1/2 top-1/2 aspect-square w-[88%] -translate-x-1/2 -translate-y-1/2 opacity-60"><Loops size="100%" hair spin lit={lit} /></span>
                <svg aria-hidden viewBox={`${-W / 2} ${-H / 2} ${W} ${H}`} className="absolute inset-0 size-full overflow-visible" fill="none" strokeLinecap="round">
                    {PLACES.map((p) => <path key={p.id} d={thread(p)} className="stroke-carbon-300" strokeWidth={1} />)}
                    <g key={turn.n}>
                        <path d={thread(now)} stroke={LINE[3]} strokeWidth={1.5} className="auth-lit" style={{ animationDelay: '.1s' }} />
                        <path d={thread(now)} pathLength={1} stroke={LINE[3]} strokeWidth={4} className="auth-run" style={{ animationDelay: '.35s' }} />
                        <path d={thread(next)} stroke={LINE[1]} strokeWidth={1.5} className="auth-lit" style={{ animationDelay: '2.5s' }} />
                        <path d={thread(next)} pathLength={1} stroke={LINE[1]} strokeWidth={4} className="auth-run auth-back" style={{ animationDelay: '2.5s' }} />
                    </g>
                </svg>

                <div aria-hidden className="absolute left-1/2 top-1/2 aspect-square w-[30%] -translate-x-1/2 -translate-y-1/2">
                    <span key={turn.n} className="auth-beat absolute inset-0"><Loops size="100%" thin spin /></span>
                    <span key={`i${turn.n}`} className="absolute inset-0 grid place-items-center text-carbon-900">
                        {steps.map(([Icon], i) => <Icon key={i} strokeWidth={1.6} className={cn('col-start-1 row-start-1 size-[26%]', i < 2 ? 'auth-pass' : 'auth-stay')} style={{ animationDelay: `${[0.1, 1.5, 3.6][i]}s`, animationDuration: i < 2 ? `${[1.4, 2.1][i]}s` : undefined }} />)}
                    </span>
                </div>

                {PLACES.map((p, i) => {
                    const Icon = p.icon;
                    const on = i === turn.at;
                    return (
                        <button
                            key={p.id} type="button" aria-pressed={on} onClick={() => setTurn((t) => ({ at: i, n: t.n + 1 }))} style={spot(p)}
                            className="group absolute flex w-24 -translate-x-1/2 -translate-y-[1.5rem] flex-col items-center gap-1.5 rounded-2xl"
                        >
                            <span className={cn('grid size-12 place-items-center rounded-full border bg-card transition-colors duration-300', on ? 'border-blaze-400 text-warning' : 'border-carbon-300 text-carbon-600 group-hover:border-carbon-500 group-hover:text-carbon-900')}>
                                <Icon size={20} aria-hidden />
                                {i === now.to && <span key={turn.n} aria-hidden className="auth-land absolute left-1/2 top-0 size-12 -translate-x-1/2 rounded-full border-2 border-pulse-500" style={{ animationDelay: '3.5s' }} />}
                            </span>
                            <span className={cn('rounded-md bg-carbon-0 px-1 text-xs font-medium transition-colors', on ? 'text-carbon-900' : 'text-carbon-600')}>{say(p.name)}</span>
                        </button>
                    );
                })}
            </div>

            <div className="flex w-full max-w-[34rem] items-start gap-3 rounded-2xl border border-carbon-200 bg-card px-5 py-4">
                <ol key={turn.n} className="min-w-0 flex-1 space-y-2.5">
                    {steps.map(([Icon, text, color], i) => (
                        <li key={i} className="auth-stay flex items-center gap-3 text-body-sm" style={{ animationDelay: `${[0.1, 1.9, 3.6][i]}s` }}>
                            <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full border" style={{ borderColor: color }}><Icon size={13} /></span>
                            <span className={cn('min-w-0', i === 2 ? 'font-semibold text-carbon-900' : 'text-carbon-700')}>{text}</span>
                        </li>
                    ))}
                </ol>
                <button type="button" onClick={() => setStill(!still)} aria-label={still ? tr('Play the example', 'تشغيل المثال') : tr('Pause the example', 'إيقاف المثال')} className="grid size-8 shrink-0 place-items-center rounded-lg text-carbon-500 transition-colors hover:bg-carbon-100 hover:text-carbon-900">
                    {still ? <Play size={15} className="rtl:-scale-x-100" /> : <Pause size={15} />}
                </button>
            </div>
        </div>
    );
}
