import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
    ArrowRight, Bot, Camera, Clock, Inbox as InboxIcon, Link2, Meh, MessageCircle, MessageSquare,
    PenSquare, RefreshCw, Search, SlidersHorizontal, Sparkles, Tag, X, type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { SHOW_COMING_SOON } from '@/lib/features';
import { useTranslation } from '@hooks/useTranslation';

/*
 * Building blocks of the MayaOS omnichannel inbox (channel rail, conversation
 * list, insights panel), wired to this app's real inbox API. Controls in the
 * design that have no backend here (AI Agent, AI insights) are shown as
 * "Soon" instead of showing made-up data.
 */

/* ------------------------------------------------------------------ types */

export type Channel = 'whatsapp' | 'messenger' | 'instagram';

export interface Account {
    id: string;
    name: string;
    channel: Channel;
    disabled: boolean;
    total: number;
    unread: number;
}

export interface Conversation {
    id: string;
    integration_id: string;
    account_name: string | null;
    channel: Channel;
    contact_id: string;
    contact_name: string;
    contact_avatar: string | null;
    labels: string[];
    unread_count: number;
    last_message_at: string | null;
    last_message_preview: string | null;
    window_open: boolean;
    last_inbound_at: string | null;
}

export type InboxFilter = 'all' | 'unread' | 'active';

/* -------------------------------------------------------- channel styling */

export const CHANNELS: Record<Channel, { name: string; icon: LucideIcon; color: string; tint: string }> = {
    whatsapp:  { name: 'WhatsApp',  icon: MessageCircle, color: '#25D366', tint: 'rgba(37, 211, 102, 0.12)' },
    messenger: { name: 'Messenger', icon: MessageSquare, color: '#0084FF', tint: 'rgba(0, 132, 255, 0.12)' },
    instagram: { name: 'Instagram', icon: Camera,        color: '#E1306C', tint: 'rgba(232, 28, 140, 0.12)' },
};

/* ---------------------------------------------------------------- helpers */

export const timeOf = (iso: string | null) =>
    iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';

/** Short stamp for the conversation list: today → time, else date. */
export const listStamp = (iso: string | null, t: (k: string) => string) => {
    if (!iso) return '';
    const d = new Date(iso);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return timeOf(iso);
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return t('inbox.yesterday');
    return d.toLocaleDateString([], { day: '2-digit', month: 'short' });
};

/**
 * Compact "how long ago" — describes when the customer last *messaged*. No Meta
 * channel exposes real presence/last-seen, so this is the only honest signal.
 */
export const agoLabel = (iso: string | null, t: (k: string) => string): string | null => {
    if (!iso) return null;
    const secs = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (secs < 90)      return t('inbox.ago.now');
    if (secs < 3600)    return t('inbox.ago.minutes').replace(':n', String(Math.round(secs / 60)));
    if (secs < 86400)   return t('inbox.ago.hours').replace(':n', String(Math.round(secs / 3600)));
    if (secs < 2592000) return t('inbox.ago.days').replace(':n', String(Math.round(secs / 86400)));
    return new Date(iso).toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' });
};

/** Close a popover on outside click / Escape. */
export function useDismiss(open: boolean, close: () => void) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
    }, [open, close]);
    return ref;
}

/* ------------------------------------------------------------- primitives */

export function SoonTag({ className }: { className?: string }) {
    const { t } = useTranslation();
    return (
        <span className={cn('rounded-full border border-carbon-200 px-1.5 py-px font-mono text-[9px] font-semibold uppercase tracking-[0.5px] text-carbon-400', className)}>
            {t('shell.soon')}
        </span>
    );
}

/** Contact avatar: the platform photo when there is one, else the initial. */
export function ContactAvatar({ name, avatar, className }: { name: string; avatar: string | null; className?: string }) {
    // Platform photo links expire (Instagram/Facebook CDN): fall back to the initial.
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [avatar]);

    return (
        <span className={cn('relative flex size-10 shrink-0 overflow-hidden rounded-full', className)}>
            {avatar && !failed ? (
                <img src={avatar} alt="" className="aspect-square size-full object-cover" onError={() => setFailed(true)} />
            ) : (
                <span className="flex size-full items-center justify-center rounded-full bg-muted text-carbon-700">
                    {(name.trim()[0] ?? '?').toUpperCase()}
                </span>
            )}
        </span>
    );
}

