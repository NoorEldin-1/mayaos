import { NumberInput, Select } from '@components/Controls';
import { askFirst } from '@components/UI/Ask';
import { AdsScene } from '@/scenes/ads';
import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { ExternalLink, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { useTranslation } from '@hooks/useTranslation';
import { useToastStore } from '@stores/useToastStore';
import type { GoogleAdsStatus } from '@/Types';

const card = 'rounded-2xl border border-carbon-200 bg-card p-5';
const input = 
    'w-full rounded-lg border border-carbon-200 bg-card px-3 py-2.5 text-sm text-carbon-900 outline-none transition placeholder:text-carbon-400 focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5 disabled:opacity-60';
const btn = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-carbon-900 px-4 text-[13px] font-semibold text-carbon-0 transition hover:bg-carbon-800 disabled:opacity-50';
const ghost = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-carbon-200 bg-card px-3.5 text-[13px] font-medium text-carbon-700 transition hover:bg-carbon-50 hover:text-carbon-900 disabled:opacity-50';

// ── Campaign row actions. Kept identical to TikTokAdsManager.tsx so the tabs match. ──
const toggleBtn = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-carbon-900 px-3.5 text-[13px] font-semibold text-carbon-0 transition hover:bg-carbon-800 disabled:opacity-50';
const ghostAction = `${ghost} inline-flex items-center gap-[6px]`;

/** The four Google Ads campaign types this page can create. */
type CampaignType = 'VIDEO' | 'SEARCH' | 'DISPLAY' | 'PERFORMANCE_MAX';

const CAMPAIGN_TYPES: { value: CampaignType; label: string; hint: string }[] = [
    { value: 'VIDEO', label: 'Video', hint: 'Promote a YouTube video' },
    { value: 'SEARCH', label: 'Search', hint: 'Text ads on Google Search' },
    { value: 'DISPLAY', label: 'Display', hint: 'Image ads across the web' },
    { value: 'PERFORMANCE_MAX', label: 'Performance Max', hint: 'Automated, goal-driven, all surfaces' },
];

interface Keyword { text: string; match_type: 'BROAD' | 'PHRASE' | 'EXACT' }

// A campaign as it exists on Google Ads right now (mirrored via /api/google-ads-manager/campaigns).
interface RemoteCampaign {
    id: string;
    /** ACTIVE | PAUSED | DELETED — mapped from Google's ENABLED/PAUSED/REMOVED campaign.status. */
    status: string;
    name: string;
    effective_status: string | null;
    objective: string | null; // advertising_channel_type: VIDEO | SEARCH | DISPLAY | PERFORMANCE_MAX
    daily_budget: number | null;    // minor units
    lifetime_budget: number | null; // minor units (unused for Google campaigns)
    created_time: string | null;
    updated_time: string | null;
}

// A campaign spec drafted by Claude — user reviews/edits it (and supplies the video
// id when campaign_type is VIDEO, which the AI can never know), then it's created
// PAUSED through GoogleAdsManagerController@createCampaign.
interface AiDraft {
    name: string;
    campaign_type: CampaignType;
    daily_budget: number;
    cpv_bid: number;
    cpc_bid: number;
    keywords: Keyword[];
    headlines: string[];
    descriptions: string[];
    long_headline: string;
    business_name: string;
    marketing_image_url: string;
    logo_image_url: string;
    call_to_action: string;
    final_url: string;
    rationale: string;
    video_id: string;
}

const CTAS = ['LEARN_MORE', 'SHOP_NOW', 'SIGN_UP', 'SUBSCRIBE', 'DOWNLOAD', 'WATCH_NOW'];
const MATCH_TYPES: Keyword['match_type'][] = ['BROAD', 'PHRASE', 'EXACT'];

const STATUS_STYLE: Record<string, string> = {
    ACTIVE:  'bg-success-bg text-success',
    PAUSED:  'bg-warning-bg text-warning',
    DELETED: 'bg-carbon-50 text-carbon-400',
};

const money = (minor: number | null) => (minor === null ? null : (minor / 100).toLocaleString());

/** Whether a campaign is switched on. Reads `status` alone, mapped from Google's campaign.status. */
const isLive = (c: RemoteCampaign) => c.status === 'ACTIVE';

const Spinner = () => (
    <svg className="animate-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" className="opacity-25" />
        <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
    </svg>
);

/**
 * Google Ads blocks embedding Ads Manager, so — exactly like the TikTok/Meta tabs —
 * we deep-link into it via a centered popup. The popup runs on the user's own Google
 * session; when they close it we re-sync our mirror. Google's UI has no documented
 * way to scope the popup to a specific customer id from outside its own session (no
 * "ocid" is exposed by the API), so — like TikTok when no advertiser id is passed —
 * this relies on whichever account is last-active in the user's own Google Ads
 * session; they can switch accounts inside the popup with Google's own switcher.
 */
function openGoogleAds(opts?: { create?: boolean; onClose?: () => void }) {
    // /aw/campaigns/new is a real Google Ads route — confirmed via Google's own
    // login-continue redirect (?continue=…/nav/login?dst=/aw/campaigns/new).
    const url  = opts?.create ? 'https://ads.google.com/aw/campaigns/new' : 'https://ads.google.com/aw/campaigns';
    const w    = Math.min(1280, window.screen.availWidth - 80);
    const h    = Math.min(860, window.screen.availHeight - 80);
    const left = Math.max(0, window.screenX + (window.outerWidth - w) / 2);
    const top  = Math.max(0, window.screenY + (window.outerHeight - h) / 2);
    const win  = window.open(url, 'google_ads_manager', `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
    if (win && opts?.onClose) {
        const timer = window.setInterval(() => {
            if (win.closed) { window.clearInterval(timer); opts.onClose?.(); }
        }, 800);
    }
    return win;
}

export default function GoogleAdsManagerPanel() {
    const { t } = useTranslation();
    const showToast = useToastStore((s) => s.show);

    const [loading, setLoading]     = useState(true);
    const [status, setStatus]       = useState<GoogleAdsStatus | null>(null);
    const [campaigns, setCampaigns] = useState<RemoteCampaign[]>([]);
    const [syncing, setSyncing]     = useState(false);
    const [error, setError]         = useState<string | null>(null);
    const mounted = useRef(true);
    useEffect(() => () => { mounted.current = false; }, []);

    const sync = async (adAccountId?: string, quiet = false) => {
        setSyncing(true);
        if (!quiet) setError(null);
        try {
            const { data } = await axios.get('/api/google-ads-manager/campaigns',
                adAccountId ? { params: { ad_account_id: adAccountId } } : undefined);
            if (!mounted.current) return;
            setCampaigns(data.campaigns ?? []);
        } catch (e) {
            if (!mounted.current) return;
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not load campaigns from Google Ads');
        } finally {
            if (mounted.current) setSyncing(false);
        }
    };

    useEffect(() => {
        (async () => {
            try {
                const { data } = await axios.get('/api/google-ads-manager/status');
                if (!mounted.current) return;
                setStatus(data);
                if (data?.connected && data.selected_account) await sync(data.selected_account);
            } finally {
                if (mounted.current) setLoading(false);
            }
        })();
    }, []);

    const selectAccount = async (id: string) => {
        await axios.post('/api/google-ads-manager/select-account', { ad_account_id: id });
        setStatus((s) => (s ? { ...s, selected_account: id } : s));
        await sync(id);
    };

    // Re-sync when the user closes the popup — whatever they did in Google Ads shows up here.
    const afterPopup = () => {
        const acct = status?.selected_account;
        if (acct) {
            sync(acct, true);
            showToast('Synced campaigns from Google Ads.', 'success');
        }
    };

    const [toggling, setToggling] = useState<{ id: string; next: 'ACTIVE' | 'PAUSED' } | null>(null);

    const toggleStatus = async (c: RemoteCampaign) => {
        const next = isLive(c) ? 'PAUSED' : 'ACTIVE';
        if (next === 'ACTIVE' && !(await askFirst({ title: `Launch "${c.name}"?`, text: 'It goes live on Google Ads and starts spending its budget.', action: 'Launch', calm: true }))) return;
        setToggling({ id: c.id, next });
        setError(null);
        try {
            await axios.post(`/api/google-ads-manager/campaigns/${c.id}/status`, { status: next });
            setCampaigns((list) => list.map((x) => (x.id === c.id ? { ...x, status: next } : x)));
            showToast(next === 'ACTIVE' ? 'Campaign is now live.' : 'Campaign paused.', 'success');
            if (status?.selected_account) await sync(status.selected_account, true);
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not update the campaign');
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
            const { data } = await axios.get(`/api/google-ads-manager/campaigns/${c.id}/insights`);
            setInsights((m) => ({ ...m, [c.id]: data ?? {} }));
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'No insights yet');
        } finally {
            setLoadingInsights(null);
        }
    };

    const [removing, setRemoving] = useState<string | null>(null);

    const remove = async (c: RemoteCampaign) => {
        if (!(await askFirst({ title: `Delete "${c.name}"?`, text: "It will be removed on Google Ads and stop delivering. This can't be undone.", action: 'Delete' }))) return;
        setRemoving(c.id);
        setError(null);
        try {
            await axios.delete(`/api/google-ads-manager/campaigns/${c.id}`);
            setCampaigns((list) => list.filter((x) => x.id !== c.id));
            showToast('Campaign deleted.', 'success');
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not delete the campaign');
        } finally {
            setRemoving(null);
        }
    };

    // ── AI drafting (Claude) ──
    const [aiOpen, setAiOpen]         = useState(false);
    const [aiPrompt, setAiPrompt]     = useState('');
    const [aiLoading, setAiLoading]   = useState(false);
    const [draft, setDraft]           = useState<AiDraft | null>(null);
    const [aiCreating, setAiCreating] = useState(false);

    const generateDraft = async () => {
        if (aiPrompt.trim().length < 10) { setError('Describe the campaign in a sentence or two first.'); return; }
        setAiLoading(true);
        setError(null);
        try {
            const { data } = await axios.post('/api/google-ads-manager/ai-draft', { prompt: aiPrompt });
            setDraft({ ...data, video_id: '' });
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not draft the campaign');
        } finally {
            setAiLoading(false);
        }
    };

    /** Build the /campaigns create payload from the AI-draft review card. */
    const buildPayload = (f: {
        campaign_type: CampaignType; name: string; daily_budget: number | string; final_url: string;
        countries?: string; languages?: string;
        video_id: string; call_to_action: string; cpv_bid: number | string;
        keywords: Keyword[]; cpc_bid: number | string;
        headlines: string[]; descriptions: string[];
        long_headline: string; business_name: string; marketing_image_url: string; logo_image_url: string;
    }) => {
        const base = {
            ad_account_id: status?.selected_account ?? undefined,
            campaign_type: f.campaign_type,
            name: f.name,
            daily_budget: Number(f.daily_budget),
            final_url: f.final_url,
            countries: (f.countries ?? '').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean),
            languages: (f.languages ?? '').split(',').map((l) => l.trim()).filter(Boolean),
        };

        if (f.campaign_type === 'VIDEO') {
            return {
                ...base,
                video_id: f.video_id.trim(),
                headlines: f.headlines.map((h) => h.trim()).filter(Boolean),
                descriptions: f.descriptions.map((d) => d.trim()).filter(Boolean),
                call_to_action: f.call_to_action,
                cpv_bid: f.cpv_bid ? Number(f.cpv_bid) : undefined,
            };
        }
        if (f.campaign_type === 'SEARCH') {
            return {
                ...base,
                keywords: f.keywords.filter((k) => k.text.trim()).map((k) => ({ text: k.text.trim(), match_type: k.match_type })),
                headlines: f.headlines.map((h) => h.trim()).filter(Boolean),
                descriptions: f.descriptions.map((d) => d.trim()).filter(Boolean),
                cpc_bid: f.cpc_bid ? Number(f.cpc_bid) : undefined,
            };
        }
        // DISPLAY / PERFORMANCE_MAX
        return {
            ...base,
            headlines: f.headlines.map((h) => h.trim()).filter(Boolean),
            descriptions: f.descriptions.map((d) => d.trim()).filter(Boolean),
            long_headline: f.long_headline.trim(),
            business_name: f.business_name.trim(),
            marketing_image_url: f.marketing_image_url.trim(),
            logo_image_url: f.logo_image_url.trim(),
            ...(f.campaign_type === 'DISPLAY' ? { cpc_bid: f.cpc_bid ? Number(f.cpc_bid) : undefined } : {}),
        };
    };

    const createFromDraft = async () => {
        if (!draft) return;
        if (draft.campaign_type === 'VIDEO' && draft.video_id.trim().length !== 11) {
            setError('Enter the 11-character YouTube video id to promote.'); return;
        }
        setAiCreating(true);
        setError(null);
        try {
            await axios.post('/api/google-ads-manager/campaigns', buildPayload(draft));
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

    if (loading) {
        return (
            <>
                <div className="flex flex-col gap-4"><div className="h-20 w-2/3 animate-pulse rounded-2xl bg-carbon-100" /><div className="h-24 animate-pulse rounded-2xl bg-carbon-100" /><div className="h-40 animate-pulse rounded-2xl bg-carbon-100" /></div>
            </>
        );
    }

    const accounts = status?.ad_accounts ?? [];
    const selected = status?.selected_account ?? null;

    return (
        <>
            <div className="flex flex-col gap-4">
                <div className="mb-2 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                    <div className="min-w-0">
                        <div className="mb-1.5 font-mono text-xs uppercase tracking-[1.5px] text-carbon-500">{t('page.eyebrow.ads')}</div>
                        <h1 className="font-display text-2xl font-bold tracking-[-0.6px] text-carbon-900 sm:text-3xl">{t('app.googleAdsManager')}</h1>
                        <p dir="auto" className="mt-1.5 max-w-2xl text-body-sm text-carbon-500">{t('ads.sub.google')}</p>
                    </div>
                    {status?.connected && selected && (
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <button className={`${ghost} inline-flex items-center gap-[6px]`} disabled={syncing} onClick={() => sync(selected)}>
                                {syncing ? <><Spinner /> {t('ads.syncing')}</> : <><RefreshCw size={14} /> {t('ads.sync')}</>}
                            </button>
                            <button className={ghost} onClick={() => openGoogleAds()}><ExternalLink size={14} /> {t('ads.openGoogle')}</button>
                            <button className={ghost} onClick={() => { setAiOpen((v) => !v); setError(null); }}><Sparkles size={14} /> {t('ads.draftAi')}</button>
                            <button className={btn} onClick={() => openGoogleAds({ create: true, onClose: afterPopup })}><Plus size={14} /> {t('ads.createCampaign')} <ExternalLink size={12} className="opacity-70" /></button>
                        </div>
                    )}
                </div>

                {error && (
                    <div className="bg-error-bg border border-error-border rounded-xl px-4 py-3 text-[13px] text-error break-words">
                        {error}
                    </div>
                )}

                {/* ── Not connected ── */}
                {!status?.connected && (
                    <div className={`${card} text-center`}>
                        <p dir="auto" className="text-body font-bold text-carbon-900">{t('ads.none.google')}</p>
                        <p dir="auto" className="text-[13px] text-carbon-500 mt-[4px] mb-[14px] max-w-[560px] mx-auto">{t('ads.none.googleBody')}</p>
                        <button className={btn} onClick={() => { window.location.href = '/integrations'; }}>{t('ads.connect.google')}</button>
                    </div>
                )}

                {/* ── Connected but no ad accounts ── */}
                {status?.connected && accounts.length === 0 && (
                    <div className={`${card} text-center`}>
                        <p dir="auto" className="text-body font-bold text-carbon-900">No ad account detected</p>
                        <p dir="auto" className="text-[13px] text-carbon-500 mt-[4px] mb-[14px] max-w-[560px] mx-auto">
                            Your connected Google account has no accessible Google Ads accounts. Please authorize a
                            Google account that has access to a Google Ads account on the Integrations page.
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
                                    {' · '}{campaigns.length} campaign{campaigns.length === 1 ? '' : 's'} on Google Ads
                                </div>
                                <div className="text-[13px] text-carbon-900 mt-[6px]">Showing campaigns for</div>
                            </div>
                            <Select
                                className={`${input} max-w-[min(340px,100%)]`}
                                value={selected ?? ''}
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
                )}

                {/* ── AI drafting panel ── */}
                {aiOpen && status?.connected && selected && (
                    <div className={`${card} flex flex-col gap-[12px]`}>
                        <div className="text-body font-bold text-carbon-900">Draft a campaign with AI</div>
                        <p dir="auto" className="text-[12px] text-carbon-500">
                            Describe what you want to promote and to whom. Claude drafts the copy and budget — you supply
                            the YouTube video id, review and edit before anything is created. Campaigns are always
                            created <b>paused</b>.
                        </p>
                        <textarea
                            className={`${input} min-h-[80px] resize-y`}
                            value={aiPrompt}
                            onChange={(e) => setAiPrompt(e.target.value)}
                            placeholder="Promote our summer collection launch video, $20/day, drive traffic to example.com/summer"
                        />
                        <div className="flex items-center gap-[8px]">
                            <button className={btn} disabled={aiLoading} onClick={generateDraft}>
                                {aiLoading ? 'Drafting…' : 'Generate draft'}
                            </button>
                            <button className={ghost} onClick={() => { setAiOpen(false); setDraft(null); setError(null); }}>Cancel</button>
                        </div>

                        {draft && (
                            <div className="flex flex-col gap-[12px] border-t border-carbon-100 pt-[12px]">
                                {draft.rationale && (
                                    <div className="text-[12px] text-carbon-500 bg-carbon-50 rounded-[8px] px-[12px] py-[9px]">
                                        {draft.rationale}
                                    </div>
                                )}

                                <div className="flex items-center gap-[6px] flex-wrap">
                                    {CAMPAIGN_TYPES.map((ct) => (
                                        <button
                                            key={ct.value}
                                            className={`px-[10px] py-[6px] rounded-[8px] text-[12px] font-[600] transition ${draft.campaign_type === ct.value ? 'bg-carbon-900 text-carbon-0' : 'bg-carbon-100 text-carbon-500 hover:text-carbon-900'}`}
                                            onClick={() => setDraft({ ...draft, campaign_type: ct.value })}
                                        >
                                            {ct.label}
                                        </button>
                                    ))}
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-[12px]">
                                    <label className="flex flex-col gap-[6px]">
                                        <span className="text-[12px] text-carbon-500">Campaign name</span>
                                        <input className={input} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                                    </label>

                                    {draft.campaign_type === 'VIDEO' && (
                                        <label className="flex flex-col gap-[6px]">
                                            <span className="text-[12px] text-carbon-500">YouTube video id (required)</span>
                                            <input className={input} maxLength={11} value={draft.video_id} onChange={(e) => setDraft({ ...draft, video_id: e.target.value.trim() })} placeholder="dQw4w9WgXcQ" />
                                        </label>
                                    )}

                                    <label className="flex flex-col gap-[6px]">
                                        <span className="text-[12px] text-carbon-500">Daily budget</span>
                                        <NumberInput className={input} min={1} value={draft.daily_budget} onChange={(e) => setDraft({ ...draft, daily_budget: Number(e.target.value) })} />
                                    </label>

                                    {draft.campaign_type === 'VIDEO' && (
                                        <label className="flex flex-col gap-[6px]">
                                            <span className="text-[12px] text-carbon-500">Target CPV bid (optional)</span>
                                            <NumberInput className={input} step="0.01" min={0} value={draft.cpv_bid} onChange={(e) => setDraft({ ...draft, cpv_bid: Number(e.target.value) })} />
                                        </label>
                                    )}

                                    {(draft.campaign_type === 'SEARCH' || draft.campaign_type === 'DISPLAY') && (
                                        <label className="flex flex-col gap-[6px]">
                                            <span className="text-[12px] text-carbon-500">Manual CPC bid (optional)</span>
                                            <NumberInput className={input} step="0.01" min={0} value={draft.cpc_bid} onChange={(e) => setDraft({ ...draft, cpc_bid: Number(e.target.value) })} />
                                        </label>
                                    )}

                                    {draft.campaign_type === 'VIDEO' && (
                                        <label className="flex flex-col gap-[6px]">
                                            <span className="text-[12px] text-carbon-500">Call to action</span>
                                            <Select className={input} value={draft.call_to_action} onChange={(e) => setDraft({ ...draft, call_to_action: e.target.value })}>
                                                {CTAS.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
                                            </Select>
                                        </label>
                                    )}

                                    <label className="flex flex-col gap-[6px]">
                                        <span className="text-[12px] text-carbon-500">Final URL</span>
                                        <input className={input} value={draft.final_url} onChange={(e) => setDraft({ ...draft, final_url: e.target.value })} />
                                    </label>

                                    {(draft.campaign_type === 'DISPLAY' || draft.campaign_type === 'PERFORMANCE_MAX') && (
                                        <>
                                            <label className="flex flex-col gap-[6px]">
                                                <span className="text-[12px] text-carbon-500">Long headline (max 90 chars)</span>
                                                <input className={input} maxLength={90} value={draft.long_headline} onChange={(e) => setDraft({ ...draft, long_headline: e.target.value })} />
                                            </label>
                                            <label className="flex flex-col gap-[6px]">
                                                <span className="text-[12px] text-carbon-500">Business name (max 25 chars)</span>
                                                <input className={input} maxLength={25} value={draft.business_name} onChange={(e) => setDraft({ ...draft, business_name: e.target.value })} />
                                            </label>
                                            <label className="flex flex-col gap-[6px]">
                                                <span className="text-[12px] text-carbon-500">Marketing image URL</span>
                                                <input className={input} value={draft.marketing_image_url} onChange={(e) => setDraft({ ...draft, marketing_image_url: e.target.value })} placeholder="https://…" />
                                            </label>
                                            <label className="flex flex-col gap-[6px]">
                                                <span className="text-[12px] text-carbon-500">Logo image URL</span>
                                                <input className={input} value={draft.logo_image_url} onChange={(e) => setDraft({ ...draft, logo_image_url: e.target.value })} placeholder="https://…" />
                                            </label>
                                        </>
                                    )}

                                    {draft.campaign_type === 'SEARCH' && (
                                        <label className="flex flex-col gap-[6px] md:col-span-2">
                                            <span className="text-[12px] text-carbon-500">Keywords</span>
                                            {draft.keywords.map((k, i) => (
                                                <div key={i} className="flex items-center gap-[8px]">
                                                    <input className={input} maxLength={80} value={k.text} onChange={(e) => setDraft({ ...draft, keywords: draft.keywords.map((x, idx) => (idx === i ? { ...x, text: e.target.value } : x)) })} />
                                                    <Select className={input} value={k.match_type} onChange={(e) => setDraft({ ...draft, keywords: draft.keywords.map((x, idx) => (idx === i ? { ...x, match_type: e.target.value as Keyword['match_type'] } : x)) })}>
                                                        {MATCH_TYPES.map((m) => <option key={m} value={m}>{m}</option>)}
                                                    </Select>
                                                </div>
                                            ))}
                                        </label>
                                    )}

                                    <label className="flex flex-col gap-[6px] md:col-span-2">
                                        <span className="text-[12px] text-carbon-500">Headlines (max 30 chars each)</span>
                                        {draft.headlines.map((h, i) => (
                                            <input
                                                key={i}
                                                className={input}
                                                maxLength={30}
                                                value={h}
                                                onChange={(e) => setDraft({ ...draft, headlines: draft.headlines.map((x, idx) => (idx === i ? e.target.value : x)) })}
                                            />
                                        ))}
                                    </label>

                                    <label className="flex flex-col gap-[6px] md:col-span-2">
                                        <span className="text-[12px] text-carbon-500">Descriptions (max 90 chars each)</span>
                                        {draft.descriptions.map((d, i) => (
                                            <input
                                                key={i}
                                                className={input}
                                                maxLength={90}
                                                value={d}
                                                onChange={(e) => setDraft({ ...draft, descriptions: draft.descriptions.map((x, idx) => (idx === i ? e.target.value : x)) })}
                                            />
                                        ))}
                                    </label>
                                </div>

                                <div className="flex items-center gap-[8px]">
                                    <button className={btn} disabled={aiCreating} onClick={createFromDraft}>
                                        {aiCreating ? 'Creating…' : 'Create campaign (paused)'}
                                    </button>
                                    <button className={ghost} disabled={aiCreating} onClick={() => setDraft(null)}>Discard draft</button>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* ── Campaign list ── */}
                {status?.connected && accounts.length > 0 && campaigns.length === 0 && !syncing && (
                    <div className={`${card} text-center text-[13px] text-carbon-500`}>
                        No campaigns on this ad account yet. Draft one with AI, or create one in Google Ads.
                    </div>
                )}

                <AdsScene campaigns={campaigns} live={(id) => campaigns.some((c) => c.id === id && isLive(c))} insights={insights} />

                {campaigns.map((c) => {
                    const live         = isLive(c);
                    const busy         = toggling?.id === c.id;
                    const insightsBusy = loadingInsights === c.id;
                    const removeBusy   = removing === c.id;
                    return (
                        <div key={c.id} id={`campaign-${c.id}`} className={`${card} flex flex-col gap-[10px]`}>
                            <div className="flex items-start justify-between gap-[12px] flex-wrap">
                                <div>
                                    <div className="flex items-center gap-[8px]">
                                        <span className="text-body font-bold text-carbon-900">{c.name}</span>
                                        <span className={`px-[8px] py-[2px] rounded-[999px] text-[11px] font-[600] ${STATUS_STYLE[c.status] ?? 'bg-carbon-50 text-carbon-500'}`}>
                                            {c.status}
                                        </span>
                                        {c.effective_status && (
                                            <span className="text-[11px] text-carbon-400">{c.effective_status}</span>
                                        )}
                                    </div>
                                    <div dir="auto" className="text-[12px] text-carbon-500 mt-[4px]">
                                        {c.objective ? c.objective : '—'}
                                        {c.daily_budget !== null && ` · ${money(c.daily_budget)}/day`}
                                        {` · id ${c.id}`}
                                    </div>
                                </div>
                                <div className="flex items-center gap-[8px] shrink-0">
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
                                    <button className={ghost} onClick={() => openGoogleAds()}> {t('ads.open')} <ExternalLink size={12} /></button>
                                    <button className={ghostAction} disabled={busy || removeBusy} onClick={() => remove(c)}>
                                        {removeBusy && <Spinner />}
                                        {removeBusy ? t('ads.deleting') : t('ads.delete')}
                                    </button>
                                </div>
                            </div>

                            {insights[c.id] && (
                                <div className="flex flex-wrap gap-[14px] text-[12px] text-carbon-600 border-t border-carbon-100 pt-[10px]">
                                    {Object.keys(insights[c.id]).length === 0 && <span className="text-carbon-400">No delivery data yet.</span>}
                                    {Object.entries(insights[c.id]).map(([k, v]) => (
                                        <span key={k}><b className="text-carbon-900">{v}</b> {k}</span>
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </>
    );
}
