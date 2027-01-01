'use client';

/** Things in groups: a tree with a branch for each group that has something, used wherever the kind of a thing says what it is for. */
import type { LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { type Item, Tree } from '@components/Scene';

export interface Group { id: string; title: string; note?: string; icon?: LucideIcon; items: Item[]; /** The true number, when only some are here. */ count?: number }

export function GroupTree({ groups, core, picked, onPick, none }: { groups: readonly Group[]; core: { value: string; label: string; lit?: number }; picked?: string; onPick: (item: { id: string }) => void; none: string }) {
    const [chosen, setChosen] = useState<string | null>(null);
    const used = groups.filter((g) => g.items.length);
    const at = used.find((g) => g.id === chosen) ?? used.find((g) => g.items.some((i) => i.id === picked)) ?? used[0];
    const needs = (g: Group) => (g.items.some((i) => i.tone === 'bad') ? 'bad' : g.items.some((i) => i.tone === 'warn') ? 'warn' : 'neutral');
    return (
        <Tree
            core={core} active={at?.id ?? ''} leaves={at?.items ?? []} picked={picked} onLeaf={onPick} none={none}
            branches={used.map((g) => ({ id: g.id, title: g.title, note: g.note, icon: g.icon, value: String(g.count ?? g.items.length), tone: needs(g) }))}
            onBranch={(id) => { setChosen(id); const first = used.find((g) => g.id === id)?.items[0]; if (first) onPick(first); }}
        />
    );
}
