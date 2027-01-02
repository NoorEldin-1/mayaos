import { useState, useEffect, useMemo, useCallback } from 'react';
import axios from 'axios';
import { Line } from 'react-chartjs-2';
import type { ChartOptions } from 'chart.js';
import { Link } from '@/lib/inertia';
import { AlertTriangle, Info, Lock, Plug, RefreshCw } from 'lucide-react';
import { useTranslation } from '@hooks/useTranslation';
import { useThemeStore } from '@stores/useThemeStore';
import { cn } from '@/lib/utils';
import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Filler,
    Tooltip,
    Legend,
} from 'chart.js';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip, Legend);

const PROVIDER_COLORS: Record<string, string> = {
    facebook:  'bg-blue-700', // brand-ok: the network’s own colour
    instagram: 'bg-pink-600', // brand-ok: the network’s own colour
    threads:   'bg-black',
    youtube:   'bg-red-600', // brand-ok: the network’s own colour
    linkedin:  'bg-blue-600', // brand-ok: the network’s own colour
    tiktok:    'bg-black',
    twitter:   'bg-black',
    pinterest: 'bg-red-500', // brand-ok: the network’s own colour
    reddit:    'bg-orange-600', // brand-ok: the network’s own colour
    bluesky:   'bg-sky-500', // brand-ok: the network’s own colour
};

const RANGES = [7, 30, 90] as const;

interface Account {
    id:              string;
    name:            string;
    identifier:      string;
    username:        string | null;
    profile_picture: string | null;
    disabled:        boolean;
    /** The platform this connection reports on — never the internal identifier. */
    platform:        string;
    supported:       boolean;
    requirement:     string | null;
    needs_reconnect: string | null;
}

interface Totals {
    followers:     number;
    reach:         number;
    impressions:   number;
    engagement:    number;
    profile_views: number;
}

interface DailyRow {
    date:          string;
    followers:     number;
    reach:         number;
    impressions:   number;
    engagement:    number;
    profile_views: number;
}

/** Platform-specific scalar the five shared KPIs don't cover. */
interface ExtraMetric {
    key:    string;
    label:  string;
    value:  number;
    format: 'number' | 'percent' | 'decimal' | 'duration_ms' | 'duration_min' | 'duration_sec';
}

/** Dimensional data — demographics, traffic sources, rankings. */
interface Breakdown {
    key:      string;
    label:    string;
    type:     'bar' | 'table';
    rows?:    { label: string; value: number }[];
    columns?: string[];
    records?: (string | number)[][];
}

/** Why a live read didn't happen, when the platform told us. */
interface Unavailable {
    reason:   'throttled' | 'auth' | 'platform';
    message:  string;
    retry_at: string | null;
}

/** A lifetime counter tile; `change` is growth across the window's snapshots. */
interface CounterKpi {
    key:    string;
    label:  string;
    value:  number;
    change: number | null;
    since:  string | null;
    /** For window metrics: "vs previous 30d" / "in 30d" instead of growth text. */
    change_label?: string;
}

interface TrendSeries {
    key:    string;
    label:  string;
    points: { date: string; value: number }[];
}

interface Insights {
    /** Present for platforms that report counters instead of the shared KPIs. */
    kpis?:       CounterKpi[] | null;
    trend?:      TrendSeries[] | null;
    supported:   boolean;
    requirement: string | null;
    totals:      Totals;
    previous:    Totals;
    daily:       DailyRow[];
    note:        string | null;
    stale:       boolean;
    /** Cached TikTok data is shown while a queue worker refreshes it. */
    refreshing?:  boolean;
    unavailable: Unavailable | null;
    /** When the extras/breakdowns on screen were captured, if not live. */
    extras_from: string | null;
    extra:       ExtraMetric[];
    breakdowns:  Breakdown[];
}

type MetricKey = 'reach' | 'impressions' | 'engagement' | 'profile_views';