/** Avatar with the channel it came in on, as a small badge on the corner. */
export function AvatarWithChannel({ c, className }: { c: Conversation; className?: string }) {
    const ch = CHANNELS[c.channel];
    const Icon = ch.icon;
    return (
        <div className="relative shrink-0">
            <ContactAvatar name={c.contact_name} avatar={c.contact_avatar} className={className} />
            <span
                className="absolute -bottom-0.5 -end-0.5 flex size-4 items-center justify-center rounded-full ring-2 ring-card"
                style={{ backgroundColor: ch.color }}
                title={ch.name}
            >
                <Icon className="size-2.5 text-white" />
            </span>
        </div>
    );
}

/* ------------------------------------------------------------ channel rail */

function RailButton({ label, title, active, unread, tint, dim, onClick, children }: {
    label: string; title?: string; active: boolean; unread: number; tint: string; dim?: boolean;
    onClick: () => void; children: ReactNode;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-label={label}
            aria-pressed={active}
            title={title ?? label}
            className={cn(
                'group relative flex w-full flex-col items-center gap-1 rounded-lg py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                dim && 'opacity-50',
            )}
        >
            {active && <span className="absolute start-0 top-1.5 h-11 w-0.5 rounded-full bg-primary" />}
            <span className="relative flex size-11 items-center justify-center rounded-xl transition-all" style={{ backgroundColor: tint }}>
                {children}
                {unread > 0 && (
                    <span className="absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-xs text-primary-foreground">
                        {unread}
                    </span>
                )}
            </span>
            <span dir="auto" className={cn('w-full truncate px-1 text-center text-xs leading-none', active ? 'text-foreground' : 'text-muted-foreground')}>
                {label}
            </span>
        </button>
    );
}

/** The AI Agent switch from the design — no backend yet, so it explains itself as "Soon". */
function AiAgentSoon() {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const ref = useDismiss(open, () => setOpen(false));
    return (
        <div ref={ref} className="relative w-full">
            <button
                type="button"
                onClick={() => setOpen(v => !v)}
                aria-expanded={open}
                aria-label={`${t('inbox.aiAgent')} — ${t('shell.soon')}`}
                className="group relative flex w-full flex-col items-center gap-1 rounded-lg py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
            >
                <span className="relative flex size-11 items-center justify-center rounded-xl bg-secondary text-primary">
                    <Bot className="size-5" />
                </span>
                <span className="text-xs leading-none text-muted-foreground">{t('inbox.aiAgent')}</span>
                <SoonTag className="px-1 text-[8px]" />
            </button>
            {open && (
                <div className="absolute bottom-0 start-full z-30 ms-2 w-72 rounded-xl border border-border bg-card p-4 shadow-modal">
                    <div className="mb-1 flex items-center gap-2">
                        <Bot className="size-4 text-primary" />
                        <span className="text-sm font-medium">{t('inbox.aiAgent')}</span>
                        <SoonTag className="ms-auto" />
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">{t('inbox.aiAgentDesc')}</p>
                    <p className="mt-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">{t('inbox.aiSoon')}</p>
                </div>
            )}
        </div>
    );
}

