/** Where things of a scene sit. Nothing of React here. */

export interface Point { x: number; y: number }

/** A soft line between two points that leaves and arrives level. */
export const curve = (ax: number, ay: number, bx: number, by: number): string => {
    const pull = (bx - ax) * 0.5;
    return `M${ax} ${ay}C${ax + pull} ${ay} ${bx - pull} ${by} ${bx} ${by}`;
};

/** `count` places spread evenly over a height, the middle of each. */
export const spread = (count: number, height: number, most = 80): number[] => {
    const gap = Math.min(most, height / Math.max(count, 1));
    return Array.from({ length: count }, (_, i) => height / 2 + (i - (count - 1) / 2) * gap);
};

/** The ends of a fan of lines from one point: bent, so the middle ones reach less far than the outer. */
export function fan(count: number, width: number, height: number, from: Point): (Point & { path: string })[] {
    const bend = Math.min(46, width * 0.12);
    return spread(count, height, 62).map((y, i) => {
        const t = count > 1 ? (i - (count - 1) / 2) / ((count - 1) / 2) : 0;
        const x = from.x + width - bend * t * t;
        return { x, y, path: curve(from.x, from.y, x, y) };
    });
}

/** Thickness of a line for its share of the largest one. */
export const weight = (value: number, most: number, thin = 1.5, thick = 26): number => (most > 0 ? thin + (Math.max(0, value) / most) * (thick - thin) : thin);

/** Gives every stretch of time the first line where it does not lie over another one. */
export function lanes(items: { from: number; to: number }[]): number[] {
    const ends: number[] = [];
    return items.map(({ from, to }) => {
        const free = ends.findIndex((end) => end <= from);
        const at = free < 0 ? ends.length : free;
        ends[at] = to;
        return at;
    });
}
