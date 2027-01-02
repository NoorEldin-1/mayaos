'use client';

import { CornerDownLeft, Search } from 'lucide-react';
import { KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { Window } from '@components/UI/Window';
import { usePage, router } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';
import { ADMIN_NAV_ITEM, PRIMARY_NAV, SECONDARY_NAV, TABS, type NavItem } from './nav';

interface Place { href: string; name: string; under?: string; icon: NavItem['icon'] }
/** Letters that are written in more than one way are read as one. */
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u064B-\u0652\u0300-\u036f]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');

function Finder({ onLeave }: { onLeave: () => void }) {
    const { props: { role, auth } } = usePage();
    const { t, lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const id = useId();
    const list = useRef<HTMLUListElement>(null);
    const [words, setWords] = useState('');
    const [at, setAt] = useState(0);
    const admin = role === 'ADMIN' || role === 'SUPERADMIN';
    const pages = [...PRIMARY_NAV.flatMap((s) => s.items), ...SECONDARY_NAV, ...(auth.user?.isSuperAdmin ? [ADMIN_NAV_ITEM] : [])];
    const places: Place[] = pages.flatMap((p) => [
        { href: p.href, name: t(p.labelKey), icon: p.icon },
        ...(words.trim() ? (TABS[p.href] ?? []).filter(([, , only]) => admin || !only || (only === 'manager' && role === 'MANAGER')).map(([hash, name]) => ({ href: `${p.href}#${hash}`, name: name[lang === 'ar' ? 1 : 0], under: t(p.labelKey), icon: p.icon })) : []),
    ]);
    const asked = plain(words).split(/\s+/).filter(Boolean);
    const found = places.filter((p) => { const all = plain(`${p.name} ${p.under ?? ''} ${p.href}`); return asked.every((w) => all.includes(w)); }).slice(0, 40);
    const on = Math.min(at, found.length - 1);
    useEffect(() => { list.current?.children[on]?.scrollIntoView({ block: 'nearest' }); }, [on]);
    const go = (p?: Place) => { if (!p) return; onLeave(); void router.visit(p.href); };
    const key = (e: KeyboardEvent) => {
        if (e.key === 'Enter') { e.preventDefault(); go(found[on]); }
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
        if (step && found.length) { e.preventDefault(); setAt((on + step + found.length) % found.length); }
    };
    return (
        <Window soft onLeave={onLeave} aria-label={tr('Go to a section', 'الانتقال إلى قسم')} className="max-w-xl sm:mb-[18vh]">
            <div className="field-row flex items-center gap-2.5 border-b border-carbon-200 px-4">
                <Search size={17} aria-hidden className="shrink-0 text-carbon-500" />
                <input autoFocus dir="auto" role="combobox" aria-expanded aria-controls={id} aria-activedescendant={found[on] ? `${id}-${on}` : undefined} aria-label={tr('Name of a section', 'اسم القسم')} value={words} onKeyDown={key} onChange={(e) => { setWords(e.target.value); setAt(0); }} placeholder={tr('Where do you want to go?', 'إلى أين تريد الذهاب؟')} className="h-14 min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-carbon-500" />
            </div>
            <ul ref={list} id={id} role="listbox" aria-label={tr('Sections', 'الأقسام')} className="scrollbar-custom max-h-[46vh] overflow-y-auto p-2">
                {found.map((p, i) => {
                    const Icon = p.icon;
                    return (
                        <li key={p.href} id={`${id}-${i}`} role="option" aria-selected={i === on} onMouseMove={() => i !== on && setAt(i)} onClick={() => go(p)} className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-body-sm', i === on ? 'bg-carbon-100 text-carbon-900' : 'text-carbon-700')}>
                            <Icon size={17} className="shrink-0 text-carbon-500" />
                            <span className="min-w-0 flex-1 truncate">{p.name}{p.under && <span className="text-carbon-500"> · {p.under}</span>}</span>
                            {i === on && <CornerDownLeft size={14} aria-hidden className="shrink-0 text-carbon-500 rtl:-scale-x-100" />}
                        </li>
                    );
                })}
            </ul>
            {!found.length && <p role="status" className="px-5 pb-6 pt-3 text-center text-body-sm text-carbon-500">{tr('No section has this name.', 'لا يوجد قسم بهذا الاسم.')}</p>}
        </Window>
    );
}

/** The button for it, and Ctrl+K or ⌘K from anywhere. */
export default function Palette() {
    const { lang } = useTranslation();
    const [open, setOpen] = useState(false);
    useEffect(() => {
        const key = (e: globalThis.KeyboardEvent) => {
            // By the key itself: it is the same one on an Arabic keyboard.
            if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.code !== 'KeyK') return;
            e.preventDefault();
            setOpen((o) => !o);
        };
        document.addEventListener('keydown', key);
        return () => document.removeEventListener('keydown', key);
    }, []);
    const name = lang === 'ar' ? 'الانتقال إلى قسم' : 'Go to a section';
    return (
        <>
            <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" aria-label={name} className="inline-flex h-9 min-w-9 items-center justify-center gap-2 rounded-xl border border-carbon-200 bg-card px-2.5 text-xs text-carbon-500 transition-colors hover:border-carbon-300 hover:text-carbon-900 xl:min-w-52 xl:justify-start">
                <Search size={15} aria-hidden /><span aria-hidden className="hidden flex-1 text-start xl:inline">{name}</span><kbd aria-hidden dir="ltr" className="hidden rounded-md bg-carbon-100 px-1.5 py-0.5 font-sans text-xs xl:inline">Ctrl K</kbd>
            </button>
            {open && <Finder onLeave={() => setOpen(false)} />}
        </>
    );
}
