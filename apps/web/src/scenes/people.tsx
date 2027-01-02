'use client';

/** The team by department. Who is away carries an amber ring. */
import { type Item, People } from '@components/Scene';
import { Row, useWords } from '@/modules/kit';

export function TeamScene({ items, rows, picked, onPick }: { items: Item[]; rows: Row[]; picked?: string; onPick: (item: { id: string }) => void }) {
    const { tr, num } = useWords();
    const names = [...new Set(rows.map((r) => String(r.department ?? '').trim()))];
    const teams = names.map((name) => {
        const people = items.filter((_, i) => String(rows[i].department ?? '').trim() === name);
        return { id: name || '-', title: name || tr('No department', 'بلا قسم'), note: tr(people.length === 1 ? '1 person' : `${num(people.length)} people`, `${num(people.length)} من الفريق`), people };
    });
    return <People picked={picked} onPick={onPick} teams={teams.sort((a, b) => b.people.length - a.people.length)} />;
}
