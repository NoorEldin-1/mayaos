'use client';

import { DateInput, NumberInput, Select, TextArea } from '@components/Controls';
import { askFirst } from '@components/UI/Ask';
import { useEffect, useState } from 'react';
import { Head } from '@/lib/inertia';
import axios from 'axios';
import AppLayout from '@components/Layout/AppLayout';
import { Plus } from 'lucide-react';
import { useTranslation } from '@hooks/useTranslation';
import { useWords } from '@/modules/kit';
import { useToastStore } from '@stores/useToastStore';
import type { AdCampaign, MetaAdsStatus } from '@/Types';

const card = 'rounded-2xl border border-carbon-200 bg-card p-5';
const input = 
    'w-full rounded-lg border border-carbon-200 bg-card px-3 py-2.5 text-sm text-carbon-900 outline-none transition placeholder:text-carbon-400 focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5 disabled:opacity-60';
const btn = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-carbon-900 px-4 text-[13px] font-semibold text-carbon-0 transition hover:bg-carbon-800 disabled:opacity-50';
const ghost = 
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-carbon-200 bg-card px-3.5 text-[13px] font-medium text-carbon-700 transition hover:bg-carbon-50 hover:text-carbon-900 disabled:opacity-50';

// Objectives available per buying type (mirrors Meta's create flow).
const OBJECTIVES_BY_BUYING: Record<'AUCTION' | 'RESERVED', [string, string][]> = {
    AUCTION: [
        ['OUTCOME_AWARENESS', 'Awareness'],
        ['OUTCOME_TRAFFIC', 'Traffic'],
        ['OUTCOME_ENGAGEMENT', 'Engagement'],
        ['OUTCOME_LEADS', 'Leads'],
        ['OUTCOME_APP_PROMOTION', 'App promotion'],
        ['OUTCOME_SALES', 'Sales'],
    ],
    RESERVED: [
        ['OUTCOME_AWARENESS', 'Awareness'],
        ['OUTCOME_ENGAGEMENT', 'Engagement'],
    ],
};

// Human-readable performance-goal names (Meta calls these performance goals; the API
// calls them optimization_goal).
const GOAL_LABELS: Record<string, string> = {
    REACH: 'Maximize reach of ads',
    IMPRESSIONS: 'Maximize number of impressions',
    AD_RECALL_LIFT: 'Maximize ad recall lift',
    THRUPLAY: 'Maximize ThruPlay views',
    TWO_SECOND_CONTINUOUS_VIDEO_VIEWS: 'Maximize 2-second continuous video plays',
    LINK_CLICKS: 'Maximize number of link clicks',
    LANDING_PAGE_VIEWS: 'Maximize number of landing page views',
    POST_ENGAGEMENT: 'Maximize post engagement',
    PAGE_LIKES: 'Maximize number of Page likes',
    EVENT_RESPONSES: 'Maximize number of event responses',
    CONVERSATIONS: 'Maximize number of conversations',
    OFFSITE_CONVERSIONS: 'Maximize number of conversions',
    VALUE: 'Maximize value of conversions',
    QUALITY_CALL: 'Maximize number of calls',
    LEAD_GENERATION: 'Maximize number of leads',
    QUALITY_LEAD: 'Maximize number of quality leads',
    APP_INSTALLS: 'Maximize number of app installs',
    APP_INSTALLS_AND_OFFSITE_CONVERSIONS: 'Maximize number of app installs and app events',
    SUBSCRIBERS: 'Maximize number of subscribers',
};

