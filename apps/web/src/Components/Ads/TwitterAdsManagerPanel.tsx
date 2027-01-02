import { DateInput, NumberInput, Select } from '@components/Controls';
import { askFirst } from '@components/UI/Ask';
import { AdsScene } from '@/scenes/ads';
import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { ExternalLink, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { useTranslation } from '@hooks/useTranslation';
import { useToastStore } from '@stores/useToastStore';
import type { TwitterAdsStatus } from '@/Types';

// Same tokens as the LinkedIn panel; the translucent fills/borders use newTextColor so
// they stay visible on the light theme's white cards too.
const card = 'rounded-2xl border border-carbon-200 bg-card p-5';
const input = 
    'w-full rounded-lg border border-carbon-200 bg-card px-3 py-2.5 text-sm text-carbon-900 outline-none transition placeholder:text-carbon-400 focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5 disabled:opacity-60';
const btn = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-carbon-900 px-4 text-[13px] font-semibold text-carbon-0 transition hover:bg-carbon-800 disabled:opacity-50';
const ghost = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-carbon-200 bg-card px-3.5 text-[13px] font-medium text-carbon-700 transition hover:bg-carbon-50 hover:text-carbon-900 disabled:opacity-50';

// ── Campaign row actions. Kept identical to the other Ads Manager tabs. ──
const toggleBtn = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-carbon-900 px-3.5 text-[13px] font-semibold text-carbon-0 transition hover:bg-carbon-800 disabled:opacity-50';
const ghostAction = `${ghost} inline-flex items-center gap-[6px]`;
const label = 'text-[12px] text-carbon-500';

/** Status payload + the X-specific reason the Ads API could not be read. */
type Status = TwitterAdsStatus & { ads_api_error?: string | null };

// A campaign as it exists on X right now (mirrored via /api/twitter-ads-manager/campaigns).
interface RemoteCampaign {
    id: string;
    /** ACTIVE | PAUSED | DRAFT — X's entity_status, its on/off switch. */
    status: string;
    name: string;
    /** Why it isn't delivering (X's reasons_not_servable), or null. Not an on/off state. */
    effective_status: string | null;
    objective: string | null;
    daily_budget: number | null;     // minor units
    lifetime_budget: number | null;  // minor units
    currency?: string | null;
    created_time: string | null;
    updated_time: string | null;
}

interface FundingInstrument {
    id: string;
    name: string;
    description: string | null;
    currency: string | null;
    type: string | null;
}

interface PromotablePost {
    id: string;
    text: string;
    created_at: string | null;
}

interface LocationOption {
    key: string;
    name: string;
    country_code?: string | null;
}

// A campaign spec drafted by Claude. The AI can't pick the post or the funding
// instrument, so "Continue" moves it into the create form to finish there.
interface AiDraft {
    name: string;
    objective: string;
    daily_budget: number;
    total_budget: number;
    countries: string[];
    rationale: string;
}

interface CreateForm {
    name: string;
    objective: string;
    funding_instrument_id: string;
    daily_budget: string;
    total_budget: string;
    start_date: string;
    end_date: string;
    countries: LocationOption[];
    tweet_id: string;
    tweet_url: string;
}

const emptyForm = (): CreateForm => ({
    name: '',
    objective: 'ENGAGEMENTS',
    funding_instrument_id: '',
    daily_budget: '10',
    total_budget: '',
    start_date: '',
    end_date: '',
    countries: [],
    tweet_id: '',
    tweet_url: '',
});

const OBJECTIVE_LABELS: Record<string, string> = {
    REACH: 'Reach',
    ENGAGEMENTS: 'Engagements',
    WEBSITE_CLICKS: 'Website traffic',
    FOLLOWERS: 'Followers',
    VIDEO_VIEWS: 'Video views',
    APP_INSTALLS: 'App installs',
    APP_ENGAGEMENTS: 'App re-engagements',
    WEBSITE_CONVERSIONS: 'Website conversions',
    PREROLL_VIEWS: 'Pre-roll views',
};

/** Objectives that can be created from this tab. */
const OBJECTIVES = ['REACH', 'ENGAGEMENTS', 'WEBSITE_CLICKS', 'VIDEO_VIEWS'];

const STATUS_STYLE: Record<string, string> = {
    ACTIVE: 'bg-success-bg text-success',
    PAUSED: 'bg-warning-bg text-warning dark:text-warning',
    DRAFT:  'bg-carbon-100 text-carbon-500',
};

// Insight chips, in display order.
const METRICS: { key: string; label: string; kind?: 'money' | 'pct' }[] = [
    { key: 'impressions', label: 'impressions' },
    { key: 'engagements', label: 'engagements' },
    { key: 'clicks', label: 'clicks' },
    { key: 'link_clicks', label: 'link clicks' },
    { key: 'spend', label: 'spend', kind: 'money' },
    { key: 'ctr', label: 'CTR', kind: 'pct' },
    { key: 'cpc', label: 'CPC', kind: 'money' },
    { key: 'cpm', label: 'CPM', kind: 'money' },
    { key: 'video_views', label: 'video views' },
    { key: 'follows', label: 'follows' },
];

const money = (minor: number | null) => (minor === null ? null : (minor / 100).toLocaleString());

/** Whether a campaign is switched on — X's entity_status alone decides the toggle. */
const isLive = (c: RemoteCampaign) => c.status === 'ACTIVE';

const Spinner = () => (
    <svg className="animate-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" className="opacity-25" />
        <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
    </svg>
);

/**
 * X Ads Manager (ads.x.com) can't be embedded, so — like the other tabs — it opens in
 * a centered popup on the user's own X session; when it closes we re-sync our mirror.
 */
function openXAdsManager(opts?: { onClose?: () => void }) {
    const w    = Math.min(1280, window.screen.availWidth - 80);
    const h    = Math.min(860, window.screen.availHeight - 80);
    const left = Math.max(0, window.screenX + (window.outerWidth - w) / 2);
    const top  = Math.max(0, window.screenY + (window.outerHeight - h) / 2);
    const win  = window.open('https://ads.x.com/', 'x_ads_manager', `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
    if (win && opts?.onClose) {
        const timer = window.setInterval(() => {
            if (win.closed) { window.clearInterval(timer); opts.onClose?.(); }
        }, 800);
    }
    return win;
}

const errMsg = (e: unknown, fallback: string) =>
    (axios.isAxiosError(e) ? e.response?.data?.message : null) ?? fallback;

export default function TwitterAdsManagerPanel() {
    const { t } = useTranslation();
    const showToast = useToastStore((s) => s.show);

    const [loading, setLoading]     = useState(true);
    const [status, setStatus]       = useState<Status | null>(null);
    const [campaigns, setCampaigns] = useState<RemoteCampaign[]>([]);
    const [syncing, setSyncing]     = useState(false);
    const [error, setError]         = useState<string | null>(null);
    const mounted = useRef(true);
    useEffect(() => () => { mounted.current = false; }, []);

    const sync = async (adAccountId?: string, quiet = false) => {
        setSyncing(true);
        if (!quiet) setError(null);
        try {
            const { data } = await axios.get('/api/twitter-ads-manager/campaigns',
                adAccountId ? { params: { ad_account_id: adAccountId } } : undefined);
            if (!mounted.current) return;
            setCampaigns(data.campaigns ?? []);
        } catch (e) {
            if (!mounted.current) return;
            setError(errMsg(e, 'Could not load campaigns from X'));
        } finally {
            if (mounted.current) setSyncing(false);
        }
    };

    const loadStatus = async (refresh = false) => {
        const { data } = await axios.get('/api/twitter-ads-manager/status', refresh ? { params: { refresh: 1 } } : undefined);
        if (!mounted.current) return null;
        setStatus(data);
        return data as Status;
    };

    useEffect(() => {
        (async () => {
            try {
                const data = await loadStatus();
                if (data?.connected && data.selected_account) await sync(data.selected_account);
            } catch (e) {
                if (mounted.current) setError(errMsg(e, 'Could not load the X Ads connection'));
            } finally {
                if (mounted.current) setLoading(false);
            }
        })();
    }, []);

    // Header "Sync": re-read the ad accounts from X too (picks up a newly approved
    // Ads API access or a new ads account), then the campaigns.
    const fullSync = async () => {
        setSyncing(true);
        setError(null);
        try {
            const data = await loadStatus(true);
            if (data?.selected_account) await sync(data.selected_account, true);
        } catch (e) {
            setError(errMsg(e, 'Could not sync with X'));
        } finally {
            if (mounted.current) setSyncing(false);
        }
    };

    const selectAccount = async (id: string) => {
        setError(null);
        try {
            await axios.post('/api/twitter-ads-manager/select-account', { ad_account_id: id });
            setStatus((s) => (s ? { ...s, selected_account: id } : s));
            setFunding(null);
            setPosts(null);
            await sync(id);
        } catch (e) {
            setError(errMsg(e, 'Could not switch the ad account'));
        }
    };

    // Re-sync when the user closes the popup — whatever they did in X Ads Manager shows up here.
    const afterPopup = () => {
        const acct = status?.selected_account;
        if (acct) {
            sync(acct, true);
            showToast('Synced campaigns from X.', 'success');
        }
    };

    // Which campaign is toggling and to which state (see the LinkedIn panel for why the
    // target state is carried here rather than derived from the row).
    const [toggling, setToggling] = useState<{ id: string; next: 'ACTIVE' | 'PAUSED' } | null>(null);

    const toggleStatus = async (c: RemoteCampaign) => {
        const next = isLive(c) ? 'PAUSED' : 'ACTIVE';
        if (next === 'ACTIVE' && !(await askFirst({ title: `Launch "${c.name}"?`, text: 'It goes live on X and starts spending its budget.', action: 'Launch', calm: true }))) return;
        setToggling({ id: c.id, next });
        setError(null);
        try {
            await axios.post(`/api/twitter-ads-manager/campaigns/${c.id}/status`, { status: next });
            setCampaigns((list) => list.map((x) => (x.id === c.id ? { ...x, status: next } : x)));
            showToast(next === 'ACTIVE' ? 'Campaign is now live.' : 'Campaign paused.', 'success');
            if (status?.selected_account) await sync(status.selected_account, true);
        } catch (e) {
            setError(errMsg(e, 'Could not update the campaign'));
            if (status?.selected_account) await sync(status.selected_account, true);
        } finally {
            setToggling(null);
        }
    };

    const [insights, setInsights] = useState<Record<string, Record<string, number>>>({});
    const [loadingInsights, setLoadingInsights] = useState<string | null>(null);

    const loadInsights = async (c: RemoteCampaign) => {
        setError(null);
        setLoadingInsights(c.id);
        try {
            const { data } = await axios.get(`/api/twitter-ads-manager/campaigns/${c.id}/insights`);
            setInsights((m) => ({ ...m, [c.id]: Array.isArray(data) ? {} : (data ?? {}) }));
        } catch (e) {
            setError(errMsg(e, 'No insights yet'));
        } finally {
            setLoadingInsights(null);
        }
    };

    const [removing, setRemoving] = useState<string | null>(null);

    const remove = async (c: RemoteCampaign) => {
        if (!(await askFirst({ title: `Pause "${c.name}"?`, text: "X doesn't let apps delete campaigns. It will be PAUSED on X so it stops spending; you can then delete it at ads.x.com.", action: 'Pause' }))) return;
        setRemoving(c.id);
        setError(null);
        try {
            const res = await axios.delete(`/api/twitter-ads-manager/campaigns/${c.id}`);
            setCampaigns((list) => list.map((x) => (x.id === c.id ? { ...x, status: 'PAUSED' } : x)));
            showToast(res.data?.message ?? 'Campaign paused on X.', 'success');
        } catch (e) {
            setError(errMsg(e, 'Could not delete the campaign'));
        } finally {
            setRemoving(null);
        }
    };

    // ── Create form ──
    const [createOpen, setCreateOpen] = useState(false);
    const [form, setForm]             = useState<CreateForm>(emptyForm);
    const [creating, setCreating]     = useState(false);
    const [funding, setFunding]       = useState<FundingInstrument[] | null>(null);
    const [posts, setPosts]           = useState<PromotablePost[] | null>(null);
    const [lookupBusy, setLookupBusy] = useState(false);
    const [lookupError, setLookupError] = useState<string | null>(null);

    const patch = (p: Partial<CreateForm>) => setForm((f) => ({ ...f, ...p }));

    /** Funding instruments + promotable posts for the selected account (once per account). */
    const loadFormData = async () => {
        if (funding !== null && posts !== null) return;
        setLookupBusy(true);
        setLookupError(null);
        const params = status?.selected_account ? { ad_account_id: status.selected_account } : undefined;
        const [fi, pp] = await Promise.allSettled([
            axios.get('/api/twitter-ads-manager/funding-instruments', { params }),
            axios.get('/api/twitter-ads-manager/promotable-posts', { params }),
        ]);
        if (!mounted.current) return;
        if (fi.status === 'fulfilled') {
            const list: FundingInstrument[] = fi.value.data ?? [];
            setFunding(list);
            setForm((f) => (f.funding_instrument_id || !list[0] ? f : { ...f, funding_instrument_id: list[0].id }));
        } else {
            setFunding([]);
            setLookupError(errMsg(fi.reason, 'Could not load funding instruments'));
        }
        if (pp.status === 'fulfilled') {
            setPosts(pp.value.data ?? []);
        } else {
            setPosts([]);
            setLookupError((prev) => prev ?? errMsg(pp.reason, 'Could not load your posts'));
        }
        setLookupBusy(false);
    };

    const openCreate = (prefill?: Partial<CreateForm>) => {
        setForm({ ...emptyForm(), ...prefill, funding_instrument_id: funding?.[0]?.id ?? '' });
        setCreateOpen(true);
        setAiOpen(false);
        setError(null);
        loadFormData();
    };

    // Country search (debounced).
    const [countryQuery, setCountryQuery] = useState('');
    const [countryResults, setCountryResults] = useState<LocationOption[]>([]);
    const [countrySearching, setCountrySearching] = useState(false);

    useEffect(() => {
        const q = countryQuery.trim();
        if (q.length < 2) { setCountryResults([]); return; }
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            setCountrySearching(true);
            try {
                const { data } = await axios.get('/api/twitter-ads-manager/locations', { params: { q } });
                if (!cancelled) setCountryResults(data ?? []);
            } catch {
                if (!cancelled) setCountryResults([]);
            } finally {
                if (!cancelled) setCountrySearching(false);
            }
        }, 350);
        return () => { cancelled = true; window.clearTimeout(timer); };
    }, [countryQuery]);

    const addCountry = (loc: LocationOption) => {
        setForm((f) => (f.countries.some((c) => c.key === loc.key) ? f : { ...f, countries: [...f.countries, loc] }));
        setCountryQuery('');
        setCountryResults([]);
    };

    const needsPost = true; // X's Ads MCP promotes posts only (no promoted accounts)

    const submitCreate = async () => {
        if (!form.name.trim()) { setError('Give the campaign a name.'); return; }
        if (!form.funding_instrument_id) { setError('Pick a funding instrument — add one at ads.x.com if the list is empty.'); return; }
        if (needsPost && !form.tweet_id && !form.tweet_url.trim()) { setError('Pick a post to promote, or paste the URL of one of your posts.'); return; }

        setCreating(true);
        setError(null);
        try {
            await axios.post('/api/twitter-ads-manager/campaigns', {
                ad_account_id: status?.selected_account ?? undefined,
                name: form.name.trim(),
                objective: form.objective,
                funding_instrument_id: form.funding_instrument_id,
                daily_budget: Number(form.daily_budget),
                total_budget: form.total_budget ? Number(form.total_budget) : undefined,
                start_date: form.start_date || undefined,
                end_date: form.end_date || undefined,
                countries: form.countries.map((c) => c.key),
                tweet_id: needsPost && form.tweet_id ? form.tweet_id : undefined,
                tweet_url: needsPost && !form.tweet_id && form.tweet_url.trim() ? form.tweet_url.trim() : undefined,
            });
            showToast('Campaign created (paused) — launch it when you are ready.', 'success');
            setCreateOpen(false);
            setForm(emptyForm());
            if (status?.selected_account) sync(status.selected_account, true);
        } catch (e) {
            setError(errMsg(e, 'Could not create the campaign'));
            // A partial failure may still have created the campaign on X — show it.
            if (status?.selected_account) sync(status.selected_account, true);
        } finally {
            setCreating(false);
        }
    };

    // ── AI drafting (Claude) ──
    const [aiOpen, setAiOpen]           = useState(false);
    const [aiPrompt, setAiPrompt]       = useState('');
    const [aiLoading, setAiLoading]     = useState(false);
    const [draft, setDraft]             = useState<AiDraft | null>(null);
    const [aiResolving, setAiResolving] = useState(false);

    const generateDraft = async () => {
        if (aiPrompt.trim().length < 10) { setError('Describe the campaign in a sentence or two first.'); return; }
        setAiLoading(true);
        setError(null);
        try {
            const { data } = await axios.post('/api/twitter-ads-manager/ai-draft', { prompt: aiPrompt });
            setDraft(data);
        } catch (e) {
            setError(errMsg(e, 'Could not draft the campaign'));
        } finally {
            setAiLoading(false);
        }
    };

    /** Move the draft into the create form, resolving country names to X location keys. */
    const applyDraft = async () => {
        if (!draft) return;
        setAiResolving(true);
        const countries: LocationOption[] = [];
        for (const name of draft.countries.slice(0, 10)) {
            try {
                const { data } = await axios.get('/api/twitter-ads-manager/locations', { params: { q: name } });
                const list: LocationOption[] = data ?? [];
                const match = list.find((l) => l.name.toLowerCase() === name.toLowerCase()) ?? list[0];
                if (match && !countries.some((c) => c.key === match.key)) countries.push(match);
            } catch {
                // unresolved names are skipped — the user can add them in the form
            }
        }
        setAiResolving(false);
        openCreate({
            name: draft.name,
            objective: OBJECTIVES.includes(draft.objective) ? draft.objective : 'ENGAGEMENTS',
            daily_budget: String(draft.daily_budget || 10),
            total_budget: draft.total_budget ? String(draft.total_budget) : '',
            countries,
        });
        setDraft(null);
        setAiPrompt('');
        showToast('Draft moved into the create form — pick the post to promote, then create.', 'success');
    };

    if (loading) {
        return (
            <>
                <div className="flex flex-col gap-4"><div className="h-20 w-2/3 animate-pulse rounded-2xl bg-carbon-100" /><div className="h-24 animate-pulse rounded-2xl bg-carbon-100" /><div className="h-40 animate-pulse rounded-2xl bg-carbon-100" /></div>
            </>
        );
    }

    const accounts = status?.ad_accounts ?? [];
    const selected = status?.selected_account ?? null;
    const account  = accounts.find((a) => a.id === selected) ?? null;
    const currency = account?.currency ?? funding?.find((f) => f.id === form.funding_instrument_id)?.currency ?? '';

    const fmtMetric = (kind: 'money' | 'pct' | undefined, v: number) => {
        if (kind === 'pct') return `${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;
        if (kind === 'money') return `${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency ? ` ${currency}` : ''}`;
        return v.toLocaleString();
    };

    return (
        <>
            <div className="flex flex-col gap-4">
                <div className="mb-2 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                    <div className="min-w-0">
                        <div className="mb-1.5 font-mono text-xs uppercase tracking-[1.5px] text-carbon-500">{t('page.eyebrow.ads')}</div>
                        <h1 className="font-display text-2xl font-bold tracking-[-0.6px] text-carbon-900 sm:text-3xl">{t('app.twitterAdsManager')}</h1>
                        <p dir="auto" className="mt-1.5 max-w-2xl text-body-sm text-carbon-500">{t('ads.sub.x')}</p>
                    </div>
                    {status?.connected && (
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <button className={`${ghost} inline-flex items-center gap-[6px]`} disabled={syncing} onClick={fullSync}>
                                {syncing ? <><Spinner /> {t('ads.syncing')}</> : <><RefreshCw size={14} /> {t('ads.sync')}</>}
                            </button>
                            <button className={ghost} onClick={() => openXAdsManager({ onClose: afterPopup })}>
                                <ExternalLink size={14} /> {t('ads.openX')}
                            </button>
                            {selected && (
                                <>
                                    <button className={ghost} onClick={() => { setAiOpen((v) => !v); setCreateOpen(false); setError(null); }}><Sparkles size={14} /> {t('ads.draftAi')}</button>
                                    <button className={btn} onClick={() => (createOpen ? setCreateOpen(false) : openCreate())}><Plus size={14} /> {t('ads.createCampaign')}</button>
                                </>
                            )}
                        </div>
                    )}
                </div>

                {error && (
                    <div className="bg-error-bg border border-error-border rounded-xl px-4 py-3 text-[13px] text-error dark:text-error break-words">
                        {error}
                    </div>
                )}

                {/* ── Not connected ── */}
                {!status?.connected && (
                    <div className={`${card} text-center`}>
                        <p dir="auto" className="text-body font-bold text-carbon-900">{t('ads.none.twitter')}</p>
                        <p dir="auto" className="text-[13px] text-carbon-500 mt-[4px] mb-[14px] max-w-[560px] mx-auto">{t('ads.none.twitterBody')}</p>
                        <button className={btn} onClick={() => { window.location.href = '/integrations'; }}>{t('ads.connect.twitter')}</button>
                    </div>
                )}

                {/* ── Ads API access problem (e.g. the app's Ads API access is still pending) ── */}
                {status?.connected && status.ads_api_error && (
                    <div className={`${card} border border-warning-border`}>
                        <p dir="auto" className="text-body font-bold text-carbon-900">X Ads API access is not available yet</p>
                        <p dir="auto" className="text-[13px] text-carbon-600 mt-[6px]">
                            To manage campaigns from here, two things are needed: <b>(1)</b> the MayaOS Ads developer
                            app must be approved for X Ads API access (apply in the X developer portal), and <b>(2)</b> the
                            connected X account needs an ads account at{' '}
                            <a href="https://ads.x.com/" target="_blank" rel="noreferrer" className="underline">ads.x.com</a>{' '}
                            with an active funding instrument (payment method). Once both are in place, press Sync.
                        </p>
                        <p dir="auto" className="text-[12px] text-warning dark:text-warning mt-[8px] break-words">X said: {status.ads_api_error}</p>
                    </div>
                )}

                {/* ── Connected but no ad accounts ── */}
                {status?.connected && accounts.length === 0 && !status.ads_api_error && (
                    <div className={`${card} text-center`}>
                        <p dir="auto" className="text-body font-bold text-carbon-900">No ad account detected</p>
                        <p dir="auto" className="text-[13px] text-carbon-500 mt-[4px] mb-[14px] max-w-[560px] mx-auto">
                            The connected X account has no ads accounts. Set one up at ads.x.com (with a payment method),
                            then press Sync — or connect a different X account on the Integrations page.
                        </p>
                        <button className={btn} onClick={() => { window.location.href = '/integrations'; }}>Manage integrations</button>
                    </div>
                )}

                {/* ── Ad-account selector ── */}
                {status?.connected && accounts.length > 0 && (
                    <div className={card}>
                        <div className="flex items-center justify-between gap-[12px] flex-wrap">
                            <div>
                                <div className="text-[12px] text-carbon-500">
                                    {accounts.length} ad account{accounts.length === 1 ? '' : 's'}
                                    {' · '}{campaigns.length} campaign{campaigns.length === 1 ? '' : 's'} on X
                                </div>
                                <div className="text-[13px] text-carbon-900 mt-[6px]">Showing campaigns for</div>
                            </div>
                            <Select
                                className={`${input} max-w-[380px]`}
                                value={selected ?? ''}
                                onChange={(e) => selectAccount(e.target.value)}
                            >
                                <option value="" disabled>Select an ad account…</option>
                                {accounts.map((a) => (
                                    <option key={a.id} value={a.id} disabled={a.disabled}>
                                        {a.name} ({a.id}){a.currency ? ` · ${a.currency}` : ''}{a.timezone ? ` · ${a.timezone}` : ''}{a.disabled ? ' — disabled' : ''}
                                    </option>
                                ))}
                            </Select>
                        </div>
                    </div>
                )}

                {/* ── AI drafting panel ── */}
                {aiOpen && status?.connected && selected && (
                    <div className={`${card} flex flex-col gap-[12px]`}>
                        <div className="text-body font-bold text-carbon-900">Draft a campaign with AI</div>
                        <p dir="auto" className="text-[12px] text-carbon-500">
                            Describe what you want to promote and to whom. Claude drafts the spec — you review it, pick the
                            post to promote, and create it. Campaigns are always created <b>paused</b>.
                        </p>
                        <textarea
                            className={`${input} min-h-[80px] resize-y`}
                            value={aiPrompt}
                            onChange={(e) => setAiPrompt(e.target.value)}
                            placeholder="Boost engagement on our new product launch post in Saudi Arabia and the UAE, $20/day for two weeks"
                        />
                        <div className="flex items-center gap-[8px]">
                            <button className={btn} disabled={aiLoading} onClick={generateDraft}>
                                {aiLoading ? 'Drafting…' : 'Generate draft'}
                            </button>
                            <button className={ghost} onClick={() => { setAiOpen(false); setDraft(null); setError(null); }}>Cancel</button>
                        </div>

                        {draft && (
                            <div className="flex flex-col gap-[12px] border-t border-carbon-200 pt-[12px]">
                                {draft.rationale && (
                                    <div className="text-[12px] text-carbon-500 bg-carbon-100 rounded-[8px] px-[12px] py-[9px]">
                                        {draft.rationale}
                                    </div>
                                )}

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-[12px]">
                                    <label className="flex flex-col gap-[6px]">
                                        <span className={label}>Campaign name</span>
                                        <input className={input} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                                    </label>
                                    <label className="flex flex-col gap-[6px]">
                                        <span className={label}>Objective</span>
                                        <Select className={input} value={draft.objective} onChange={(e) => setDraft({ ...draft, objective: e.target.value })}>
                                            {OBJECTIVES.map((o) => <option key={o} value={o}>{OBJECTIVE_LABELS[o]}</option>)}
                                        </Select>
                                    </label>
                                    <label className="flex flex-col gap-[6px]">
                                        <span className={label}>Daily budget{currency ? ` (${currency})` : ''}</span>
                                        <NumberInput className={input} min={1} value={draft.daily_budget} onChange={(e) => setDraft({ ...draft, daily_budget: Number(e.target.value) })} />
                                    </label>
                                    <label className="flex flex-col gap-[6px]">
                                        <span className={label}>Countries (names, comma separated — empty = worldwide)</span>
                                        <input
                                            className={input}
                                            value={draft.countries.join(', ')}
                                            onChange={(e) => setDraft({ ...draft, countries: e.target.value.split(',').map((c) => c.trim()).filter(Boolean) })}
                                        />
                                    </label>
                                </div>

                                <div className="flex items-center gap-[8px]">
                                    <button className={`${btn} inline-flex items-center gap-[6px]`} disabled={aiResolving} onClick={applyDraft}>
                                        {aiResolving && <Spinner />}
                                        {aiResolving ? 'Preparing…' : 'Continue — pick the post →'}
                                    </button>
                                    <button className={ghost} disabled={aiResolving} onClick={() => setDraft(null)}>Discard draft</button>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* ── Create form ── */}
                {createOpen && status?.connected && selected && (
                    <div className={`${card} flex flex-col gap-[14px]`}>
                        <div className="flex items-center justify-between gap-[8px]">
                            <div className="text-body font-bold text-carbon-900">Create a campaign</div>
                            {lookupBusy && <span className="text-[12px] text-carbon-500 inline-flex items-center gap-[6px]"><Spinner /> Loading account data…</span>}
                        </div>
                        <p dir="auto" className="text-[12px] text-carbon-500">
                            Creates the campaign, its line item, the location targeting and the promoted post on X — all
                            <b> paused</b>. Nothing spends until you press Launch.
                        </p>

                        {lookupError && (
                            <div className="text-[12px] text-warning dark:text-warning bg-warning-bg rounded-[8px] px-[12px] py-[8px] break-words">
                                {lookupError}
                            </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-[12px]">
                            <label className="flex flex-col gap-[6px]">
                                <span className={label}>Campaign name</span>
                                <input className={input} value={form.name} maxLength={255} onChange={(e) => patch({ name: e.target.value })} placeholder="Summer launch — engagement" />
                            </label>

                            <label className="flex flex-col gap-[6px]">
                                <span className={label}>Objective</span>
                                <Select className={input} value={form.objective} onChange={(e) => patch({ objective: e.target.value })}>
                                    {OBJECTIVES.map((o) => <option key={o} value={o}>{OBJECTIVE_LABELS[o]}</option>)}
                                </Select>
                            </label>

                            <label className="flex flex-col gap-[6px] md:col-span-2">
                                <span className={label}>Funding instrument</span>
                                <Select
                                    className={input}
                                    value={form.funding_instrument_id}
                                    onChange={(e) => patch({ funding_instrument_id: e.target.value })}
                                    disabled={funding === null}
                                >
                                    {funding === null && <option value="">Loading…</option>}
                                    {funding !== null && funding.length === 0 && <option value="">No active funding instrument — add a payment method at ads.x.com</option>}
                                    {(funding ?? []).map((f) => (
                                        <option key={f.id} value={f.id}>
                                            {f.name}{f.type ? ` · ${f.type.replace(/_/g, ' ').toLowerCase()}` : ''}{f.currency ? ` · ${f.currency}` : ''}
                                        </option>
                                    ))}
                                </Select>
                            </label>

                            <label className="flex flex-col gap-[6px]">
                                <span className={label}>Daily budget{currency ? ` (${currency})` : ''}</span>
                                <NumberInput className={input} min={1} step="0.01" value={form.daily_budget} onChange={(e) => patch({ daily_budget: e.target.value })} />
                            </label>

                            <label className="flex flex-col gap-[6px]">
                                <span className={label}>Total budget{currency ? ` (${currency})` : ''} — optional</span>
                                <NumberInput className={input} min={1} step="0.01" value={form.total_budget} onChange={(e) => patch({ total_budget: e.target.value })} placeholder="No cap" />
                            </label>

                            <label className="flex flex-col gap-[6px]">
                                <span className={label}>Start date — optional (default: now)</span>
                                <DateInput className={input} type="date" value={form.start_date} onChange={(e) => patch({ start_date: e.target.value })} />
                            </label>

                            <label className="flex flex-col gap-[6px]">
                                <span className={label}>End date — optional</span>
                                <DateInput className={input} type="date" value={form.end_date} min={form.start_date || undefined} onChange={(e) => patch({ end_date: e.target.value })} />
                            </label>
                        </div>

                        {/* Country targeting */}
                        <div className="flex flex-col gap-[6px]">
                            <span className={label}>Countries — optional (empty = worldwide)</span>
                            {form.countries.length > 0 && (
                                <div className="flex flex-wrap gap-[6px]">
                                    {form.countries.map((c) => (
                                        <span key={c.key} className="inline-flex items-center gap-[6px] bg-carbon-100 text-carbon-900 rounded-[999px] px-[10px] py-[4px] text-[12px]">
                                            {c.name}
                                            <button
                                                type="button"
                                                className="text-carbon-500 hover:text-carbon-900"
                                                aria-label={`Remove ${c.name}`}
                                                onClick={() => patch({ countries: form.countries.filter((x) => x.key !== c.key) })}
                                            >
                                                ×
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            )}
                            <div className="relative">
                                <input
                                    className={input}
                                    value={countryQuery}
                                    onChange={(e) => setCountryQuery(e.target.value)}
                                    placeholder="Search a country…"
                                />
                                {countrySearching && (
                                    <span className="absolute right-[12px] top-[12px] text-carbon-500"><Spinner /></span>
                                )}
                                {countryResults.length > 0 && (
                                    <div className="absolute z-10 left-0 right-0 mt-[4px] bg-card border border-carbon-200 rounded-[8px] shadow-lg max-h-[240px] overflow-y-auto">
                                        {countryResults.map((r) => (
                                            <button
                                                key={r.key}
                                                type="button"
                                                className="block w-full text-left px-[12px] py-[8px] text-[13px] text-carbon-900 hover:bg-carbon-100"
                                                onClick={() => addCountry(r)}
                                            >
                                                {r.name}{r.country_code ? <span className="text-carbon-500"> · {r.country_code}</span> : null}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Post to promote */}
                        {needsPost ? (
                            <div className="flex flex-col gap-[6px]">
                                <span className={label}>Post to promote</span>
                                <Select
                                    className={input}
                                    value={form.tweet_id}
                                    onChange={(e) => patch({ tweet_id: e.target.value, tweet_url: e.target.value ? '' : form.tweet_url })}
                                    disabled={posts === null}
                                >
                                    <option value="">{posts === null ? 'Loading your posts…' : posts.length === 0 ? 'No recent posts found — paste a post URL below' : 'Choose one of your recent posts…'}</option>
                                    {(posts ?? []).map((p) => (
                                        <option key={p.id} value={p.id}>
                                            {p.created_at ? `${p.created_at.slice(0, 10)} — ` : ''}{(p.text || `Post ${p.id}`).replace(/\s+/g, ' ').slice(0, 110)}
                                        </option>
                                    ))}
                                </Select>
                                <span className="text-[12px] text-carbon-500">or paste a post URL</span>
                                <input
                                    className={input}
                                    value={form.tweet_url}
                                    disabled={!!form.tweet_id}
                                    onChange={(e) => patch({ tweet_url: e.target.value })}
                                    placeholder="https://x.com/yourhandle/status/1234567890"
                                />
                            </div>
                        ) : (
                            <div className="text-[12px] text-carbon-500 bg-carbon-100 rounded-[8px] px-[12px] py-[9px]">
                                Followers campaigns promote the X account itself — no post needed.
                            </div>
                        )}

                        <div className="flex items-center gap-[8px]">
                            <button className={`${btn} inline-flex items-center gap-[6px]`} disabled={creating} onClick={submitCreate}>
                                {creating && <Spinner />}
                                {creating ? 'Creating…' : 'Create campaign (paused)'}
                            </button>
                            <button className={ghost} disabled={creating} onClick={() => { setCreateOpen(false); setError(null); }}>Cancel</button>
                        </div>
                    </div>
                )}

                {/* ── Campaign list ── */}
                {status?.connected && accounts.length > 0 && campaigns.length === 0 && !syncing && (
                    <div className={`${card} text-center text-[13px] text-carbon-500`}>
                        No campaigns on this ad account yet. Create one, or draft one with AI.
                    </div>
                )}

                <AdsScene campaigns={campaigns} live={(id) => campaigns.some((c) => c.id === id && isLive(c))} insights={insights} />

                {campaigns.map((c) => {
                    const live         = isLive(c);
                    const busy         = toggling?.id === c.id;
                    const insightsBusy = loadingInsights === c.id;
                    const removeBusy   = removing === c.id;
                    const metrics      = insights[c.id];
                    return (
                        <div key={c.id} id={`campaign-${c.id}`} className={`${card} flex flex-col gap-[10px]`}>
                            <div className="flex items-start justify-between gap-[12px] flex-wrap">
                                <div>
                                    <div className="flex items-center gap-[8px] flex-wrap">
                                        <span className="text-body font-bold text-carbon-900">{c.name}</span>
                                        <span className={`px-[8px] py-[2px] rounded-[999px] text-[11px] font-[600] ${STATUS_STYLE[c.status] ?? 'bg-carbon-100 text-carbon-500'}`}>
                                            {c.status}
                                        </span>
                                        {c.effective_status && (
                                            <span className="text-[11px] text-carbon-500">{c.effective_status}</span>
                                        )}
                                    </div>
                                    <div dir="auto" className="text-[12px] text-carbon-500 mt-[4px]">
                                        {c.objective ? (OBJECTIVE_LABELS[c.objective] ?? c.objective) : '—'}
                                        {c.daily_budget !== null && ` · ${money(c.daily_budget)}${c.currency ? ` ${c.currency}` : ''}/day`}
                                        {c.lifetime_budget !== null && ` · ${money(c.lifetime_budget)}${c.currency ? ` ${c.currency}` : ''} total`}
                                        {` · id ${c.id}`}
                                    </div>
                                </div>
                                <div className="flex items-center gap-[8px] shrink-0 flex-wrap">
                                    <button className={toggleBtn} disabled={busy} onClick={() => toggleStatus(c)}>
                                        {busy && <Spinner />}
                                        {busy
                                            ? (toggling?.next === 'ACTIVE' ? t('ads.launching') : t('ads.pausing'))
                                            : (live ? t('ads.pause') : t('ads.launch'))}
                                    </button>
                                    <button className={ghostAction} disabled={insightsBusy} onClick={() => loadInsights(c)}>
                                        {insightsBusy && <Spinner />}
                                        {insightsBusy ? t('ads.loading') : t('ads.insights')}
                                    </button>
                                    <button className={ghost} onClick={() => openXAdsManager({ onClose: afterPopup })}> {t('ads.open')} <ExternalLink size={12} /></button>
                                    <button className={ghostAction} disabled={busy || removeBusy} onClick={() => remove(c)}>
                                        {removeBusy && <Spinner />}
                                        {removeBusy ? t('ads.deleting') : t('ads.delete')}
                                    </button>
                                </div>
                            </div>

                            {metrics && (
                                <div className="flex flex-wrap gap-[14px] text-[12px] text-carbon-600 border-t border-carbon-200 pt-[10px]">
                                    {Object.keys(metrics).length === 0 && <span className="text-carbon-500">No delivery data in the last 30 days yet.</span>}
                                    {Object.keys(metrics).length > 0 && METRICS.filter((m) => typeof metrics[m.key] === 'number').map((m) => (
                                        <span key={m.key}><b className="text-carbon-900">{fmtMetric(m.kind, metrics[m.key])}</b> {m.label}</span>
                                    ))}
                                    {Object.keys(metrics).length > 0 && <span className="text-carbon-400">· last 30 days</span>}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </>
    );
}
