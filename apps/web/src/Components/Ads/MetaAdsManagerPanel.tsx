import { NumberInput, Select, TextArea } from '@components/Controls';
import { askFirst } from '@components/UI/Ask';
import { AdsScene } from '@/scenes/ads';
import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { ExternalLink, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { useTranslation } from '@hooks/useTranslation';
import { useToastStore } from '@stores/useToastStore';
import type { MetaAdsStatus } from '@/Types';

const card = 'rounded-2xl border border-carbon-200 bg-card p-5';
const input = 
    'w-full rounded-lg border border-carbon-200 bg-card px-3 py-2.5 text-sm text-carbon-900 outline-none transition placeholder:text-carbon-400 focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5 disabled:opacity-60';
const btn = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-carbon-900 px-4 text-[13px] font-semibold text-carbon-0 transition hover:bg-carbon-800 disabled:opacity-50';
const ghost = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-carbon-200 bg-card px-3.5 text-[13px] font-medium text-carbon-700 transition hover:bg-carbon-50 hover:text-carbon-900 disabled:opacity-50';

// ── Campaign row actions. Kept identical to TikTokAdsManager.tsx so the two tabs match. ──
// The primary action on a row, whichever way it points: Launch and Pause share one
// style so the button stays visually fixed and only its label changes.
const toggleBtn = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-carbon-900 px-3.5 text-[13px] font-semibold text-carbon-0 transition hover:bg-carbon-800 disabled:opacity-50';
const ghostAction = `${ghost} inline-flex items-center gap-[6px]`;

const Spinner = () => (
    <svg className="animate-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" className="opacity-25" />
        <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
    </svg>
);

// A campaign as it exists on Meta right now (mirrored via /api/ads-manager/campaigns).
interface RemoteCampaign {
    id: string;
    name: string;
    status: string;
    effective_status: string | null;
    objective: string | null;
    buying_type: string | null;
    daily_budget: number | null;     // minor units
    lifetime_budget: number | null;  // minor units
    created_time: string | null;
    updated_time: string | null;
}

// A campaign spec drafted by Claude — user reviews/edits it, then it's created
// PAUSED through the same pipeline as the manual Paid Ads form.
interface AiDraft {
    name: string;
    objective: string;
    daily_budget: number;
    countries: string[];
    age_min: number;
    age_max: number;
    genders: number[];
    publisher_platforms: string[];
    headline: string;
    message: string;
    link: string;
    rationale: string;
    page_id: string;
}

const OBJECTIVE_LABELS: Record<string, string> = {
    OUTCOME_AWARENESS: 'Awareness', OUTCOME_TRAFFIC: 'Traffic', OUTCOME_ENGAGEMENT: 'Engagement',
    OUTCOME_LEADS: 'Leads', OUTCOME_APP_PROMOTION: 'App promotion', OUTCOME_SALES: 'Sales',
};

const STATUS_STYLE: Record<string, string> = {
    ACTIVE:   'bg-success-bg text-success',
    PAUSED:   'bg-warning-bg text-warning',
    ARCHIVED: 'bg-carbon-50 text-carbon-400',
    DELETED:  'bg-carbon-50 text-carbon-400',
};

// Meta blocks embedding Ads Manager (X-Frame-Options / frame-ancestors), so instead of an
// iframe we deep-link into it via a centered popup window scoped to the ad account. The
// popup runs on the user's own Facebook session; when they close it we re-sync our mirror.
function openAdsManager(
    adAccountId: string,
    opts?: { campaignId?: string | null; create?: boolean; onClose?: () => void },
) {
    const act = adAccountId.replace(/^act_/, '');
    let url = `https://adsmanager.facebook.com/adsmanager/${opts?.create ? 'creation' : 'manage/campaigns'}?act=${act}`;
    if (opts?.campaignId) url += `&selected_campaign_ids=${opts.campaignId}`;
    const w    = Math.min(1280, window.screen.availWidth - 80);
    const h    = Math.min(860, window.screen.availHeight - 80);
    const left = Math.max(0, window.screenX + (window.outerWidth - w) / 2);
    const top  = Math.max(0, window.screenY + (window.outerHeight - h) / 2);
    const win  = window.open(url, 'meta_ads_manager', `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
    if (win && opts?.onClose) {
        const timer = window.setInterval(() => {
            if (win.closed) { window.clearInterval(timer); opts.onClose?.(); }
        }, 800);
    }
    return win;
}

const money = (minor: number | null) => (minor === null ? null : (minor / 100).toLocaleString());

/**
 * Whether a campaign is switched on.
 *
 * Meta reports effective_status in the same ACTIVE/PAUSED vocabulary as status, and it
 * reflects what's really happening (a campaign can be ACTIVE but effectively paused by
 * its ad set), so it wins when present. Note this is the opposite of the TikTok tab,
 * where the equivalent field carries diagnostic text and must NOT be read as a state.
 */
const isLive = (c: RemoteCampaign) => (c.effective_status ?? c.status) === 'ACTIVE';

export default function MetaAdsManagerPanel() {
    const { t } = useTranslation();
    const showToast = useToastStore((s) => s.show);

    const [loading, setLoading]     = useState(true);
    const [status, setStatus]       = useState<MetaAdsStatus | null>(null);
    const [campaigns, setCampaigns] = useState<RemoteCampaign[]>([]);
    const [syncing, setSyncing]     = useState(false);
    const [error, setError]         = useState<string | null>(null);
    const mounted = useRef(true);
    useEffect(() => () => { mounted.current = false; }, []);

    const sync = async (adAccountId?: string, quiet = false) => {
        setSyncing(true);
        if (!quiet) setError(null);
        try {
            const { data } = await axios.get('/api/ads-manager/campaigns',
                adAccountId ? { params: { ad_account_id: adAccountId } } : undefined);
            if (!mounted.current) return;
            setCampaigns(data.campaigns ?? []);
        } catch (e) {
            if (!mounted.current) return;
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not load campaigns from Meta');
        } finally {
            if (mounted.current) setSyncing(false);
        }
    };

    useEffect(() => {
        (async () => {
            try {
                const { data } = await axios.get('/api/ads/status');
                if (!mounted.current) return;
                setStatus(data);
                if (data?.connected && data.selected_account) await sync(data.selected_account);
            } finally {
                if (mounted.current) setLoading(false);
            }
        })();
    }, []);

    const selectAccount = async (id: string) => {
        await axios.post('/api/ads/select-account', { ad_account_id: id });
        setStatus((s) => (s ? { ...s, selected_account: id } : s));
        await sync(id);
    };

    // Re-sync when the user closes the popup — whatever they did in Ads Manager shows up here.
    const afterPopup = () => {
        const acct = status?.selected_account;
        if (acct) {
            sync(acct, true);
            showToast('Synced campaigns from Meta.', 'success');
        }
    };

    // Tracks WHICH campaign is toggling and to WHICH state. The target state has to be
    // carried here rather than derived from the row: the optimistic flip below mutates
    // the row mid-flight, so a label derived from it would swap to the opposite verb
    // ("Launching…" → "Pausing…") while the spinner is still going.
    const [toggling, setToggling] = useState<{ id: string; next: 'ACTIVE' | 'PAUSED' } | null>(null);

    const toggleStatus = async (c: RemoteCampaign) => {
        const next = isLive(c) ? 'PAUSED' : 'ACTIVE';
        if (next === 'ACTIVE' && !(await askFirst({ title: `Launch "${c.name}"?`, text: 'It goes live on Meta and starts spending its budget.', action: 'Launch', calm: true }))) return;
        setToggling({ id: c.id, next });
        setError(null);
        try {
            await axios.post(`/api/ads-manager/campaigns/${c.id}/status`, { status: next });
            // Optimistic flip, then re-sync quietly so effective_status catches up.
            setCampaigns((list) => list.map((x) => (x.id === c.id ? { ...x, status: next, effective_status: next } : x)));
            showToast(next === 'ACTIVE' ? 'Campaign is now live.' : 'Campaign paused.', 'success');
            // Await the re-sync so the spinner covers the whole round trip — otherwise the
            // button goes idle while the list is still refreshing underneath it.
            if (status?.selected_account) await sync(status.selected_account, true);
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not update the campaign');
            // The flip failed — pull the real state back so the button can't lie.
            if (status?.selected_account) await sync(status.selected_account, true);
        } finally {
            setToggling(null);
        }
    };

    const [insights, setInsights] = useState<Record<string, Record<string, string>>>({});
    const [loadingInsights, setLoadingInsights] = useState<string | null>(null);

    const loadInsights = async (c: RemoteCampaign) => {
        setError(null);
        setLoadingInsights(c.id);
        try {
            const { data } = await axios.get(`/api/ads-manager/campaigns/${c.id}/insights`);
            setInsights((m) => ({ ...m, [c.id]: data ?? {} }));
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'No insights yet');
        } finally {
            setLoadingInsights(null);
        }
    };

    // ── AI drafting (Claude) ──
    const [aiOpen, setAiOpen]       = useState(false);
    const [aiPrompt, setAiPrompt]   = useState('');
    const [aiLoading, setAiLoading] = useState(false);
    const [draft, setDraft]         = useState<AiDraft | null>(null);
    const [aiCreating, setAiCreating] = useState(false);
    const [pages, setPages]         = useState<{ id: string; name: string }[]>([]);
    const [pagesLoaded, setPagesLoaded] = useState(false);

    // Pages are fetched live from Meta when the AI panel opens — the Page picker
    // shows what's actually available; nothing is taken from previously saved forms.
    const openAiPanel = async () => {
        setAiOpen((v) => !v);
        setError(null);
        if (pagesLoaded) return;
        try {
            const { data } = await axios.get('/api/ads-manager/pages');
            if (mounted.current) { setPages(data ?? []); setPagesLoaded(true); }
        } catch { /* no pages permission on any connection — manual entry stays available */ }
    };

    const generateDraft = async () => {
        if (aiPrompt.trim().length < 10) { setError('Describe the campaign in a sentence or two first.'); return; }
        setAiLoading(true);
        setError(null);
        try {
            const { data } = await axios.post('/api/ads-manager/ai-draft', { prompt: aiPrompt });
            // Default the Page to the first available one; the user picks in the dropdown.
            setDraft({ ...data, page_id: pages[0]?.id ?? '' });
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not draft the campaign');
        } finally {
            setAiLoading(false);
        }
    };

    const createFromDraft = async () => {
        if (!draft) return;
        setAiCreating(true);
        setError(null);
        try {
            await axios.post('/api/ads/campaigns', {
                // Explicitly target the account chosen in this page's dropdown.
                ad_account_id: status?.selected_account ?? undefined,
                name: draft.name,
                buying_type: 'AUCTION',
                budget_strategy: 'campaign',
                objective: draft.objective,
                daily_budget: Number(draft.daily_budget),
                countries: draft.countries,
                age_min: Number(draft.age_min),
                age_max: Number(draft.age_max),
                genders: draft.genders.length ? draft.genders : undefined,
                publisher_platforms: draft.publisher_platforms,
                creative_type: 'link',
                page_id: draft.page_id,
                link: draft.link,
                headline: draft.headline || undefined,
                message: draft.message || undefined,
            });
            showToast('AI campaign created (paused) — launch it when you are ready.', 'success');
            setDraft(null);
            setAiOpen(false);
            setAiPrompt('');
            if (status?.selected_account) sync(status.selected_account, true);
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not create the campaign');
        } finally {
            setAiCreating(false);
        }
    };

    const [removing, setRemoving] = useState<string | null>(null);

    const remove = async (c: RemoteCampaign) => {
        if (!(await askFirst({ title: `Delete "${c.name}"?`, text: "It will be deleted on Meta and stop delivering. This can't be undone.", action: 'Delete' }))) return;
        setRemoving(c.id);
        setError(null);
        try {
            await axios.delete(`/api/ads-manager/campaigns/${c.id}`);
            setCampaigns((list) => list.filter((x) => x.id !== c.id));
            showToast('Campaign deleted.', 'success');
            if (status?.selected_account) await sync(status.selected_account, true);
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not delete the campaign');
        } finally {
            setRemoving(null);
        }
    };

    const open = (opts?: { campaignId?: string; create?: boolean }) => {
        const acct = status?.selected_account;
        if (!acct) { setError('Select an ad account first.'); return; }
        const win = openAdsManager(acct, { ...opts, onClose: afterPopup });
        if (!win) setError('The browser blocked the popup — allow popups for this site and try again.');
    };

    if (loading) {
        return (
            <>
                <div className="flex flex-col gap-4"><div className="h-20 w-2/3 animate-pulse rounded-2xl bg-carbon-100" /><div className="h-24 animate-pulse rounded-2xl bg-carbon-100" /><div className="h-40 animate-pulse rounded-2xl bg-carbon-100" /></div>
            </>
        );
    }

    const accounts = status?.ad_accounts ?? [];

    return (
        <>
            <div className="flex flex-col gap-4">
                <div className="mb-2 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                    <div className="min-w-0">
                        <div className="mb-1.5 font-mono text-xs uppercase tracking-[1.5px] text-carbon-500">{t('page.eyebrow.ads')}</div>
                        <h1 className="font-display text-2xl font-bold tracking-[-0.6px] text-carbon-900 sm:text-3xl">{t('app.adsManager')}</h1>
                        <p dir="auto" className="mt-1.5 max-w-2xl text-body-sm text-carbon-500">{t('ads.sub.meta')}</p>
                    </div>
                    {status?.connected && status.selected_account && (
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <button className={`${ghost} inline-flex items-center gap-[6px]`} disabled={syncing}
                                title="Re-sync campaigns from Meta"
                                onClick={() => status.selected_account && sync(status.selected_account)}>
                                {syncing ? <><Spinner /> {t('ads.syncing')}</> : <><RefreshCw size={14} /> {t('ads.sync')}</>}
                            </button>
                            <button className={ghost} onClick={() => open()}><ExternalLink size={14} /> {t('ads.openAdsManager')}</button>
                            <button className={ghost} onClick={openAiPanel}><Sparkles size={14} /> {t('ads.draftAi')}</button>
                            <button className={btn} onClick={() => open({ create: true })}><Plus size={14} /> {t('ads.createCampaign')} <ExternalLink size={12} className="opacity-70" /></button>
                        </div>
                    )}
                </div>

                {error && (
                    <div className="bg-error-bg border border-error-border rounded-xl px-4 py-3 text-[13px] text-error break-words">
                        {error}
                    </div>
                )}

                {/* ── Not connected / no accounts ── */}
                {(!status?.connected || accounts.length === 0) && (
                    <div className={`${card} text-center`}>
                        <p dir="auto" className="text-body font-bold text-carbon-900">
                            {!status?.connected ? t('ads.none.meta') : t('ads.noAccount')}
                        </p>
                        <p dir="auto" className="text-[13px] text-carbon-500 mt-[4px] mb-[14px] max-w-[560px] mx-auto">
                            {!status?.connected
                                ? t('ads.none.metaBody')
                                : t('ads.noAccount.metaBody')}
                        </p>
                        <button className={btn} onClick={() => { window.location.href = '/integrations'; }}>
                            {!status?.connected ? t('ads.connect.meta') : t('ads.manageIntegrations')}
                        </button>
                    </div>
                )}

                {/* ── Ad account selector ── */}
                {status?.connected && accounts.length > 0 && (
                    <div className={card}>
                        <div className="flex items-center justify-between gap-[12px] flex-wrap">
                            <div className="text-[13px] text-carbon-900">{t('ads.adAccount')}</div>
                            <div className="flex min-w-0 max-w-full items-center gap-[8px]">
                                <Select
                                    className={`${input} max-w-[min(340px,100%)]`}
                                    value={status.selected_account ?? ''}
                                    onChange={(e) => selectAccount(e.target.value)}
                                >
                                    <option value="" disabled>Select an ad account…</option>
                                    {accounts.map((a) => (
                                        <option key={a.id} value={a.id} disabled={a.disabled}>
                                            {a.name} ({a.id}){a.currency ? ` · ${a.currency}` : ''}{a.disabled ? ' — disabled' : ''}
                                        </option>
                                    ))}
                                </Select>
                            </div>
                        </div>
                        <p dir="auto" className="text-[11px] text-carbon-400 mt-[8px]">
                            The popup uses your own Facebook login — make sure you&apos;re logged into Facebook with
                            access to this ad account. Campaigns you create there appear below after you close it.
                        </p>
                    </div>
                )}

                {/* ── AI campaign drafting (Claude) ── */}
                {status?.connected && status.selected_account && aiOpen && (
                    <div className={card}>
                        <h2 className="mb-1 inline-flex items-center gap-2 text-body font-bold text-carbon-900"><Sparkles size={16} className="text-brand" /> Draft a campaign with AI</h2>
                        <p dir="auto" className="text-[12px] text-carbon-500 mb-[12px]">
                            Describe the campaign in plain language — goal, audience, budget. The AI drafts it, you review
                            and edit, and it&apos;s created <b>paused</b> — nothing spends until you launch it.
                        </p>
                        <div className="flex flex-col gap-[10px]">
                            <TextArea className={input} rows={3}
                                placeholder='e.g. "Promote our summer collection to women 25-40 in UAE and Saudi, $15/day, drive traffic to our website"'
                                value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} disabled={aiLoading} />
                            <div className="flex gap-[8px]">
                                <button className={btn} onClick={generateDraft} disabled={aiLoading}>
                                    {aiLoading ? 'Drafting…' : (draft ? 'Draft again' : 'Draft campaign')}
                                </button>
                                <button className={ghost} onClick={() => { setAiOpen(false); setDraft(null); }} disabled={aiLoading}>Close</button>
                            </div>

                            {/* Review card — every field editable before anything is created */}
                            {draft && (
                                <div className="mt-[6px] rounded-xl border border-carbon-200 bg-carbon-50 p-4 flex flex-col gap-[10px]">
                                    <div className="text-[12px] text-carbon-500 italic">{draft.rationale}</div>

                                    <div className="flex flex-wrap gap-[10px]">
                                        <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500 flex-1 min-w-[220px]">
                                            Campaign name
                                            <input className={input} value={draft.name}
                                                onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                                        </label>
                                        <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                            Objective
                                            <Select className={`${input} w-[180px]`} value={draft.objective}
                                                onChange={(e) => setDraft({ ...draft, objective: e.target.value })}>
                                                {Object.entries(OBJECTIVE_LABELS).map(([v, l]) => (
                                                    <option key={v} value={v}>{l}</option>
                                                ))}
                                            </Select>
                                        </label>
                                        <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                            Daily budget
                                            <NumberInput min={1} className={`${input} w-[120px]`} value={draft.daily_budget}
                                                onChange={(e) => setDraft({ ...draft, daily_budget: Number(e.target.value) })} />
                                        </label>
                                    </div>

                                    <div className="flex flex-wrap gap-[10px]">
                                        <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500 flex-1 min-w-[160px]">
                                            Countries (ISO codes)
                                            <input className={input} value={draft.countries.join(', ')}
                                                onChange={(e) => setDraft({ ...draft, countries: e.target.value.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean) })} />
                                        </label>
                                        <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                            Age
                                            <div className="flex items-center gap-[6px]">
                                                <NumberInput min={18} max={65} className={`${input} w-[80px]`} value={draft.age_min}
                                                    onChange={(e) => setDraft({ ...draft, age_min: Number(e.target.value) })} />
                                                <span className="text-carbon-400">–</span>
                                                <NumberInput min={18} max={65} className={`${input} w-[80px]`} value={draft.age_max}
                                                    onChange={(e) => setDraft({ ...draft, age_max: Number(e.target.value) })} />
                                            </div>
                                        </label>
                                        <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                            Gender
                                            <Select className={`${input} w-[130px]`} value={draft.genders.length === 1 ? String(draft.genders[0]) : ''}
                                                onChange={(e) => setDraft({ ...draft, genders: e.target.value ? [Number(e.target.value)] : [] })}>
                                                <option value="">All</option>
                                                <option value="1">Men</option>
                                                <option value="2">Women</option>
                                            </Select>
                                        </label>
                                        <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                            Placements
                                            <div className="flex gap-[6px]">
                                                {(['facebook', 'instagram', 'threads'] as const).map((p) => (
                                                    <button key={p} type="button"
                                                        onClick={() => setDraft({
                                                            ...draft,
                                                            publisher_platforms: draft.publisher_platforms.includes(p)
                                                                ? draft.publisher_platforms.filter((x) => x !== p)
                                                                : [...draft.publisher_platforms, p],
                                                        })}
                                                        className={`px-[10px] py-[8px] rounded-[8px] text-[12px] border transition capitalize ${
                                                            draft.publisher_platforms.includes(p)
                                                                ? 'bg-carbon-900 text-carbon-0 border-transparent'
                                                                : 'text-carbon-600 border-carbon-300 hover:border-carbon-400'}`}>
                                                        {p}
                                                    </button>
                                                ))}
                                            </div>
                                        </label>
                                    </div>

                                    <div className="flex flex-wrap gap-[10px]">
                                        <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500 flex-1 min-w-[200px]">
                                            Headline
                                            <input className={input} value={draft.headline}
                                                onChange={(e) => setDraft({ ...draft, headline: e.target.value })} />
                                        </label>
                                        <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500 flex-1 min-w-[200px]">
                                            Destination URL
                                            <input className={input} placeholder="https://…" value={draft.link}
                                                onChange={(e) => setDraft({ ...draft, link: e.target.value })} />
                                        </label>
                                        <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                            Facebook Page
                                            {pages.length > 0 ? (
                                                <Select className={`${input} w-[220px]`} value={draft.page_id}
                                                    onChange={(e) => setDraft({ ...draft, page_id: e.target.value })}>
                                                    <option value="" disabled>Select a Page…</option>
                                                    {pages.map((p) => (
                                                        <option key={p.id} value={p.id}>{p.name}</option>
                                                    ))}
                                                </Select>
                                            ) : (
                                                <input className={`${input} w-[220px]`} placeholder="Facebook Page ID" value={draft.page_id}
                                                    onChange={(e) => setDraft({ ...draft, page_id: e.target.value })} />
                                            )}
                                        </label>
                                    </div>

                                    <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                        Primary text
                                        <TextArea className={input} rows={3} value={draft.message}
                                            onChange={(e) => setDraft({ ...draft, message: e.target.value })} />
                                    </label>

                                    <div className="flex items-center gap-[10px]">
                                        <button className={btn} onClick={createFromDraft}
                                            disabled={aiCreating || !draft.name.trim() || !draft.page_id.trim() || !draft.link.trim()}>
                                            {aiCreating ? 'Creating…' : 'Create campaign (paused)'}
                                        </button>
                                        {(!draft.page_id.trim() || !draft.link.trim()) && (
                                            <span className="text-[11px] text-warning">Select a Facebook Page and fill the destination URL to create.</span>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* ── Campaigns on the account (mirrored from Meta) ── */}
                {status?.connected && status.selected_account && (
                    <div className="flex flex-col gap-[12px]">
                        <h2 className="text-body font-bold text-carbon-900">
                            {t('ads.onAccount').replace(':n', String(campaigns.length))}
                        </h2>
                        <AdsScene campaigns={campaigns} live={(id) => campaigns.some((c) => c.id === id && isLive(c))} insights={insights} />
                        {campaigns.length === 0 ? (
                            <div dir="auto" className={`${card} text-[13px] text-carbon-500`}>
                                No campaigns on this ad account yet — create one in Ads Manager.
                            </div>
                        ) : campaigns.map((c) => (
                            <div key={c.id} id={`campaign-${c.id}`} className={card}>
                                <div className="flex items-start justify-between gap-[12px]">
                                    <div className="min-w-0">
                                        <div className="text-body font-bold text-carbon-900 truncate">{c.name}</div>
                                        <div className="flex items-center gap-[8px] mt-[4px] text-[12px] text-carbon-500 flex-wrap">
                                            {c.objective && <span>{c.objective.replace('OUTCOME_', '').toLowerCase()}</span>}
                                            <span className={`px-[8px] py-[2px] rounded-full ${STATUS_STYLE[c.effective_status ?? c.status] ?? 'bg-carbon-100'}`}>
                                                {c.effective_status ?? c.status}
                                            </span>
                                            {c.buying_type === 'RESERVED' && <span>reservation</span>}
                                            {money(c.daily_budget) && <span dir="ltr">{money(c.daily_budget)}/day</span>}
                                            {money(c.lifetime_budget) && <span dir="ltr">{money(c.lifetime_budget)} total</span>}
                                            {c.created_time && <span dir="ltr">created {c.created_time.slice(0, 10)}</span>}
                                        </div>
                                        {insights[c.id] && (
                                            Object.entries(insights[c.id]).filter(([k]) => k !== 'date_start' && k !== 'date_stop').length === 0 ? (
                                                <div className="text-[12px] text-carbon-500 mt-[8px]">
                                                    No performance data yet — this campaign hasn&apos;t delivered any impressions.
                                                </div>
                                            ) : (
                                                <div className="flex flex-wrap gap-[12px] mt-[8px] text-[12px] text-carbon-600">
                                                    {Object.entries(insights[c.id]).filter(([k]) => k !== 'date_start' && k !== 'date_stop').map(([k, v]) => (
                                                        <span key={k}>{k}: <b className="text-carbon-900">{v}</b></span>
                                                    ))}
                                                </div>
                                            )
                                        )}
                                    </div>
                                    <div className="flex items-center gap-[8px] shrink-0">
                                        {c.buying_type === 'RESERVED' ? (
                                            <button className={ghost} disabled
                                                title="Reservation (Reach & Frequency) campaigns can't be paused or resumed at the campaign level — manage their ads in Ads Manager.">
                                                Reserved
                                            </button>
                                        ) : (c.effective_status ?? c.status) === 'ACTIVE' || (c.effective_status ?? c.status) === 'PAUSED' ? (
                                            // Verb comes from the in-flight action, never from `live` — the
                                            // optimistic flip mutates `live` mid-spin.
                                            <button className={toggleBtn}
                                                disabled={toggling?.id === c.id} onClick={() => toggleStatus(c)}>
                                                {toggling?.id === c.id && <Spinner />}
                                                {toggling?.id === c.id
                                                    ? (toggling.next === 'ACTIVE' ? t('ads.launching') : t('ads.pausing'))
                                                    : (isLive(c) ? t('ads.pause') : t('ads.launch'))}
                                            </button>
                                        ) : null}
                                        <button className={ghostAction} disabled={loadingInsights === c.id} onClick={() => loadInsights(c)}>
                                            {loadingInsights === c.id && <Spinner />}
                                            {loadingInsights === c.id ? t('ads.loading') : t('ads.insights')}
                                        </button>
                                        <button className={ghost} onClick={() => open({ campaignId: c.id })}>
                                            {t('ads.open')} <ExternalLink size={12} />
                                        </button>
                                        <button className={ghostAction} disabled={removing === c.id} onClick={() => remove(c)}>
                                            {removing === c.id && <Spinner />}
                                            {removing === c.id ? t('ads.deleting') : t('ads.delete')}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </>
    );
}