// Performance goals available per buying type + objective (mirrors Meta's create flow).
// Reservation supports only Awareness & Engagement, and its goal lists differ from Auction.
const PERF_GOALS: Record<'AUCTION' | 'RESERVED', Record<string, string[]>> = {
    AUCTION: {
        OUTCOME_AWARENESS:     ['REACH', 'IMPRESSIONS', 'AD_RECALL_LIFT', 'THRUPLAY', 'TWO_SECOND_CONTINUOUS_VIDEO_VIEWS'],
        OUTCOME_TRAFFIC:       ['LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'REACH', 'IMPRESSIONS', 'CONVERSATIONS', 'QUALITY_CALL'],
        OUTCOME_ENGAGEMENT:    ['CONVERSATIONS', 'POST_ENGAGEMENT', 'THRUPLAY', 'TWO_SECOND_CONTINUOUS_VIDEO_VIEWS', 'PAGE_LIKES', 'EVENT_RESPONSES', 'LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'REACH', 'IMPRESSIONS', 'OFFSITE_CONVERSIONS', 'QUALITY_CALL'],
        OUTCOME_LEADS:         ['OFFSITE_CONVERSIONS', 'LEAD_GENERATION', 'QUALITY_LEAD', 'CONVERSATIONS', 'QUALITY_CALL', 'LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'REACH', 'IMPRESSIONS', 'SUBSCRIBERS'],
        OUTCOME_SALES:         ['OFFSITE_CONVERSIONS', 'VALUE', 'CONVERSATIONS', 'LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'REACH', 'IMPRESSIONS'],
        OUTCOME_APP_PROMOTION: ['APP_INSTALLS', 'APP_INSTALLS_AND_OFFSITE_CONVERSIONS', 'OFFSITE_CONVERSIONS', 'VALUE', 'LINK_CLICKS', 'REACH', 'IMPRESSIONS'],
    },
    RESERVED: {
        // Validated live against Meta's R&F API: reservations require frequency controls,
        // which rules out ad recall lift; 2-second video plays aren't compatible; and for
        // engagement only ThruPlay is allowed (post engagement is deprecated).
        OUTCOME_AWARENESS:  ['REACH', 'IMPRESSIONS', 'THRUPLAY'],
        OUTCOME_ENGAGEMENT: ['THRUPLAY'],
    },
};

const goalsFor = (buying: 'AUCTION' | 'RESERVED', objective: string): string[] => PERF_GOALS[buying][objective] ?? [];
// Keep the chosen goal if still valid for the new objective/buying type, else pick the first.
const validGoal = (buying: 'AUCTION' | 'RESERVED', objective: string, current: string): string => {
    const goals = goalsFor(buying, objective);
    return goals.includes(current) ? current : (goals[0] ?? current);
};

const PLACEMENTS = ['facebook', 'instagram', 'threads'] as const;

const STATUS_STYLE: Record<string, string> = {
    ACTIVE:  'bg-success-bg text-success',
    PAUSED:  'bg-warning-bg text-warning',
    DELETED: 'bg-carbon-50 text-carbon-400',
};

type GeoLoc = { key: string; type: string; name: string };

const DEFAULT_FORM = {
    name: '', buying_type: 'AUCTION' as 'AUCTION' | 'RESERVED',
    budget_strategy: 'campaign' as 'campaign' | 'adset',
    objective: 'OUTCOME_TRAFFIC', daily_budget: 10,
    optimization_goal: 'LINK_CLICKS',
    locations: [{ key: 'US', type: 'country', name: 'United States' }] as GeoLoc[],
    start_time: '', end_time: '', frequency_cap: 2,
    age_min: 18, age_max: 65, genders: [] as number[],
    placements: ['facebook', 'instagram'] as string[],
    creative_type: 'post' as 'post' | 'link',
    object_story_id: '', page_id: '', link: '', message: '', headline: '', image_url: '',
    instagram_user_id: '',
};
type AdsForm = typeof DEFAULT_FORM;

// Map a stored create-payload (this user's last campaign) back onto the form fields.
function formFromPayload(prev: AdsForm, d: Record<string, unknown> | null): AdsForm {
    if (!d) return prev;
    const v = <T,>(key: string, fallback: T): T => (d[key] === undefined || d[key] === null ? fallback : (d[key] as T));
    return {
        ...prev,
        name:              v('name', prev.name),
        buying_type:       v('buying_type', prev.buying_type),
        budget_strategy:   v('budget_strategy', prev.budget_strategy),
        objective:         v('objective', prev.objective),
        daily_budget:      v('daily_budget', prev.daily_budget),
        optimization_goal: v('optimization_goal', prev.optimization_goal),
        locations:         Array.isArray(d.locations)
                               ? (d.locations as GeoLoc[])
                               : Array.isArray(d.countries)
                                   ? (d.countries as string[]).map((c) => ({ key: c, type: 'country', name: c }))
                                   : prev.locations,
        start_time:        v('start_time', prev.start_time),
        end_time:          v('end_time', prev.end_time),
        frequency_cap:     v('frequency_cap', prev.frequency_cap),
        age_min:           v('age_min', prev.age_min),
        age_max:           v('age_max', prev.age_max),
        genders:           v('genders', prev.genders),
        placements:        v('publisher_platforms', prev.placements),
        creative_type:     v('creative_type', prev.creative_type),
        object_story_id:   v('object_story_id', prev.object_story_id),
        page_id:           v('page_id', prev.page_id),
        link:              v('link', prev.link),
        message:           v('message', prev.message),
        headline:          v('headline', prev.headline),
        image_url:         v('image_url', prev.image_url),
        instagram_user_id: v('instagram_user_id', prev.instagram_user_id),
    };
}

export default function Ads() {
    const { t } = useTranslation();
    const { tr } = useWords();
    const showToast = useToastStore((s) => s.show);

    const [loading, setLoading]     = useState(true);
    const [status, setStatus]       = useState<MetaAdsStatus | null>(null);
    const [campaigns, setCampaigns] = useState<AdCampaign[]>([]);
    const [error, setError]         = useState<string | null>(null);
    const [creating, setCreating]   = useState(false);
    const [saving, setSaving]       = useState(false);
    const [insights, setInsights]   = useState<Record<string, Record<string, string>>>({});
    const [igAccounts, setIgAccounts] = useState<{ id: string; username: string }[]>([]);

    const [form, setForm] = useState<AdsForm>({ ...DEFAULT_FORM });

    // ── Location targeting search (mirrors Ads Manager's location field) ──
    type GeoResult = GeoLoc & { label: string; country_code: string | null };
    const [geoQuery, setGeoQuery]     = useState('');
    const [geoResults, setGeoResults] = useState<GeoResult[]>([]);
    const [geoOpen, setGeoOpen]       = useState(false);
    const [geoLoading, setGeoLoading] = useState(false);

    // Debounced live search against Meta — starts from the FIRST character typed.
    useEffect(() => {
        const q = geoQuery.trim();
        if (q.length < 1) { setGeoResults([]); setGeoLoading(false); return; }
        let cancelled = false;
        setGeoLoading(true);   // show the loader immediately while typing/searching
        setGeoOpen(true);
        const t = setTimeout(async () => {
            try {
                const { data } = await axios.get('/api/ads/geo-search', { params: { q } });
                if (!cancelled) setGeoResults(data ?? []);
            } catch {
                if (!cancelled) setGeoResults([]);
            } finally {
                if (!cancelled) setGeoLoading(false);
            }
        }, 250);
        return () => { cancelled = true; clearTimeout(t); };
    }, [geoQuery]);

    const addLocation = (r: GeoResult) => {
        setForm((f) => f.locations.some((l) => l.key === r.key && l.type === r.type)
            ? f
            : { ...f, locations: [...f.locations, { key: r.key, type: r.type, name: r.name }] });
        setGeoQuery(''); setGeoResults([]); setGeoOpen(false);
    };
    const removeLocation = (key: string, type: string) =>
        setForm((f) => ({ ...f, locations: f.locations.filter((l) => !(l.key === key && l.type === type)) }));

    const load = async (refresh = false) => {
        try {
            const [s, c] = await Promise.all([
                axios.get('/api/ads/status', refresh ? { params: { refresh: 1 } } : undefined),
                axios.get('/api/ads/campaigns'),
            ]);
            setStatus(s.data);
            setCampaigns(c.data);
            if (s.data?.connected) {
                await loadLastForm();   // prefill with THIS user's last campaign
                await loadIgAccounts();
            }
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => { load(); }, []);

    const loadLastForm = async () => {
        try {
            const { data } = await axios.get('/api/ads/last-form');
            if (data) setForm((f) => formFromPayload(f, data));
        } catch { /* no saved draft yet — fine */ }
    };

    const loadIgAccounts = async (adAccountId?: string) => {
        try {
            const { data } = await axios.get('/api/ads/instagram-accounts', adAccountId ? { params: { ad_account_id: adAccountId } } : undefined);
            setIgAccounts(data ?? []);
            setForm((f) => ({ ...f, instagram_user_id: (data ?? []).some((a: { id: string }) => a.id === f.instagram_user_id) ? f.instagram_user_id : (data?.[0]?.id ?? '') }));
        } catch { /* ad account may have no IG accounts — fine */ }
    };

    const selectAccount = async (id: string) => {
        await axios.post('/api/ads/select-account', { ad_account_id: id });
        setStatus((s) => (s ? { ...s, selected_account: id } : s));
        showToast('Ad account selected.', 'success');
        await loadIgAccounts(id);
    };

    const toggle = (list: (string | number)[], v: string | number) =>
        list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

    const create = async () => {
        setSaving(true);
        setError(null);
        try {
            const reserved = form.buying_type === 'RESERVED';
            const payload: Record<string, unknown> = {
                name: form.name,
                buying_type: form.buying_type,
                budget_strategy: form.budget_strategy,
                objective: form.objective,
                daily_budget: Number(form.daily_budget),
                // The chosen performance goal (valid for the objective + buying type).
                optimization_goal: form.optimization_goal,
                locations: form.locations.map((l) => ({ key: l.key, type: l.type, name: l.name })),
                age_min: Number(form.age_min),
                age_max: Number(form.age_max),
                genders: form.genders.length ? form.genders : undefined,
                publisher_platforms: form.placements,
                creative_type: form.creative_type,
            };
            if (reserved) {
                payload.start_time = form.start_time;
                payload.end_time = form.end_time;
                payload.frequency_cap = Number(form.frequency_cap);
            }
            if (form.instagram_user_id) payload.instagram_user_id = form.instagram_user_id;
            if (form.creative_type === 'post') {
                payload.object_story_id = form.object_story_id;
            } else {
                payload.page_id = form.page_id;
                payload.link = form.link;
                payload.message = form.message || undefined;
                payload.headline = form.headline || undefined;
                payload.image_url = form.image_url || undefined;
            }
            await axios.post('/api/ads/campaigns', payload);
            // The server saves this user's inputs (per org); next open pre-fills them.
            // Reservation campaigns are published & scheduled on create (they can't sit
            // paused); auction campaigns are created paused until you launch them.
            showToast(
                form.buying_type === 'RESERVED'
                    ? 'Reservation created & scheduled — it will deliver on its start date. Your inputs are saved for next time.'
                    : 'Campaign created (paused). Your inputs are saved for next time.',
                'success',
            );
            setCreating(false);
            await load();
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Could not create campaign');
        } finally {
            setSaving(false);
        }
    };

    const setStatusFor = async (c: AdCampaign, action: 'launch' | 'pause') => {
        setError(null);
        // Reservation (Reach & Frequency) campaigns can't be toggled at the campaign or
        // ad-set level — Meta locks them to the booking. Only the AD's delivery toggles.
        // Warn so the user knows the reservation itself stays booked.
        if (c.buying_type === 'RESERVED') {
            const ok = await askFirst({
                title: `${action === 'pause' ? 'Pause' : 'Resume'} "${c.name}"?`,
                text: `"${c.name}" is a Reservation (Reach & Frequency) campaign.\n\n` +
                `${action === 'pause' ? 'Pausing' : 'Resuming'} here only toggles the AD's delivery — ` +
                `the reservation/booking itself stays in place (Meta doesn't allow pausing the campaign or ad set for reservations).\n\n` +
                `Note: pausing a reservation mid-flight can reduce its guaranteed reach.`,
                action: action === 'pause' ? 'Pause' : 'Resume',
            });
            if (!ok) return;
        } else if (action === 'launch' && !(await askFirst({ title: `Launch "${c.name}"?`, text: 'It goes live on Meta and starts spending its budget.', action: 'Launch', calm: true }))) return;
        try {
            await axios.post(`/api/ads/campaigns/${c.id}/${action}`);
            const reserved = c.buying_type === 'RESERVED';
            showToast(
                action === 'launch'
                    ? (reserved ? 'Ad delivery resumed.' : 'Campaign is now live.')
                    : (reserved ? 'Ad delivery paused (reservation still booked).' : 'Campaign paused.'),
                'success',
            );
            await load();
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'Action failed');
        }
    };

    const remove = async (id: string) => {
        if (!(await askFirst({ title: 'Delete this campaign?', text: 'It will be removed from Meta as well.', action: 'Delete' }))) return;
        await axios.delete(`/api/ads/campaigns/${id}`);
        await load();
    };

    const loadInsights = async (id: string) => {
        try {
            const { data } = await axios.get(`/api/ads/campaigns/${id}/insights`);
            setInsights((m) => ({ ...m, [id]: data ?? {} }));
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? 'No insights yet');
        }
    };

    if (loading) {
        return (
            <AppLayout>
                <Head title={tr('Paid ads', 'الإعلانات المدفوعة')} />
                <div className="flex flex-col gap-4"><div className="h-20 w-2/3 animate-pulse rounded-2xl bg-carbon-100" /><div className="h-40 animate-pulse rounded-2xl bg-carbon-100" /></div>
            </AppLayout>
        );
    }

    const accounts = status?.ad_accounts ?? [];
    const hasUsableAccount = accounts.some((a) => !a.disabled);

    return (
        <AppLayout>
            <Head title={tr('Paid ads', 'الإعلانات المدفوعة')} />
            <div className="flex flex-col gap-4">
                <div className="mb-2 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                    <div className="min-w-0">
                        <div className="mb-1.5 font-mono text-xs uppercase tracking-[1.5px] text-carbon-500">{t('page.eyebrow.ads')}</div>
                        <h1 className="font-display text-2xl font-bold tracking-[-0.6px] text-carbon-900 sm:text-3xl">{tr('Paid ads on Meta', 'الإعلانات المدفوعة على ميتا')}</h1>
                        <p dir="auto" className="mt-1.5 max-w-2xl text-body-sm text-carbon-500">
                            {tr('Create campaigns for Facebook, Instagram and Threads. Auction campaigns are created paused and spend only after you launch them. Reservation campaigns are booked at once and run from their start date.', 'أنشئ حملات على فيسبوك وإنستجرام وثريدز. حملات المزاد تُنشأ متوقفة ولا تصرف إلا بعد إطلاقها. وحملات الحجز تُحجز فورًا وتعمل من تاريخ بدايتها.')}
                        </p>
                    </div>
                    {status?.connected && !creating && hasUsableAccount && (
                        <button className={btn} onClick={() => { setCreating(true); setError(null); }}><Plus size={14} /> {tr('New campaign', 'حملة جديدة')}</button>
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
                        <p className="text-body font-bold text-carbon-900">{t('ads.none.meta')}</p>
                        <p className="text-[13px] text-carbon-500 mt-[4px] mb-[14px] max-w-[560px] mx-auto">{t('ads.none.metaBody')}</p>
                        <button className={btn} onClick={() => { window.location.href = '/integrations'; }}>{t('ads.connect.meta')}</button>
                    </div>
                )}

                {/* ── Connected but no ad accounts on any Meta connection ── */}
                {status?.connected && accounts.length === 0 && (
                    <div className={`${card} text-center`}>
                        <p className="text-body font-bold text-carbon-900">No ad account detected</p>
                        <p className="text-[13px] text-carbon-500 mt-[4px] mb-[14px] max-w-[560px] mx-auto">
                            Your connected Meta {(status.connections ?? []).length === 1 ? 'account has' : 'accounts have'} no ad accounts.
                            Please connect a Meta account that has an ad account (with ads access) on the Integrations page.
                        </p>
                        <button className={btn} onClick={() => { window.location.href = '/integrations'; }}>Manage integrations</button>
                    </div>
                )}

                {/* ── Connected: ad-account selector (aggregated across all Meta connections) ── */}
                {status?.connected && accounts.length > 0 && (
                    <div className={card}>
                        <div className="flex items-center justify-between gap-[12px] flex-wrap">
                            <div>
                                <div className="text-[12px] text-carbon-500">
                                    {(status.connections ?? []).length} Meta connection{(status.connections ?? []).length === 1 ? '' : 's'}
                                    {(status.connections ?? []).length ? ` (${(status.connections ?? []).map((c) => c.name).join(', ')})` : ''}
                                    {' · '}{accounts.length} ad account{accounts.length === 1 ? '' : 's'}
                                </div>
                                <div className="text-[13px] text-carbon-900 mt-[6px]">Ad account for new campaigns</div>
                            </div>
                            <div className="flex min-w-0 max-w-full items-center gap-[8px]">
                                <Select
                                    className={`${input} max-w-[min(340px,100%)]`}
                                    value={status.selected_account ?? ''}
                                    onChange={(e) => selectAccount(e.target.value)}
                                >
                                    <option value="" disabled>Select an ad account…</option>
                                    {accounts.map((a) => (
                                        <option key={a.id} value={a.id} disabled={a.disabled}>
                                            {a.name} ({a.id}){a.currency ? ` · ${a.currency}` : ''}{a.connection_name ? ` — via ${a.connection_name}` : ''}{a.disabled ? ' — disabled' : ''}
                                        </option>
                                    ))}
                                </Select>
                                <button className={ghost} title="Re-fetch ad accounts from all Meta connections" onClick={() => load(true)}>↻</button>
                            </div>
                        </div>
                    </div>
                )}

                {/* ── Create form ── */}
                {status?.connected && creating && (
                    <div className={card}>
                        <h2 className="text-body font-bold text-carbon-900 mb-[14px]">New ad campaign</h2>
                        <div className="flex flex-col gap-[12px]">
                            <input className={input} placeholder="Campaign name" value={form.name}
                                onChange={(e) => setForm({ ...form, name: e.target.value })} />

                            {/* Buying type — changes which objectives are available */}
                            <div>
                                <div className="text-[12px] text-carbon-500 mb-[8px]">Buying type</div>
                                <div className="flex gap-[8px]">
                                    {([['AUCTION', 'Auction'], ['RESERVED', 'Reservation']] as const).map(([bt, label]) => (
                                        <button key={bt} type="button"
                                            onClick={() => {
                                                const objs = OBJECTIVES_BY_BUYING[bt].map(([v]) => v);
                                                setForm((f) => {
                                                    const objective = objs.includes(f.objective) ? f.objective : objs[0];
                                                    return {
                                                        ...f,
                                                        buying_type: bt,
                                                        objective,
                                                        optimization_goal: validGoal(bt, objective, f.optimization_goal),
                                                    };
                                                });
                                            }}
                                            className={`px-[12px] py-[6px] rounded-[8px] text-[12px] border transition ${
                                                form.buying_type === bt ? 'bg-carbon-900 text-carbon-0 border-transparent'
                                                    : 'text-carbon-600 border-carbon-300 hover:border-carbon-400'}`}>
                                            {label}
                                        </button>
                                    ))}
                                </div>
                                {form.buying_type === 'RESERVED' && (
                                    <p className="text-[11px] text-carbon-400 mt-[6px]">
                                        Reservation (Reach &amp; Frequency): Awareness/Engagement only, a fixed schedule, and a total budget.
                                        Creating it <b>reserves inventory</b>. Instagram/Threads need an Instagram account on the ad account.
                                    </p>
                                )}
                            </div>

                            <div>
                                <div className="text-[12px] text-carbon-500 mb-[8px]">Objective</div>
                                <div className="flex flex-wrap gap-[8px]">
                                    {OBJECTIVES_BY_BUYING[form.buying_type].map(([val, label]) => (
                                        <button key={val} type="button" onClick={() => setForm((f) => ({ ...f, objective: val, optimization_goal: validGoal(f.buying_type, val, f.optimization_goal) }))}
                                            className={`px-[12px] py-[6px] rounded-[8px] text-[12px] border transition ${
                                                form.objective === val ? 'bg-carbon-900 text-carbon-0 border-transparent'
                                                    : 'text-carbon-600 border-carbon-300 hover:border-carbon-400'}`}>
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Budget strategy — Auction only (Reservation uses one total reservation budget) */}
                            {form.buying_type === 'AUCTION' && (
                                <div>
                                    <div className="text-[12px] text-carbon-500 mb-[8px]">Budget strategy</div>
                                    <div className="flex gap-[8px]">
                                        {([['campaign', 'Campaign budget'], ['adset', 'Ad set budget']] as const).map(([bs, label]) => (
                                            <button key={bs} type="button" onClick={() => setForm({ ...form, budget_strategy: bs })}
                                                className={`px-[12px] py-[6px] rounded-[8px] text-[12px] border transition ${
                                                    form.budget_strategy === bs ? 'bg-carbon-900 text-carbon-0 border-transparent'
                                                        : 'text-carbon-600 border-carbon-300 hover:border-carbon-400'}`}>
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                    <p className="text-[11px] text-carbon-400 mt-[6px]">
                                        {form.budget_strategy === 'campaign'
                                            ? 'Budget on the campaign — shown on the campaign row in Ads Manager.'
                                            : 'Budget on the ad set — shown on the ad set in Ads Manager.'}
                                    </p>
                                </div>
                            )}

                            {/* Reservation schedule + frequency cap (required for Reach & Frequency) */}
                            {form.buying_type === 'RESERVED' && (
                                <div className="flex flex-wrap gap-[12px]">
                                    <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                        Start date
                                        <DateInput type="date" className={`${input} w-[180px]`} value={form.start_time}
                                            onChange={(e) => setForm({ ...form, start_time: e.target.value })} />
                                    </label>
                                    <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                        End date
                                        <DateInput type="date" className={`${input} w-[180px]`} value={form.end_time}
                                            onChange={(e) => setForm({ ...form, end_time: e.target.value })} />
                                    </label>
                                    <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                        Frequency cap
                                        <NumberInput min={1} max={10} className={`${input} w-[120px]`} value={form.frequency_cap}
                                            onChange={(e) => setForm({ ...form, frequency_cap: Number(e.target.value) })} />
                                    </label>
                                </div>
                            )}

                            <div className="flex flex-wrap gap-[12px]">
                                <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                    {form.buying_type === 'RESERVED' ? 'Total reservation budget (major units, e.g. $)' : 'Daily budget (major units, e.g. $)'}
                                    <NumberInput min={1} className={`${input} w-[240px]`} value={form.daily_budget}
                                        onChange={(e) => setForm({ ...form, daily_budget: Number(e.target.value) })} />
                                </label>
                                <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                    Performance goal
                                    <Select className={`${input} w-[320px]`} value={form.optimization_goal}
                                        onChange={(e) => setForm({ ...form, optimization_goal: e.target.value })}>
                                        {goalsFor(form.buying_type, form.objective).map((g) => (
                                            <option key={g} value={g}>{GOAL_LABELS[g] ?? g}</option>
                                        ))}
                                    </Select>
                                </label>
                            </div>

                            {/* Targeting */}
                            <div className="flex flex-wrap gap-[12px]">
                                <div className="flex flex-col gap-[4px] text-[12px] text-carbon-500 flex-1 min-w-[240px]">
                                    Locations
                                    {/* Selected location chips */}
                                    {form.locations.length > 0 ? (
                                        <div className="flex flex-wrap gap-[6px] mb-[2px]">
                                            {form.locations.map((l) => (
                                                <span key={`${l.type}:${l.key}`} className="inline-flex items-center gap-[6px] bg-carbon-50 rounded-[6px] pl-[10px] pr-[6px] py-[4px] text-[12px] text-carbon-900">
                                                    {l.name} <span className="text-carbon-400">· {l.type}</span>
                                                    <button type="button" className="text-carbon-500 hover:text-error" onClick={() => removeLocation(l.key, l.type)}>×</button>
                                                </span>
                                            ))}
                                        </div>
                                    ) : (
                                        <span className="text-error">Add at least one location.</span>
                                    )}
                                    {/* Search input + live results (Meta ad geo-location search) */}
                                    <div className="relative">
                                        <input
                                            className={input}
                                            placeholder="Search a country, region, city or market…"
                                            value={geoQuery}
                                            onChange={(e) => setGeoQuery(e.target.value)}
                                            onFocus={() => geoResults.length && setGeoOpen(true)}
                                            onBlur={() => setTimeout(() => setGeoOpen(false), 150)}
                                        />
                                        {geoOpen && (geoLoading || geoQuery.trim().length > 0) && (
                                            <div className="absolute z-50 left-0 right-0 mt-[4px] max-h-[240px] overflow-auto rounded-xl border border-carbon-200 bg-card shadow-modal">
                                                {geoLoading ? (
                                                    <div className="px-[12px] py-[10px] text-[13px] text-carbon-500 flex items-center gap-[8px]">
                                                        <span className="inline-block w-[14px] h-[14px] border-2 border-carbon-300 border-t-carbon-700 rounded-full animate-spin" />
                                                        Searching…
                                                    </div>
                                                ) : geoResults.length > 0 ? (
                                                    geoResults.map((r) => (
                                                        <button
                                                            key={`${r.type}:${r.key}`}
                                                            type="button"
                                                            className="w-full text-left px-[12px] py-[8px] text-[13px] text-carbon-900 hover:bg-carbon-50 flex items-center justify-between gap-[8px]"
                                                            onMouseDown={(e) => { e.preventDefault(); addLocation(r); }}
                                                        >
                                                            <span className="truncate">{r.label}</span>
                                                            <span className="text-[11px] text-carbon-400 shrink-0">{r.type}</span>
                                                        </button>
                                                    ))
                                                ) : (
                                                    <div className="px-[12px] py-[10px] text-[13px] text-carbon-500">No matches found.</div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </div>
                                <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                    Age min
                                    <NumberInput min={13} max={65} className={`${input} w-[90px]`} value={form.age_min}
                                        onChange={(e) => setForm({ ...form, age_min: Number(e.target.value) })} />
                                </label>
                                <label className="flex flex-col gap-[4px] text-[12px] text-carbon-500">
                                    Age max
                                    <NumberInput min={13} max={65} className={`${input} w-[90px]`} value={form.age_max}
                                        onChange={(e) => setForm({ ...form, age_max: Number(e.target.value) })} />
                                </label>
                            </div>

                            {/* Placements */}
                            <div>
                                <div className="text-[12px] text-carbon-500 mb-[8px]">Placements</div>
                                <div className="flex gap-[8px]">
                                    {PLACEMENTS.map((p) => (
                                        <button key={p} type="button"
                                            onClick={() => setForm({ ...form, placements: toggle(form.placements, p) as string[] })}
                                            className={`px-[12px] py-[6px] rounded-[8px] text-[12px] border transition capitalize ${
                                                form.placements.includes(p) ? 'bg-carbon-900 text-carbon-0 border-transparent'
                                                    : 'text-carbon-600 border-carbon-300 hover:border-carbon-400'}`}>
                                            {p}
                                        </button>
                                    ))}
                                </div>
                                {(form.placements.includes('instagram') || form.placements.includes('threads')) && (
                                    <p className="text-[11px] text-carbon-400 mt-[6px]">
                                        Threads runs under the selected Instagram account.
                                    </p>
                                )}
                            </div>

                            {/* Instagram account — only when the ad account has more than one */}
                            {igAccounts.length > 1 ? (
                                <div>
                                    <div className="text-[12px] text-carbon-500 mb-[8px]">Instagram account (also used for Threads)</div>
                                    <Select className={`${input} max-w-[320px]`} value={form.instagram_user_id}
                                        onChange={(e) => setForm({ ...form, instagram_user_id: e.target.value })}>
                                        {igAccounts.map((a) => (
                                            <option key={a.id} value={a.id}>@{a.username} ({a.id})</option>
                                        ))}
                                    </Select>
                                </div>
                            ) : igAccounts.length === 1 ? (
                                <p className="text-[11px] text-carbon-500">
                                    Instagram/Threads will post as <b>@{igAccounts[0].username}</b>.
                                </p>
                            ) : (form.placements.includes('instagram') || form.placements.includes('threads')) ? (
                                <p className="text-[11px] text-warning">
                                    No Instagram account is connected to this ad account — Instagram &amp; Threads won&apos;t deliver. Assign one in Business Settings.
                                </p>
                            ) : null}

                            {/* Creative */}
                            <div>
                                <div className="text-[12px] text-carbon-500 mb-[8px]">Creative</div>
                                <div className="flex gap-[6px] mb-[10px]">
                                    {(['post', 'link'] as const).map((t) => (
                                        <button key={t} type="button" onClick={() => setForm({ ...form, creative_type: t })}
                                            className={`px-[12px] py-[6px] rounded-[8px] text-[12px] border transition ${
                                                form.creative_type === t ? 'bg-carbon-900 text-carbon-0 border-transparent'
                                                    : 'text-carbon-600 border-carbon-300 hover:border-carbon-400'}`}>
                                            {t === 'post' ? 'Promote existing post' : 'Link ad'}
                                        </button>
                                    ))}
                                </div>
                                {form.creative_type === 'post' ? (
                                    <input className={input} placeholder="Post ID  (format: pageID_postID)" value={form.object_story_id}
                                        onChange={(e) => setForm({ ...form, object_story_id: e.target.value })} />
                                ) : (
                                    <div className="flex flex-col gap-[10px]">
                                        <input className={input} placeholder="Page ID" value={form.page_id}
                                            onChange={(e) => setForm({ ...form, page_id: e.target.value })} />
                                        <input className={input} placeholder="Destination URL (https://…)" value={form.link}
                                            onChange={(e) => setForm({ ...form, link: e.target.value })} />
                                        <input className={input} placeholder="Headline" value={form.headline}
                                            onChange={(e) => setForm({ ...form, headline: e.target.value })} />
                                        <TextArea className={input} rows={3} placeholder="Primary text" value={form.message}
                                            onChange={(e) => setForm({ ...form, message: e.target.value })} />
                                        <input className={input} placeholder="Image URL (optional)" value={form.image_url}
                                            onChange={(e) => setForm({ ...form, image_url: e.target.value })} />
                                    </div>
                                )}
                            </div>

                            <div className="flex gap-[8px]">
                                <button className={btn} onClick={create} disabled={saving || !form.name.trim()}>
                                    {saving ? 'Creating…' : (form.buying_type === 'RESERVED' ? 'Create & schedule reservation' : 'Create campaign (paused)')}
                                </button>
                                <button className={ghost} onClick={() => setCreating(false)} disabled={saving}>Cancel</button>
                            </div>
                        </div>
                    </div>
                )}

                {/* ── Campaign list ── */}
                {status?.connected && (
                    <div className="flex flex-col gap-[12px]">
                        <h2 className="text-body font-bold text-carbon-900">Campaigns ({campaigns.length})</h2>
                        {campaigns.length === 0 ? (
                            <div className={`${card} text-[13px] text-carbon-500`}>No campaigns yet.</div>
                        ) : campaigns.map((c) => (
                            <div key={c.id} className={card}>
                                <div className="flex items-start justify-between gap-[12px]">
                                    <div className="min-w-0">
                                        <div className="text-body font-bold text-carbon-900 truncate">{c.name}</div>
                                        <div className="flex items-center gap-[8px] mt-[4px] text-[12px] text-carbon-500">
                                            <span>{c.objective.replace('OUTCOME_', '').toLowerCase()}</span>
                                            <span className={`px-[8px] py-[2px] rounded-full ${STATUS_STYLE[c.status] ?? 'bg-carbon-100'}`}>{c.status}</span>
                                            {!c.remote_id && <span className="text-warning">not on Meta</span>}
                                        </div>
                                        {c.error && <div className="text-[12px] text-error mt-[6px] break-words">{c.error}</div>}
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
                                    <div className="flex flex-col gap-[6px] shrink-0">
                                        {c.remote_id && c.status !== 'ACTIVE' && (
                                            <button className={btn} style={{ padding: '6px 12px' }} onClick={() => setStatusFor(c, 'launch')}>Launch</button>
                                        )}
                                        {c.remote_id && c.status === 'ACTIVE' && (
                                            <button className={ghost} onClick={() => setStatusFor(c, 'pause')}>Pause</button>
                                        )}
                                        {c.remote_id && (
                                            <button className={ghost} onClick={() => loadInsights(c.id)}>Insights</button>
                                        )}
                                        <button className="px-[12px] py-[6px] rounded-[8px] text-[12px] bg-carbon-50 text-carbon-500 hover:bg-carbon-100"
                                            onClick={() => remove(c.id)}>Delete</button>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </AppLayout>
    );
}