export function ChannelRail({ accounts, active, onSelect }: {
    accounts: Account[];
    active: string;
    onSelect: (id: string) => void;
}) {
    const { t } = useTranslation();
    const totalUnread = accounts.reduce((s, a) => s + a.unread, 0);
    // One entry per connected account. It is named after its channel, unless two
    // accounts share a channel — then the account name tells them apart.
    const perChannel = accounts.reduce<Record<string, number>>((m, a) => ({ ...m, [a.channel]: (m[a.channel] ?? 0) + 1 }), {});

    return (
        <div className="scrollbar-none flex w-[76px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-e border-border bg-card py-4">
            <RailButton label={t('inbox.all')} active={active === 'all'} onClick={() => onSelect('all')} unread={totalUnread} tint="hsl(var(--accent))">
                <InboxIcon className="size-5 text-primary" />
            </RailButton>

            <div className="my-1 h-px w-8 shrink-0 bg-border" />

            {accounts.map(a => {
                const ch = CHANNELS[a.channel];
                const Icon = ch.icon;
                return (
                    <RailButton
                        key={a.id}
                        label={perChannel[a.channel] > 1 ? a.name : ch.name}
                        title={t('inbox.channelTitle').replace(':account', a.name).replace(':count', String(a.total))}
                        active={active === a.id}
                        onClick={() => onSelect(a.id)}
                        unread={a.unread}
                        tint={ch.tint}
                        dim={a.disabled}
                    >
                        <Icon className="size-5" style={{ color: ch.color }} />
                    </RailButton>
                );
            })}

            {SHOW_COMING_SOON && (
                <div className="mt-auto flex w-full flex-col items-center pt-2">
                    <div className="mb-2 h-px w-8 bg-border" />
                    <AiAgentSoon />
                </div>
            )}
        </div>
    );
}

/* ------------------------------------------------------- conversation list */