const METRICS: { key: MetricKey; labelKey: string }[] = [
    { key: 'reach',         labelKey: 'ins.reach' },
    { key: 'impressions',   labelKey: 'ins.impressions' },
    { key: 'engagement',    labelKey: 'ins.engagement' },
    { key: 'profile_views', labelKey: 'ins.profileViews' },
];

const card = 'rounded-2xl border border-carbon-200 bg-card p-5 min-w-0';
const h2 = 'text-body font-bold text-carbon-900';
const seg = (on: boolean) => cn(
    'rounded-md px-3 py-1.5 text-xs font-medium transition-all',
    on ? 'bg-card font-semibold text-carbon-900 shadow-sidebar-card' : 'text-carbon-500 hover:text-carbon-900',
);

/**
 * Metrics are shown in full with thousand separators — 3,600 rather than 3.6K —
 * so the exact figure is always readable. Only past ten digits, where the tile
 * would overflow, does it fall back to abbreviated form (12.3B).
 */
const FULL_DIGIT_LIMIT = 10;

const grouped = new Intl.NumberFormat('en');
const abbreviated = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

const compact = (n: number): string => {
    const value  = Math.round(n);
    const digits = Math.abs(value).toString().length;

    return digits > FULL_DIGIT_LIMIT ? abbreviated.format(value) : grouped.format(value);
};

/** Seconds → "1h 04m" / "4m 12s" / "28s". */
const duration = (seconds: number): string => {
    if (seconds <= 0) return '0s';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.round(seconds % 60);
    if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
    if (m) return `${m}m ${String(s).padStart(2, '0')}s`;
    return `${s}s`;
};

/**
 * A ten-digit figure is roughly twice the width of a four-digit one, so the
 * type scales down as the value grows rather than spilling out of the tile.
 */
const sizeFor = (text: string, base: string, mid: string, small: string): string =>
    text.length > 11 ? small : text.length > 8 ? mid : base;

const formatExtra = (metric: ExtraMetric): string => {
    switch (metric.format) {
        case 'percent':      return `${metric.value}%`;
        case 'decimal':      return metric.value.toFixed(1);
        case 'duration_ms':  return duration(metric.value / 1000);
        case 'duration_min': return duration(metric.value * 60);
        case 'duration_sec': return duration(metric.value);
        default:             return compact(metric.value);
    }
};

/** Percentage change vs the previous window; null when there is no baseline. */
const delta = (current: number, previous: number): number | null => {
    if (!previous) return null;
    return ((current - previous) / previous) * 100;
};

/**
 * Column styling for a breakdown table, shared by the header and the values so
 * the two can never drift out of alignment.
 *
 * The first column is the label and takes the remaining width; the rest are
 * numeric, right-aligned, and given generous breathing room — with short
 * headers like "Reach Clicks Reactions" they otherwise read as one run-on
 * string sitting above unrelated numbers.
 */
const cellClass = (index: number): string =>
    index === 0
        ? 'text-start max-w-[280px] truncate pe-[16px]'
        : 'text-end tabular-nums whitespace-nowrap ps-[24px] min-w-[72px]';

/**
 * Ranked list or table. Bars are plain CSS rather than a chart library —
 * a proportional row reads better than a chart axis for ranked categories,
 * and it keeps the panel's bundle to the one Line chart it already loads.
 */
