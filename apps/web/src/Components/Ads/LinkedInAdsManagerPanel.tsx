import { NumberInput, Select } from '@components/Controls';
import { askFirst } from '@components/UI/Ask';
import { AdsScene } from '@/scenes/ads';
import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { ExternalLink, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { useTranslation } from '@hooks/useTranslation';
import { useToastStore } from '@stores/useToastStore';
import type { LinkedInAdsStatus } from '@/Types';

const card = 'rounded-2xl border border-carbon-200 bg-card p-5';
const input = 
    'w-full rounded-lg border border-carbon-200 bg-card px-3 py-2.5 text-sm text-carbon-900 outline-none transition placeholder:text-carbon-400 focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5 disabled:opacity-60';
const btn = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-carbon-900 px-4 text-[13px] font-semibold text-carbon-0 transition hover:bg-carbon-800 disabled:opacity-50';
const ghost = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-carbon-200 bg-card px-3.5 text-[13px] font-medium text-carbon-700 transition hover:bg-carbon-50 hover:text-carbon-900 disabled:opacity-50';

// ── Campaign row actions. Kept identical to AdsManager/TikTokAdsManager. ──
const toggleBtn = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-carbon-900 px-3.5 text-[13px] font-semibold text-carbon-0 transition hover:bg-carbon-800 disabled:opacity-50';
const ghostAction = `${ghost} inline-flex items-center gap-[6px]`;

// A campaign as it exists on LinkedIn right now (mirrored via /api/linkedin-ads-manager/campaigns).
interface RemoteCampaign {
    id: string;
    /** ACTIVE | PAUSED — from LinkedIn's status, its on/off switch. */
    status: string;
    name: string;
    /** Why it isn't delivering ("Draft — needs an ad…", "Finished"), or null. Not an on/off state. */
    effective_status: string | null;
    objective: string | null;
    daily_budget: number | null;     // minor units
    lifetime_budget: number | null;  // minor units
    created_time: string | null;
    updated_time: string | null;
}

// A campaign spec drafted by Claude — user reviews/edits it, then it's created
// PAUSED through the LinkedInAdsManagerController@createCampaign pipeline.
// LinkedIn creatives need an organization page + sponsored post, so the ad itself
// is attached afterwards in LinkedIn Campaign Manager (via the popup).
interface AiDraft {
    name: string;
    objective: string;
    daily_budget: number;
    countries: string[];
    rationale: string;
}

const OBJECTIVE_LABELS: Record<string, string> = {
    BRAND_AWARENESS: 'Brand awareness',
    WEBSITE_VISIT: 'Website visits',
    ENGAGEMENT: 'Engagement',
    VIDEO_VIEW: 'Video views',
    LEAD_GENERATION: 'Lead generation',
    WEBSITE_CONVERSION: 'Website conversions',
    JOB_APPLICANT: 'Job applicants',
};

const OBJECTIVES = Object.keys(OBJECTIVE_LABELS);

const STATUS_STYLE: Record<string, string> = {
    ACTIVE:   'bg-success-bg text-success',
    PAUSED:   'bg-warning-bg text-warning',
    DELETED:  'bg-carbon-50 text-carbon-400',
};

const money = (minor: number | null) => (minor === null ? null : (minor / 100).toLocaleString());

/**
 * Whether a campaign is switched on. Reads `status` alone — it comes from LinkedIn's
 * status field, the same on/off switch the launch/pause call writes.
 * `effective_status` carries diagnostic text and must not decide the toggle.
 */
const isLive = (c: RemoteCampaign) => c.status === 'ACTIVE';

const Spinner = () => (
    <svg className="animate-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" className="opacity-25" />
        <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
    </svg>
);

/**
 * LinkedIn blocks embedding Campaign Manager, so — exactly like the Meta/TikTok tabs —
 * we deep-link into it via a centered popup scoped to the ad account. The popup runs
 * on the user's own LinkedIn session; when they close it we re-sync our mirror.
 */
function openCampaignManager(
    adAccountId: string,
    opts?: { create?: boolean; onClose?: () => void },
) {
    // create → LinkedIn's new-campaign-group wizard (the entry point of its creation
    // flow, confirmed from Campaign Manager's own "Create" button); otherwise the
    // campaigns list. businessId=personal targets a personal (non-Business-Manager)
    // account, which is what these ad accounts use.
    const base = `https://www.linkedin.com/campaignmanager/accounts/${adAccountId}`;
    const url  = opts?.create ? `${base}/campaign-groups/new?businessId=personal` : `${base}/campaigns`;
    const w    = Math.min(1280, window.screen.availWidth - 80);
    const h    = Math.min(860, window.screen.availHeight - 80);
    const left = Math.max(0, window.screenX + (window.outerWidth - w) / 2);
    const top  = Math.max(0, window.screenY + (window.outerHeight - h) / 2);
    const win  = window.open(url, 'linkedin_campaign_manager', `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
    if (win && opts?.onClose) {
        const timer = window.setInterval(() => {
            if (win.closed) { window.clearInterval(timer); opts.onClose?.(); }
        }, 800);
    }
    return win;
}

export default function LinkedInAdsManagerPanel() {
    const { t } = useTranslation();
    const showToast = useToastStore((s) => s.show);

    const [loading, setLoading]     = useState(true);
    const [status, setStatus]       = useState<LinkedInAdsStatus | null>(null);
    const [campaigns, setCampaigns] = useState<RemoteCampaign[]>([]);
    const [syncing, setSyncing]     = useState(false);
    const [error, setError]         = useState<string | null>(null);
    const mounted = useRef(true);
    useEffect(() => () => { mounted.current = false; }, []);

    const sync = async (adAccountId?: string, quiet = false) => {
        setSyncing(true);
        if (!quiet) setError(null);
        try {
            const { data } = await axios.get('/api/linkedin-ads-manager/campaigns',
                adAccountId ? { params: { ad_account_id: adAccountId } } : undefined);
            if (!mounted.current) return;
            setCampaigns(data.campaigns ?? []);
        } catch (e) {
            if (!mounted.current) return;
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not load campaigns from LinkedIn');
        } finally {
            if (mounted.current) setSyncing(false);
        }
    };

    useEffect(() => {
        (async () => {
            try {
                const { data } = await axios.get('/api/linkedin-ads-manager/status');
                if (!mounted.current) return;
                setStatus(data);
                if (data?.connected && data.selected_account) await sync(data.selected_account);
            } finally {
                if (mounted.current) setLoading(false);
            }
        })();
    }, []);

    const selectAccount = async (id: string) => {
        await axios.post('/api/linkedin-ads-manager/select-account', { ad_account_id: id });
        setStatus((s) => (s ? { ...s, selected_account: id } : s));
        await sync(id);
    };

    // Re-sync when the user closes the popup — whatever they did in Campaign Manager shows up here.
    const afterPopup = () => {
        const acct = status?.selected_account;
        if (acct) {
            sync(acct, true);
            showToast('Synced campaigns from LinkedIn.', 'success');
        }
    };

    // Tracks WHICH campaign is toggling and to WHICH state. The target state has to be
    // carried here rather than derived from the row: the optimistic flip below mutates
    // the row mid-flight, so a label derived from it would swap to the opposite verb
    // ("Launching…" → "Pausing…") while the spinner is still going.
    const [toggling, setToggling] = useState<{ id: string; next: 'ACTIVE' | 'PAUSED' } | null>(null);

    const toggleStatus = async (c: RemoteCampaign) => {
        const next = isLive(c) ? 'PAUSED' : 'ACTIVE';
        if (next === 'ACTIVE' && !(await askFirst({ title: `Launch "${c.name}"?`, text: 'It goes live on LinkedIn and starts spending its budget.', action: 'Launch', calm: true }))) return;
        setToggling({ id: c.id, next });
        setError(null);
        try {
            await axios.post(`/api/linkedin-ads-manager/campaigns/${c.id}/status`, { status: next });
            setCampaigns((list) => list.map((x) => (x.id === c.id ? { ...x, status: next } : x)));
            showToast(next === 'ACTIVE' ? 'Campaign is now live.' : 'Campaign paused.', 'success');
            // Await the re-sync so the spinner covers the whole round trip.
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
            const { data } = await axios.get(`/api/linkedin-ads-manager/campaigns/${c.id}/insights`);
            setInsights((m) => ({ ...m, [c.id]: data ?? {} }));
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'No insights yet');
        } finally {
            setLoadingInsights(null);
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
            const { data } = await axios.post('/api/linkedin-ads-manager/ai-draft', { prompt: aiPrompt });
            setDraft(data);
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
            await axios.post('/api/linkedin-ads-manager/campaigns', {
                // Explicitly target the account chosen in this page's dropdown.
                ad_account_id: status?.selected_account ?? undefined,
                name: draft.name,
                objective: draft.objective,
                daily_budget: Number(draft.daily_budget),
                countries: draft.countries,
            });
            showToast('AI campaign created (paused) — attach its ad in Campaign Manager, then launch.', 'success');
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
        if (!(await askFirst({ title: `Delete "${c.name}"?`, text: "LinkedIn archives it — it stops delivering and leaves this list. This can't be undone.", action: 'Delete' }))) return;
        setRemoving(c.id);
        setError(null);
        try {
            await axios.delete(`/api/linkedin-ads-manager/campaigns/${c.id}`);
            setCampaigns((list) => list.filter((x) => x.id !== c.id));
            showToast('Campaign deleted.', 'success');
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not delete the campaign');
        } finally {
            setRemoving(null);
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
                        <h1 className="font-display text-2xl font-bold tracking-[-0.6px] text-carbon-900 sm:text-3xl">{t('app.linkedinAdsManager')}</h1>
                        <p dir="auto" className="mt-1.5 max-w-2xl text-body-sm text-carbon-500">{t('ads.sub.linkedin')}</p>
                    </div>
                    {status?.connected && selected && (
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <button className={`${ghost} inline-flex items-center gap-[6px]`} disabled={syncing} onClick={() => sync(selected)}>
                                {syncing ? <><Spinner /> {t('ads.syncing')}</> : <><RefreshCw size={14} /> {t('ads.sync')}</>}
                            </button>
                            <button className={ghost} onClick={() => openCampaignManager(selected, { onClose: afterPopup })}>
                                <ExternalLink size={14} /> {t('ads.openCampaignManager')}
                            </button>
                            <button className={ghost} onClick={() => { setAiOpen((v) => !v); setError(null); }}><Sparkles size={14} /> {t('ads.draftAi')}</button>
                            <button className={btn} onClick={() => openCampaignManager(selected, { create: true, onClose: afterPopup })}><Plus size={14} /> {t('ads.createCampaign')} <ExternalLink size={12} className="opacity-70" /></button>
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
                        <p dir="auto" className="text-body font-bold text-carbon-900">{t('ads.none.linkedin')}</p>
                        <p dir="auto" className="text-[13px] text-carbon-500 mt-[4px] mb-[14px] max-w-[560px] mx-auto">{t('ads.none.linkedinBody')}</p>
                        <button className={btn} onClick={() => { window.location.href = '/integrations'; }}>{t('ads.connect.linkedin')}</button>
                    </div>
                )}

                {/* ── Connected but no ad accounts ── */}
                {status?.connected && accounts.length === 0 && (
                    <div className={`${card} text-center`}>
                        <p dir="auto" className="text-body font-bold text-carbon-900">No ad account detected</p>
                        <p dir="auto" className="text-[13px] text-carbon-500 mt-[4px] mb-[14px] max-w-[560px] mx-auto">
                            Your connected LinkedIn Ads account has no ad accounts. Please authorize a LinkedIn account
                            that has an ad account (created in Campaign Manager) on the Integrations page.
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
                                    {' · '}{campaigns.length} campaign{campaigns.length === 1 ? '' : 's'} on LinkedIn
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
                            Describe what you want to promote and to whom. Claude drafts the spec — you review and edit it
                            before anything is created. Campaigns are always created <b>paused</b>, and the ad creative
                            itself is attached afterwards in LinkedIn Campaign Manager.
                        </p>
                        <textarea
                            className={`${input} min-h-[80px] resize-y`}
                            value={aiPrompt}
                            onChange={(e) => setAiPrompt(e.target.value)}
                            placeholder="Promote our B2B analytics platform to decision makers in the US and UK, $50/day, drive traffic to example.com/analytics"
                        />
                        <div className="flex items-center gap-[8px]">
                            <button className={btn} disabled={aiLoading} onClick={generateDraft}>
                                {aiLoading ? 'Drafting…' : 'Generate draft'}
                            </button>
                            <button className={ghost} onClick={() => { setAiOpen(false); setDraft(null); setError(null); }}>Cancel</button>
                        </div>

                        {/* Review card */}
                        {draft && (
                            <div className="flex flex-col gap-[12px] border-t border-carbon-100 pt-[12px]">
                                {draft.rationale && (
                                    <div className="text-[12px] text-carbon-500 bg-carbon-50 rounded-[8px] px-[12px] py-[9px]">
                                        {draft.rationale}
                                    </div>
                                )}

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-[12px]">
                                    <label className="flex flex-col gap-[6px]">
                                        <span className="text-[12px] text-carbon-500">Campaign name</span>
                                        <input className={input} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                                    </label>

                                    <label className="flex flex-col gap-[6px]">
                                        <span className="text-[12px] text-carbon-500">Objective</span>
                                        <Select className={input} value={draft.objective} onChange={(e) => setDraft({ ...draft, objective: e.target.value })}>
                                            {OBJECTIVES.map((o) => <option key={o} value={o}>{OBJECTIVE_LABELS[o]}</option>)}
                                        </Select>
                                    </label>

                                    <label className="flex flex-col gap-[6px]">
                                        <span className="text-[12px] text-carbon-500">Daily budget (min 10)</span>
                                        <NumberInput className={input} min={10} value={draft.daily_budget} onChange={(e) => setDraft({ ...draft, daily_budget: Number(e.target.value) })} />
                                    </label>

                                    <label className="flex flex-col gap-[6px]">
                                        <span className="text-[12px] text-carbon-500">Countries (names, comma separated)</span>
                                        <input
                                            className={input}
                                            value={draft.countries.join(', ')}
                                            onChange={(e) => setDraft({ ...draft, countries: e.target.value.split(',').map((c) => c.trim()).filter(Boolean) })}
                                        />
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
                        No campaigns on this ad account yet. Draft one with AI, or create one in Campaign Manager.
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
                                        {/* Why it isn't delivering, when LinkedIn has something to say. */}
                                        {c.effective_status && (
                                            <span className="text-[11px] text-carbon-400">{c.effective_status}</span>
                                        )}
                                    </div>
                                    <div dir="auto" className="text-[12px] text-carbon-500 mt-[4px]">
                                        {c.objective ? (OBJECTIVE_LABELS[c.objective] ?? c.objective) : '—'}
                                        {c.daily_budget !== null && ` · ${money(c.daily_budget)}/day`}
                                        {c.lifetime_budget !== null && ` · ${money(c.lifetime_budget)} total`}
                                        {` · id ${c.id}`}
                                    </div>
                                </div>
                                <div className="flex items-center gap-[8px] shrink-0">
                                    {/* Verb comes from the in-flight action, never from `live` — the
                                        optimistic flip mutates `live` mid-spin. */}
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
                                    <button className={ghost} onClick={() => selected && openCampaignManager(selected, { onClose: afterPopup })}> {t('ads.open')} <ExternalLink size={12} /></button>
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
