import { useId } from 'react';
import { cn } from '@/lib/utils';

/** The colours of the three loops, in the order of the identity: where each one starts and ends. */
export const LOOPS = [['#FFB42D', '#FF6424'], ['#FF6424', '#F72278'], ['#F72278', '#B51C68']] as const;

/** The O of the logo. `thin` is for large sizes, where the full weight would shout, and `hair` for the orbits behind a scene. `lit` shows how many loops are on. */
export default function Loops({ size = 32, spin, thin, hair, lit = 3, className }: { size?: number | string; spin?: boolean; thin?: boolean; hair?: boolean; lit?: number; className?: string }) {
    const id = useId();
    return (
        <svg viewBox="-48 -48 96 96" width={size} height={size} aria-hidden className={cn('shrink-0', spin && 'motion-safe:animate-[spin_60s_linear_infinite]', className)}>
            <defs>{LOOPS.map(([a, b], i) => <linearGradient key={a} id={`${id}${i}`}><stop stopColor={a} /><stop offset="1" stopColor={b} /></linearGradient>)}</defs>
            <g fill="none" strokeWidth={hair ? 0.45 : thin ? 3 : 8.1}>
                {[-16, 44, 104].map((r, i) => <ellipse key={r} rx={thin || hair ? 44 : 42} ry={thin || hair ? 33 : 29.5} transform={`rotate(${r})`} stroke={`url(#${id}${i})`} className="transition-opacity duration-500" opacity={i < lit ? 1 : hair ? 0.35 : 0.16} />)}
            </g>
        </svg>
    );
}