function BreakdownCard({ breakdown }: { breakdown: Breakdown }) {
    const { t } = useTranslation();
    const rows = breakdown.rows ?? [];
    const max  = Math.max(...rows.map(r => r.value), 1);

    return (
        <div className={card}>
            <h2 className={`${h2} mb-4`}>{breakdown.label}</h2>

            {breakdown.type === 'table' ? (
                <div className="overflow-x-auto scrollbar-custom">
                    <table className="w-full text-[13px] border-collapse">
                        <thead>
                            <tr className="border-b border-carbon-200 font-mono text-[11px] uppercase tracking-[0.5px] text-carbon-500">
                                {(breakdown.columns ?? []).map((col, i) => (
                                    // Same cellClass as the body: header and value
                                    // must derive alignment and spacing from one
                                    // place, or the columns drift apart.
                                    <th key={col} className={`font-medium pb-[10px] ${cellClass(i)}`}>
                                        {col}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {(breakdown.records ?? []).length === 0 && (
                                <tr>
                                    <td colSpan={(breakdown.columns ?? []).length || 1} className="py-[16px] text-center text-carbon-500">
                                        {t('ins.nothing')}
                                    </td>
                                </tr>
                            )}
                            {(breakdown.records ?? []).map((record, ri) => (
                                <tr key={ri} className="border-t border-carbon-100">
                                    {record.map((cell, ci) => (
                                        <td
                                            key={ci}
                                            className={`py-[10px] ${cellClass(ci)}`}
                                            title={ci === 0 ? String(cell) : undefined}
                                            // Post text is often Arabic; let the
                                            // browser pick the direction per cell
                                            // so it truncates from the right end.
                                            dir={ci === 0 ? 'auto' : undefined}
                                        >
                                            {typeof cell === 'number' ? compact(cell) : /^https?:\/\//i.test(String(cell)) ? (
                                                <a
                                                    href={String(cell)}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    className="text-brand hover:underline"
                                                >
                                                    {/post/i.test((breakdown.columns ?? [])[ci] ?? '') ? t('ins.openPost') : t('ins.openProfile')}
                                                </a>
                                            ) : cell}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <div className="flex flex-col gap-[10px]">
                    {rows.length === 0 && (
                        <p className="py-4 text-center text-[13px] text-carbon-500">{t('ins.nothing')}</p>
                    )}
                    {rows.map(row => (
                        <div key={row.label} className="flex flex-col gap-[4px]">
                            <div className="flex items-baseline justify-between gap-[12px]">
                                <span dir="auto" className="text-[13px] text-carbon-800 truncate" title={row.label}>{row.label}</span>
                                <span className="text-[13px] text-carbon-500 tabular-nums shrink-0">{compact(row.value)}</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-carbon-100 overflow-hidden">
                                <div
                                    className="h-full rounded-full bg-pulse-600"
                                    style={{ width: `${Math.max((row.value / max) * 100, 2)}%` }}
                                />
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

export default function PageInsightsPanel() {
    const { t } = useTranslation();
    const dark = useThemeStore(s => s.theme) === 'dark';
    const [accounts, setAccounts]   = useState<Account[]>([]);
    const [selected, setSelected]   = useState<string | null>(null);
    const [days, setDays]           = useState<number>(30);
    const [data, setData]           = useState<Insights | null>(null);
    const [loadingAccounts, setLoadingAccounts] = useState(true);
    const [loading, setLoading]     = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
    const [error, setError]         = useState<string | null>(null);
    const [metric, setMetric]       = useState<string>('reach');

    useEffect(() => {
        axios.get('/api/page-insights/accounts')
            .then(r => {
                const list: Account[] = r.data.accounts ?? [];
                setAccounts(list);
                // Land on a connection that actually has data to show.
                setSelected((list.find(a => a.supported && !a.disabled) ?? list[0])?.id ?? null);
            })
            .catch(() => setError(t('ins.errAccounts')))
            .finally(() => setLoadingAccounts(false));
    }, []);

    /**
     * `background` keeps the current numbers on screen while new ones are
     * fetched — used by the poll and the refresh button, so the panel never
     * blanks out just because it is updating.
     */
    const load = useCallback((background = false, force = false) => {
        if (!selected) return;

        background ? setRefreshing(true) : setLoading(true);
        setError(null);

        // `force` asks the server to retry through an open circuit breaker —
        // sent only from the Refresh button, never from an automatic load.
        // Cache-busting param: belt-and-braces alongside the no-store header,
        // so an intermediate proxy can never answer with a remembered copy.
        axios.get(`/api/page-insights/${selected}`, {
            params: { days, _: Date.now(), ...(force ? { force: 1 } : {}) },
        })
            .then(r => { setData(r.data); setUpdatedAt(new Date()); })
            .catch(() => setError(t('ins.errInsights')))
            .finally(() => { setLoading(false); setRefreshing(false); });
    }, [selected, days]);

    // Fetches happen on mount and when the account or date range changes —
    // never on a timer.
    //
    // There was a 60-second poll here. It was removed because it cost real quota
    // for no gain: the platforms themselves are not that fresh (Meta documents
    // insights lag of up to 48 hours, LinkedIn follower statistics are current
    // only to two days back, YouTube Analytics lags 1-2 days), while LinkedIn's
    // per-application daily cap and its separate differential-privacy budget for
    // demographic reports are both shared across every customer of this app.
    // Polling burned that shared budget to re-fetch numbers that had not moved.
    // The Refresh button covers the case where someone genuinely wants a re-read.
    useEffect(() => { load(); }, [load]);

    // TikTok's cursor-based public-video scan can require several remote calls.
    // Cached data is returned immediately; re-read until its queued refresh is
    // complete so the panel updates without a manual browser refresh.
    useEffect(() => {
        if (!data?.refreshing) return;

        const timer = window.setTimeout(() => load(true), 1500);

        return () => window.clearTimeout(timer);
    }, [data?.refreshing, load]);

    const active = accounts.find(a => a.id === selected) ?? null;

    // Counter platforms (TikTok) chart their own series; others the shared metrics.
    const series     = data?.trend ?? null;
    const trendTabs  = series ? series.map(s => ({ key: s.key, label: s.label })) : METRICS.map(m => ({ key: m.key, label: t(m.labelKey) }));
    const activeTab  = trendTabs.some(t => t.key === metric) ? metric : trendTabs[0]?.key;

    const chartData = useMemo(() => {
        const line = series?.find(s => s.key === activeTab);
        const labels = line ? line.points.map(p => p.date.slice(5)) : (data?.daily ?? []).map(d => d.date.slice(5));
        const values = line
            ? line.points.map(p => p.value)
            : (data?.daily ?? []).map(d => d[activeTab as MetricKey] ?? 0);
        if (!values.length) return null;

        return {
            labels,
            datasets: [{
                label: trendTabs.find(m => m.key === activeTab)?.label ?? activeTab,
                data: values,
                borderColor: '#FFB42D',
                backgroundColor: 'rgb(255 180 45 / .12)',
                fill: true,
                tension: 0.3,
                pointRadius: 0,
                pointHoverRadius: 4,
                borderWidth: 2,
            }],
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data, activeTab]);

    const chartOptions = useMemo<ChartOptions<'line'>>(() => ({
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
            legend: { display: false },
            tooltip: {
                backgroundColor: '#242228',
                titleColor:  '#FFFAF5',
                bodyColor:   '#D5D0CD',
                borderWidth: 0,
                cornerRadius: 10,
                padding: 10,
                displayColors: false,
            },
        },
        scales: {
            x: {
                grid:   { display: false },
                ticks:  { color: dark ? '#A4A1A0' : '#605C5F', font: { size: 10 }, maxRotation: 45, minRotation: 45 },
                border: { color: dark ? 'rgb(255 250 245 / .12)' : 'rgb(20 19 24 / .12)' },
            },
            y: {
                beginAtZero: true,
                ticks:  { color: dark ? '#A4A1A0' : '#605C5F', font: { size: 11 }, precision: 0 },
                grid:   { color: dark ? 'rgb(255 250 245 / .07)' : 'rgb(20 19 24 / .07)' },
                border: { display: false },
            },
        },
    }), [dark]);

    const timeStr = updatedAt?.toLocaleTimeString() ?? '';

    if (loadingAccounts) {
        return (
            <div className="space-y-4">
                <div className="flex gap-2">{[0, 1, 2].map(i => <div key={i} className="h-11 w-44 animate-pulse rounded-xl bg-carbon-100" />)}</div>
                <div className="h-[320px] animate-pulse rounded-2xl bg-carbon-100" />
            </div>
        );
    }

    if (!accounts.length) {
        return (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-carbon-200 bg-card py-16 text-center">
                <span className="grid size-12 place-items-center rounded-2xl bg-carbon-100 text-carbon-400"><Plug size={20} /></span>
                <p className="text-sm text-carbon-500">{t('ins.noAccounts')}</p>
                <Link href="/integrations" className="inline-flex h-10 items-center rounded-lg bg-carbon-900 px-4 text-sm font-semibold text-carbon-0 hover:bg-carbon-800">
                    {t('ins.connect')}
                </Link>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-5">
            {/* Account picker + date range */}
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-wrap gap-2">
                    {accounts.map(account => (
                        <button
                            key={account.id}
                            onClick={() => setSelected(account.id)}
                            aria-pressed={selected === account.id}
                            className={cn(
                                'flex h-12 items-center gap-2.5 rounded-xl border bg-card pe-4 ps-2 transition-colors',
                                selected === account.id
                                    ? 'border-pulse-500 ring-2 ring-pulse-500/15'
                                    : 'border-carbon-200 hover:border-carbon-300',
                            )}
                        >
                            {account.profile_picture ? (
                                <img src={account.profile_picture} alt="" className="size-8 rounded-full object-cover" />
                            ) : (
                                <div className={`grid size-8 place-items-center rounded-full ${PROVIDER_COLORS[account.platform] ?? 'bg-pulse-600'} text-xs font-bold text-white`}>
                                    {account.name[0]}
                                </div>
                            )}
                            <span className="flex flex-col items-start leading-tight">
                                <span dir="auto" className="text-[13px] font-medium text-carbon-900">{account.name}</span>
                                <span className="text-[11px] capitalize text-carbon-500">{account.platform}</span>
                            </span>
                            {!account.supported ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-carbon-100 px-2 py-0.5 text-[10px] font-medium text-carbon-500">
                                    <Lock size={10} />{t('ins.locked')}
                                </span>
                            ) : account.needs_reconnect ? (
                                <span
                                    className="rounded-full bg-error-bg px-2 py-0.5 text-[10px] font-medium text-error"
                                    title={account.needs_reconnect}
                                >
                                    {t('ins.reconnect')}
                                </span>
                            ) : null}
                        </button>
                    ))}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                    <div role="tablist" className="flex gap-0.5 rounded-lg bg-carbon-100 p-0.5">
                        {RANGES.map(range => (
                            <button key={range} role="tab" aria-selected={days === range} onClick={() => setDays(range)} className={seg(days === range)}>
                                {t('ins.days').replace(':n', String(range))}
                            </button>
                        ))}
                    </div>

                    <button
                        onClick={() => load(true, true)}
                        disabled={refreshing || loading}
                        title={updatedAt ? t('ins.updated').replace(':time', timeStr) : t('ins.refresh')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-carbon-200 bg-card px-3 text-xs font-medium text-carbon-600 transition-colors hover:bg-carbon-50 hover:text-carbon-900 disabled:opacity-50"
                    >
                        <RefreshCw size={13} className={refreshing ? 'animate-spin' : undefined} />
                        {t('ins.refresh')}
                    </button>
                </div>
            </div>

            {updatedAt && (
                <p className="-mt-3 text-[11px] text-carbon-500">{t('ins.updatedHint').replace(':time', timeStr)}</p>
            )}

            {error && (
                <div className="rounded-xl border border-error-border bg-error-bg px-4 py-3 text-[13px] text-error">{error}</div>
            )}

            {/* Platforms whose insights permissions aren't in place yet get an
                explanation rather than an empty dashboard. */}
            {active && !active.supported ? (
                <div className={`${card} flex flex-col items-center gap-2.5 p-8 text-center`}>
                    <span className="grid size-12 place-items-center rounded-2xl bg-carbon-100 text-carbon-400"><Lock size={20} /></span>
                    <p className="text-body font-semibold text-carbon-900">{t('ins.notAvailable').replace(':name', active.name)}</p>
                    <p dir="auto" className="max-w-[540px] text-[13px] text-carbon-500">{active.requirement}</p>
                </div>
            ) : loading ? (
                <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3.5 md:grid-cols-5">{[0, 1, 2, 3, 4].map(i => <div key={i} className="h-[104px] animate-pulse rounded-2xl bg-carbon-100" />)}</div>
                    <div className="h-[360px] animate-pulse rounded-2xl bg-carbon-100" />
                </div>
            ) : data ? (
                <>
                    {data.refreshing ? (
                        <div className="flex items-start gap-2 rounded-xl border border-info-border bg-info-bg px-4 py-3 text-[13px] text-info">
                            <RefreshCw size={14} className="mt-0.5 shrink-0 animate-spin" />
                            {t('ins.tiktokRefreshing')}
                        </div>
                    ) : data.unavailable ? (
                        <div className={cn(
                            'flex items-start gap-2 rounded-xl border px-4 py-3 text-[13px]',
                            data.unavailable.reason === 'auth'
                                ? 'border-error-border bg-error-bg text-error'
                                : 'border-warning-border bg-warning-bg text-warning',
                        )}>
                            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                            <div>
                                <p dir="auto">{data.unavailable.message}</p>
                                {data.unavailable.reason === 'auth' && (
                                    <Link href="/integrations" className="mt-1 inline-block font-semibold underline">
                                        {t('ins.goReconnect')}
                                    </Link>
                                )}
                                {data.unavailable.retry_at && (
                                    <p className="mt-1 text-[12px] opacity-80">
                                        {t('ins.retrying').replace(':time', new Date(data.unavailable.retry_at).toLocaleString())}
                                    </p>
                                )}
                            </div>
                        </div>
                    ) : data.stale && (
                        <div className="flex items-start gap-2 rounded-xl border border-warning-border bg-warning-bg px-4 py-3 text-[13px] text-warning">
                            <Info size={14} className="mt-0.5 shrink-0" />
                            {t('ins.stale')}
                        </div>
                    )}

                    {/* KPI row — counter platforms show their own lifetime counters with growth. */}
                    {data.kpis?.length ? (
                        <div className={`grid grid-cols-2 gap-3.5 ${data.kpis.length > 4 ? 'md:grid-cols-3 xl:grid-cols-6' : 'md:grid-cols-4'}`}>
                            {data.kpis.map(kpi => {
                                const shown = compact(kpi.value);

                                return (
                                    <div key={kpi.key} className={card}>
                                        <p className="mb-2.5 text-xs font-medium text-carbon-500">{kpi.label}</p>
                                        <p
                                            className={`${sizeFor(shown, 'text-[28px]', 'text-[22px]', 'text-[18px]')} font-display font-bold leading-none tabular-nums text-carbon-900`}
                                            title={grouped.format(Math.round(kpi.value))}
                                        >
                                            {shown}
                                        </p>
                                        <p
                                            className={cn(
                                                'mt-2 text-[12px]',
                                                kpi.change === null || kpi.change === 0
                                                    ? 'text-carbon-500'
                                                    : kpi.change > 0 ? 'text-success' : 'text-error',
                                            )}
                                            title={kpi.since ? t('ins.changeSince').replace(':date', kpi.since) : undefined}
                                        >
                                            {kpi.change === null
                                                ? (kpi.change_label ?? t('ins.growthLater'))
                                                : `${kpi.change > 0 ? '▲ +' : kpi.change < 0 ? '▼ ' : ''}${grouped.format(kpi.change)} ${kpi.change_label ?? t('ins.inDays').replace(':n', String(days))}`}
                                        </p>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                    <div className="grid grid-cols-2 gap-3.5 md:grid-cols-5">
                        {([
                            { labelKey: 'ins.followers',    key: 'followers'     as const },
                            { labelKey: 'ins.reach',        key: 'reach'         as const },
                            { labelKey: 'ins.impressions',  key: 'impressions'   as const },
                            { labelKey: 'ins.engagement',   key: 'engagement'    as const },
                            { labelKey: 'ins.profileViews', key: 'profile_views' as const },
                        ]).map(stat => {
                            const value  = data.totals[stat.key];
                            const change = delta(value, data.previous[stat.key]);
                            const shown  = compact(value);

                            return (
                                <div key={stat.key} className={card}>
                                    <p className="mb-2.5 text-xs font-medium text-carbon-500">{t(stat.labelKey)}</p>
                                    <p
                                        className={`${sizeFor(shown, 'text-[28px]', 'text-[22px]', 'text-[18px]')} font-display font-bold leading-none tabular-nums text-carbon-900`}
                                        title={grouped.format(Math.round(value))}
                                    >
                                        {shown}
                                    </p>
                                    {change !== null && (
                                        <span className={cn(
                                            'mt-2.5 inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums',
                                            change >= 0 ? 'bg-success-bg text-success' : 'bg-error-bg text-error',
                                        )}>
                                            {change >= 0 ? '▲' : '▼'} {Math.abs(change).toFixed(1)}%
                                        </span>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                    )}

                    {data.note && (
                        <p dir="auto" className="text-[12px] text-carbon-500">{data.note}</p>
                    )}

                    {/* Trend */}
                    <div className={card}>
                        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                            <h2 className={h2}>{t('ins.trend')}</h2>
                            <div role="tablist" className="flex flex-wrap gap-0.5 rounded-lg bg-carbon-100 p-0.5">
                                {trendTabs.map(m => (
                                    <button key={m.key} role="tab" aria-selected={activeTab === m.key} onClick={() => setMetric(m.key)} className={seg(activeTab === m.key)}>
                                        {m.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {chartData ? (
                            <div className="h-[300px]" dir="ltr">
                                <Line data={chartData} options={chartOptions} />
                            </div>
                        ) : (
                            <p className="py-10 text-center text-[13px] text-carbon-500">{t('ins.noDaily')}</p>
                        )}
                    </div>

                    {/* Platform-specific figures the shared KPI row doesn't cover. */}
                    {data.extra.length > 0 && (
                        <div className={card}>
                            <h2 className={`${h2} mb-4`}>
                                {t('ins.more')}
                                <span className="ms-2 text-[12px] font-normal capitalize text-carbon-500">
                                    {active?.platform}
                                </span>
                                {data.extras_from && (
                                    <span className="ms-2 text-[12px] font-normal normal-case text-carbon-500">
                                        · {t('ins.asOf').replace(':time', new Date(data.extras_from).toLocaleString())}
                                    </span>
                                )}
                            </h2>
                            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
                                {data.extra.map(m => {
                                    const shown = formatExtra(m);

                                    return (
                                        <div key={m.key} className="min-w-0 rounded-xl border border-carbon-200 bg-carbon-50 p-3.5">
                                            <p className="mb-1.5 text-[11px] leading-tight text-carbon-500">{m.label}</p>
                                            <p className={`${sizeFor(shown, 'text-[20px]', 'text-[17px]', 'text-[15px]')} font-display font-bold leading-none tabular-nums text-carbon-900`}>
                                                {shown}
                                            </p>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* Demographics, traffic sources, rankings. */}
                    {data.breakdowns.length > 0 && (
                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                            {data.breakdowns.map(b => (
                                <BreakdownCard key={b.key} breakdown={b} />
                            ))}
                        </div>
                    )}
                </>
            ) : null}
        </div>
    );
}