function LabelFilter({ labels, value, onChange }: { labels: string[]; value: string[]; onChange: (v: string[]) => void }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const ref = useDismiss(open, () => setOpen(false));
    const toggle = (l: string) => onChange(value.includes(l) ? value.filter(x => x !== l) : [...value, l]);

    return (
        <div ref={ref} className="relative">
            <button
                type="button"
                aria-label={t('inbox.filters')}
                title={t('inbox.filters')}
                aria-expanded={open}
                onClick={() => setOpen(v => !v)}
                className="relative flex size-9 items-center justify-center rounded-lg border border-border bg-background text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
            >
                <SlidersHorizontal className="size-4" />
                {value.length > 0 && <span className="absolute -end-0.5 -top-0.5 size-2 rounded-full bg-primary" />}
            </button>
            {open && (
                <div className="absolute end-0 top-10 z-20 w-56 rounded-xl border border-border bg-card p-3 shadow-modal">
                    <div className="mb-1 px-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('inbox.labels')}</div>
                    <button
                        type="button"
                        onClick={() => onChange([])}
                        className={cn('flex w-full items-center justify-between rounded-md px-2 py-1.5 text-start text-sm transition-colors hover:bg-accent', value.length === 0 ? 'font-medium text-foreground' : 'text-muted-foreground')}
                    >
                        {t('inbox.all')}
                        {value.length === 0 && <span className="size-1.5 rounded-full bg-primary" />}
                    </button>
                    {labels.map(l => (
                        <button
                            key={l}
                            type="button"
                            onClick={() => toggle(l)}
                            className={cn('flex w-full items-center justify-between rounded-md px-2 py-1.5 text-start text-sm transition-colors hover:bg-accent', value.includes(l) ? 'font-medium text-foreground' : 'text-muted-foreground')}
                        >
                            {t(`inbox.label.${l}`)}
                            {value.includes(l) && <span className="size-1.5 rounded-full bg-primary" />}
                        </button>
                    ))}
                    {value.length > 0 && (
                        <button type="button" onClick={() => onChange([])} className="mt-1 w-full rounded-md px-2 py-1.5 text-start text-xs text-primary hover:bg-accent">
                            {t('inbox.clearFilters')}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

function ConversationRow({ c, selected, unread, showAccount, onClick }: {
    c: Conversation; selected: boolean; unread: number; showAccount: boolean; onClick: () => void;
}) {
    const { t } = useTranslation();
    const hasUnread = unread > 0;
    const tags = [
        ...(showAccount && c.account_name ? [{ key: 'acc', text: c.account_name }] : []),
        ...c.labels.map(l => ({ key: l, text: t(`inbox.label.${l}`) })),
    ].slice(0, 3);

    return (
        <button
            type="button"
            onClick={onClick}
            className={cn(
                'relative flex w-full gap-3 border-b border-border px-4 py-3 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30',
                selected ? 'bg-accent' : 'hover:bg-accent/50',
            )}
        >
            {selected && <span className="absolute start-0 top-0 h-full w-0.5 bg-primary" />}
            <AvatarWithChannel c={c} />
            <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                    <span dir="auto" className={cn('truncate text-sm [text-align:start]', hasUnread ? 'font-medium text-foreground' : 'font-normal text-foreground/90')}>
                        {c.contact_name}
                    </span>
                    <span dir="ltr" className="shrink-0 text-xs text-muted-foreground">{listStamp(c.last_message_at, t)}</span>
                </div>
                <p dir="auto" className={cn('mt-0.5 truncate text-xs [text-align:start]', hasUnread ? 'text-foreground/80' : 'text-muted-foreground')}>
                    {c.last_message_preview}
                </p>
                {tags.length > 0 && (
                    <div className="mt-1.5 flex items-center gap-1.5 overflow-hidden">
                        {tags.map(tag => (
                            <span key={tag.key} dir="auto" className="max-w-[120px] shrink-0 truncate rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                                {tag.text}
                            </span>
                        ))}
                    </div>
                )}
            </div>
            <div className="flex shrink-0 flex-col items-end justify-between">
                {hasUnread ? (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs text-primary-foreground">{unread}</span>
                ) : (
                    <span className="h-5" />
                )}
            </div>
        </button>
    );
}

export function ConversationList({
    title, conversations, loading, selectedId, unreadOf, showAccount, onSelect,
    search, onSearch, filter, onFilter, labels, labelFilter, onLabelFilter, onRefresh, onCompose,
}: {
    title: string;
    conversations: Conversation[];
    loading: boolean;
    selectedId: string | null;
    unreadOf: (c: Conversation) => number;
    showAccount: boolean;
    onSelect: (c: Conversation) => void;
    search: string;
    onSearch: (v: string) => void;
    filter: InboxFilter;
    onFilter: (f: InboxFilter) => void;
    labels: string[];
    labelFilter: string[];
    onLabelFilter: (v: string[]) => void;
    onRefresh: () => void;
    onCompose: () => void;
}) {
    const { t } = useTranslation();
    const filters: { key: InboxFilter; label: string }[] = [
        { key: 'all', label: t('inbox.all') },
        { key: 'unread', label: t('inbox.unread') },
        { key: 'active', label: t('inbox.active') },
    ];

    return (
        <div className="relative flex min-w-0 flex-1 flex-col border-e border-border bg-card lg:w-[360px] lg:flex-none">
            <div className="flex flex-col gap-3 border-b border-border p-4">
                <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                        <h2 dir="auto" className="truncate text-base text-foreground">{title}</h2>
                        <p className="text-xs text-muted-foreground">
                            {t('inbox.count').replace(':count', String(conversations.length))}
                        </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                        <button
                            type="button"
                            onClick={onCompose}
                            aria-label={t('inbox.compose')}
                            title={t('inbox.compose')}
                            className="flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                        >
                            <PenSquare className="size-4" />
                        </button>
                        <button
                            type="button"
                            onClick={onRefresh}
                            aria-label={t('inbox.refresh')}
                            title={t('inbox.refresh')}
                            className="flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                        >
                            <RefreshCw className="size-4" />
                        </button>
                        <LabelFilter labels={labels} value={labelFilter} onChange={onLabelFilter} />
                    </div>
                </div>

                <div className="relative">
                    <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                        value={search}
                        onChange={e => onSearch(e.target.value)}
                        placeholder={t('inbox.search')}
                        className="flex h-9 w-full min-w-0 rounded-lg border border-input bg-input-background py-1 pe-3 ps-9 text-sm outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[2px] focus-visible:ring-ring/30"
                    />
                </div>

                <div role="tablist" className="grid h-9 w-full grid-cols-3 items-center rounded-xl bg-muted p-[3px]">
                    {filters.map(f => (
                        <button
                            key={f.key}
                            type="button"
                            role="tab"
                            aria-selected={filter === f.key}
                            onClick={() => onFilter(f.key)}
                            className={cn(
                                'inline-flex h-full items-center justify-center rounded-xl border border-transparent px-2 py-1 text-sm font-medium transition-[color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                                filter === f.key ? 'bg-card text-foreground shadow-sm' : 'text-foreground/80 hover:text-foreground',
                            )}
                        >
                            {f.label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="scrollbar-custom flex-1 overflow-y-auto pb-20">
                {loading ? (
                    <div className="space-y-0">
                        {[0, 1, 2].map(i => (
                            <div key={i} className="flex gap-3 border-b border-border px-4 py-3">
                                <span className="size-10 shrink-0 animate-pulse rounded-full bg-muted" />
                                <div className="flex-1 space-y-2 py-1">
                                    <span className="block h-3 w-1/2 animate-pulse rounded bg-muted" />
                                    <span className="block h-2.5 w-3/4 animate-pulse rounded bg-muted" />
                                </div>
                            </div>
                        ))}
                    </div>
                ) : conversations.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
                        <Search className="size-6 text-muted-foreground" />
                        <p className="text-sm text-muted-foreground">
                            {search || labelFilter.length || filter !== 'all' ? t('inbox.noMatch') : t('inbox.empty')}
                        </p>
                        {!search && !labelFilter.length && filter === 'all' && (
                            <p className="text-xs text-muted-foreground">{t('inbox.emptyHint')}</p>
                        )}
                    </div>
                ) : (
                    conversations.map(c => (
                        <ConversationRow
                            key={c.id}
                            c={c}
                            selected={c.id === selectedId}
                            unread={unreadOf(c)}
                            showAccount={showAccount}
                            onClick={() => onSelect(c)}
                        />
                    ))
                )}
            </div>
        </div>
    );
}

/* ---------------------------------------------------------- insights panel */

function DetailRow({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
    return (
        <div className="flex items-center justify-between gap-3">
            <span className="flex shrink-0 items-center gap-2 text-muted-foreground">
                <Icon className="size-4" />
                {label}
            </span>
            <span className="min-w-0 truncate text-end text-foreground/90">{children}</span>
        </div>
    );
}

export function InsightsPanel({ c, labels, onToggleLabel, onClose }: {
    c: Conversation;
    labels: string[];
    onToggleLabel: (label: string) => void;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const ch = CHANNELS[c.channel];
    // A WhatsApp contact id is the customer's phone number; on Messenger and
    // Instagram it is an opaque platform id, so the account is shown instead.
    const isPhone = c.channel === 'whatsapp' && /^\+?\d{6,15}$/.test(c.contact_id);
    const handle = isPhone ? `+${c.contact_id.replace(/^\+/, '')}` : c.account_name ?? ch.name;

    return (
        <aside className="scrollbar-custom fixed inset-y-0 end-0 z-40 flex w-80 max-w-[85vw] shrink-0 flex-col overflow-y-auto border-s border-border bg-card shadow-modal 2xl:static 2xl:z-auto 2xl:max-w-none 2xl:shadow-none">
            <button
                type="button"
                onClick={onClose}
                aria-label={t('inbox.hideInsights')}
                className="absolute end-3 top-3 flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 2xl:hidden"
            >
                <X size={18} />
            </button>

            {/* Contact card */}
            <div className="flex flex-col items-center gap-2 p-5 text-center">
                <ContactAvatar name={c.contact_name} avatar={c.contact_avatar} className="size-16 text-xl" />
                <div className="min-w-0 max-w-full">
                    <div dir="auto" className="truncate font-medium">{c.contact_name}</div>
                    <div dir={isPhone ? 'ltr' : 'auto'} className="truncate text-xs text-muted-foreground">{handle}</div>
                </div>
            </div>

            <div className="h-px shrink-0 bg-border" />

            {/* AI insights — designed, not built yet */}
            {SHOW_COMING_SOON && (<>
            <div className="p-5">
                <div className="mb-3 flex items-center gap-2">
                    <Sparkles className="size-4 text-primary" />
                    <h3 className="text-sm">{t('inbox.aiInsights')}</h3>
                    <SoonTag className="ms-auto" />
                </div>
                <div className="space-y-4">
                    <div className="rounded-xl border border-border p-3">
                        <div className="mb-1 text-xs text-muted-foreground">{t('inbox.sentiment')}</div>
                        <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                            <Meh className="size-4" />
                            <span>{t('inbox.notAnalyzed')}</span>
                        </div>
                    </div>
                    <div className="rounded-xl border border-border p-3">
                        <div className="mb-1 text-xs text-muted-foreground">{t('inbox.summary')}</div>
                        <p className="text-sm text-muted-foreground">{t('inbox.noSummary')}</p>
                    </div>
                    <div className="rounded-xl border border-primary/30 bg-secondary/40 p-3">
                        <div className="mb-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Sparkles className="size-3.5 text-primary" />
                            {t('inbox.suggestedReply')}
                        </div>
                        <p className="text-sm text-muted-foreground">{t('inbox.suggestedPrompt')}</p>
                        <button
                            type="button"
                            disabled
                            title={t('inbox.aiSoon')}
                            className="mt-3 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-brand-gradient px-3 text-sm font-medium text-white opacity-50"
                        >
                            {t('inbox.generateReply')}
                            <ArrowRight className="size-3.5 rtl:-scale-x-100" />
                        </button>
                    </div>
                </div>
            </div>

            <div className="h-px shrink-0 bg-border" />
            </>)}

            {/* Details — all real */}
            <div className="p-5 pb-24">
                <h3 className="mb-3 text-sm">{t('inbox.details')}</h3>
                <div className="space-y-3 text-sm">
                    <DetailRow icon={ch.icon} label={t('inbox.channel')}>
                        <span className="inline-flex items-center gap-1" style={{ color: ch.color }}>
                            <ch.icon className="size-3.5" />
                            {ch.name}
                        </span>
                    </DetailRow>
                    {c.account_name && (
                        <DetailRow icon={Link2} label={t('inbox.account')}>
                            <bdi>{c.account_name}</bdi>
                        </DetailRow>
                    )}
                    <DetailRow icon={Clock} label={t('inbox.lastMessage')}>
                        {agoLabel(c.last_inbound_at ?? c.last_message_at, t) ?? '—'}
                    </DetailRow>
                    <div className="flex items-center justify-between gap-3" title={c.window_open ? t('inbox.window.open') : t('inbox.window.closed')}>
                        <span className="flex items-center gap-2 text-muted-foreground">
                            <MessageCircle className="size-4" />
                            {t('inbox.replyWindow')}
                        </span>
                        <span className={cn('inline-flex items-center gap-1.5', c.window_open ? 'text-success' : 'text-muted-foreground')}>
                            <span className={cn('size-1.5 rounded-full', c.window_open ? 'bg-success' : 'bg-carbon-400')} />
                            {c.window_open ? t('inbox.windowOpen') : t('inbox.windowClosed')}
                        </span>
                    </div>
                    <div className="flex items-start gap-2">
                        <Tag className="mt-1 size-4 shrink-0 text-muted-foreground" />
                        <div className="flex flex-1 flex-wrap gap-1.5" aria-label={t('inbox.labels')}>
                            {labels.map(l => {
                                const on = c.labels.includes(l);
                                return (
                                    <button
                                        key={l}
                                        type="button"
                                        aria-pressed={on}
                                        onClick={() => onToggleLabel(l)}
                                        className={cn(
                                            'rounded-md border px-2 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                                            on
                                                ? 'border-primary/30 bg-secondary text-secondary-foreground'
                                                : 'border-transparent bg-muted text-muted-foreground hover:text-foreground',
                                        )}
                                    >
                                        {t(`inbox.label.${l}`)}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>
            </div>
        </aside>
    );
}
