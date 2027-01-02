import { NumberInput, Range } from '@components/Controls';
import { useEffect, useState } from 'react';
import axios from 'axios';
import { useToastStore } from '@stores/useToastStore';
import { useTranslation } from '@hooks/useTranslation';
import {
    AlertTriangle, BarChart3, Check, Clapperboard, ImageIcon, Loader2, RefreshCw, Sparkles, X,
} from 'lucide-react';
import PageHeader from '@components/UI/PageHeader';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { PlanScene } from '@/scenes/strategy';

interface Strategy {
    id: string;
    brand_name: string | null;
    brand_voice: string | null;
    audience: string | null;
    goals: string[] | null;
    pillars: string[] | null;
    channels: string[] | null;
    weekly_cadence: number;
    autopilot: 'suggest' | 'auto';
    status: string;
    image_enabled: boolean;
    image_count: number | null;
    video_enabled: boolean;
    video_count: number;
    video_seconds: number;
    video_quality: string;
}

// `seconds` is each tier's API-allowed clip lengths (verified against the OpenAI
// API). They're identical today (4/8/12) but driven per-tier so the picker always
// reflects what the chosen model actually supports.
const VIDEO_TIERS = [
    { key: '720p',      label: 'sora-2 · 720p',      price: 0.10, seconds: [4, 8, 12] },
    { key: 'pro_1024p', label: 'sora-2-pro · 1024p', price: 0.50, seconds: [4, 8, 12] },
    { key: 'pro_1080p', label: 'sora-2-pro · 1080p', price: 0.70, seconds: [4, 8, 12] },
] as const;

const nearest = (value: number, options: readonly number[]): number =>
    options.reduce((p, c) => (Math.abs(c - value) < Math.abs(p - value) ? c : p), options[0]);

interface Integration {
    id: string;
    name: string;
    identifier: string;
    username: string;
    disabled: boolean;
}

interface Run {
    id: string;
    type: string;
    status: 'processing' | 'done' | 'failed';
    summary: string | null;
    posts_created: number;
    error: string | null;
    created_at: string;
    data?: { recommendations?: string[]; posts_analyzed?: number } | null;
}

interface Draft {
    id: string;
    content: string;
    published_at: string | null;
    image: { id: string; url: string; is_video?: boolean }[] | null;
    integration?: { identifier: string; name: string };
}

const input =
    'w-full rounded-lg border border-carbon-200 bg-card px-3.5 py-2.5 text-sm text-carbon-900 outline-none transition-colors placeholder:text-carbon-400 focus:border-carbon-300 focus:ring-2 focus:ring-pulse-500/15';
const btn =
    'inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-carbon-900 px-4 text-sm font-semibold text-carbon-0 transition-colors hover:bg-carbon-800 disabled:opacity-50';
const label = 'mb-1.5 block text-caption font-semibold text-carbon-600';
const chip = (on: boolean) => cn(
    'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
    on ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 bg-card text-carbon-600 hover:border-carbon-300',
);

export default function StrategyPanel() {
    const showToast = useToastStore((s) => s.show);
    const { t } = useTranslation();
    const [approvingId, setApprovingId] = useState<string | null>(null);
    const [loading, setLoading]         = useState(true);
    const [strategy, setStrategy]       = useState<Strategy | null>(null);
    const [integrations, setInts]       = useState<Integration[]>([]);
    const [runs, setRuns]               = useState<Run[]>([]);
    const [drafts, setDrafts]           = useState<Draft[]>([]);
    const [planning, setPlanning]       = useState(false);
    const [reviewing, setReviewing]     = useState(false);
    const [insights, setInsights]       = useState<Run | null>(null);
    const [error, setError]             = useState<string | null>(null);

    // form state (used for both onboarding and editing)
    const [form, setForm] = useState({
        brand_name: '', brand_voice: '', audience: '',
        goals: '', pillars: '', channels: [] as string[], weekly_cadence: 4,
        autopilot: 'suggest' as 'suggest' | 'auto',
        image_enabled: true, image_count: 0,
        video_enabled: false, video_count: 0, video_seconds: 8, video_quality: '720p',
    });

    // Total posts a plan will create = posts per channel × selected channels.
    const totalPosts = form.weekly_cadence * form.channels.length;
    const videoTier = VIDEO_TIERS.find((t) => t.key === form.video_quality) ?? VIDEO_TIERS[0];

    const load = async () => {
        const [s, ints, r, d, ins] = await Promise.all([
            axios.get('/api/strategy'),
            axios.get('/api/integrations', { params: { organic: 1 } }),
            axios.get('/api/strategy/runs'),
            axios.get('/api/strategy/drafts'),
            axios.get('/api/strategy/insights'),
        ]);
        const st: Strategy | null = s.data;
        setStrategy(st);
        setInts((ints.data as Integration[]).filter((i) => !i.disabled));
        setRuns(r.data);
        setDrafts(d.data);
        setInsights(ins.data);
        if (st) {
            setForm({
                brand_name: st.brand_name ?? '',
                brand_voice: st.brand_voice ?? '',
                audience: st.audience ?? '',
                goals: (st.goals ?? []).join(', '),
                pillars: (st.pillars ?? []).join(', '),
                channels: st.channels ?? [],
                weekly_cadence: st.weekly_cadence ?? 4,
                autopilot: st.autopilot ?? 'suggest',
                image_enabled: st.image_enabled ?? true,
                image_count: st.image_count ?? 0,
                video_enabled: st.video_enabled ?? false,
                video_count: st.video_count ?? 0,
                video_seconds: st.video_seconds ?? 8,
                video_quality: st.video_quality ?? '720p',
            });
        }
        setLoading(false);
    };

    useEffect(() => { load().catch(() => setLoading(false)); }, []);

    const toList = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

    const save = async () => {
        setError(null);
        try {
            const { data } = await axios.post('/api/strategy', {
                brand_name: form.brand_name,
                brand_voice: form.brand_voice,
                audience: form.audience,
                goals: toList(form.goals),
                pillars: toList(form.pillars),
                channels: form.channels,
                weekly_cadence: Number(form.weekly_cadence),
                autopilot: form.autopilot,
                image_enabled: form.image_enabled,
                image_count: Math.min(Number(form.image_count), totalPosts || 0),
                video_enabled: form.video_enabled,
                video_count: Math.min(Number(form.video_count), totalPosts || 0),
                video_seconds: Number(form.video_seconds),
                video_quality: form.video_quality,
            });
            setStrategy(data);
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? t('strat.err.save'));
        }
    };

    const toggleChannel = (id: string) =>
        setForm((f) => ({
            ...f,
            channels: f.channels.includes(id) ? f.channels.filter((c) => c !== id) : [...f.channels, id],
        }));

    // Trigger a plan (runs in the background on the worker), then poll until done.
    const generatePlan = async () => {
        setError(null);
        setPlanning(true);
        try {
            const { data } = await axios.post('/api/strategy/plan');
            const statusUrl: string = data.status_url;
            for (let i = 0; i < 80; i++) {
                await new Promise((r) => setTimeout(r, 3000));
                const { data: run } = await axios.get(statusUrl);
                if (run.status === 'done' || run.status === 'failed') {
                    if (run.status === 'failed') setError(run.error ?? t('strat.err.plan'));
                    break;
                }
            }
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? t('strat.err.planStart'));
        } finally {
            await load();
            setPlanning(false);
            settleMedia(); // images/videos attach after the run completes — keep refreshing so they appear
        }
    };

    // Refresh just the drafts list (lighter than load()).
    const refreshDrafts = async () => {
        try {
            const { data } = await axios.get('/api/strategy/drafts');
            setDrafts(data);
        } catch { /* ignore */ }
    };

    // Media (images take ~15s, Sora videos take minutes) attach after the plan is
    // marked done. Poll the drafts for a few minutes so they show up on their own.
    const settleMedia = async () => {
        for (let i = 0; i < 30; i++) {
            await new Promise((r) => setTimeout(r, 10000)); // ~5 minutes total
            await refreshDrafts();
        }
    };

    // Trigger a performance review (background), then poll until done.
    const runReview = async () => {
        setError(null);
        setReviewing(true);
        try {
            const { data } = await axios.post('/api/strategy/review');
            const statusUrl: string = data.status_url;
            for (let i = 0; i < 40; i++) {
                await new Promise((r) => setTimeout(r, 3000));
                const { data: run } = await axios.get(statusUrl);
                if (run.status === 'done' || run.status === 'failed') {
                    if (run.status === 'failed') setError(run.error ?? t('strat.err.review'));
                    break;
                }
            }
        } catch (e) {
            if (axios.isAxiosError(e)) setError(e.response?.data?.message ?? t('strat.err.reviewStart'));
        } finally {
            await load();
            setReviewing(false);
        }
    };

    const approve = async (d: Draft) => {
        setError(null);
        setApprovingId(d.id); // shows the inline spinner on the button while it publishes
        try {
            const { data } = await axios.post(`/api/strategy/posts/${d.id}/approve`);
            setDrafts((arr) => arr.filter((x) => x.id !== d.id));
            showToast(data?.state === 'PUBLISHED' ? t('strategy.published') : t('strategy.scheduled'), 'success');
        } catch (e) {
            if (axios.isAxiosError(e)) {
                showToast(e.response?.data?.message ?? t('strategy.approve_failed'), 'error');
            }
        } finally {
            setApprovingId(null);
        }
    };
    const reject = async (id: string) => {
        await axios.post(`/api/strategy/posts/${id}/reject`);
        setDrafts((d) => d.filter((x) => x.id !== id));
    };

    const fmtDateTime = (iso?: string | null) => iso?.slice(0, 16).replace('T', ' ') ?? '';

    if (loading) {
        return (
            <div className="space-y-4">
                <div className="h-16 w-80 animate-pulse rounded-xl bg-carbon-100" />
                <div className="h-[420px] animate-pulse rounded-2xl bg-carbon-100" />
            </div>
        );
    }

    const briefCard = (
        <Panel title={strategy ? t('strat.briefTitle') : t('strat.setupTitle')}>
            <div className="flex flex-col gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                        <label htmlFor="strategy-brandname" className={label}>{t('strat.brandName')}</label>
                        <input id="strategy-brandname" className={input} dir="auto"
                            value={form.brand_name} onChange={(e) => setForm({ ...form, brand_name: e.target.value })} />
                    </div>
                    <div>
                        <label htmlFor="strategy-brandvoice" className={label}>{t('strat.brandVoice')}</label>
                        <textarea id="strategy-brandvoice" className={input} rows={3} dir="auto"
                            value={form.brand_voice} onChange={(e) => setForm({ ...form, brand_voice: e.target.value })} />
                    </div>
                    <div>
                        <label htmlFor="strategy-audience" className={label}>{t('strat.audience')}</label>
                        <textarea id="strategy-audience" className={input} rows={3} dir="auto"
                            value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} />
                    </div>
                    <div>
                        <label htmlFor="strategy-goals" className={label}>{t('strat.goals')}</label>
                        <input id="strategy-goals" className={input} dir="auto"
                            value={form.goals} onChange={(e) => setForm({ ...form, goals: e.target.value })} />
                    </div>
                    <div>
                        <label htmlFor="strategy-pillars" className={label}>{t('strat.pillars')}</label>
                        <input id="strategy-pillars" className={input} dir="auto"
                            value={form.pillars} onChange={(e) => setForm({ ...form, pillars: e.target.value })} />
                    </div>
                </div>

                <div>
                    <span className={label}>{t('strat.channels')}</span>
                    <div className="flex flex-wrap gap-2">
                        {integrations.length === 0 && (
                            <span className="text-xs text-carbon-500">{t('strat.noChannels')}</span>
                        )}
                        {integrations.map((i) => {
                            const on = form.channels.includes(i.identifier);
                            return (
                                <button key={i.id} type="button" onClick={() => toggleChannel(i.identifier)} aria-pressed={on} className={chip(on)}>
                                    {on && <Check size={12} />}
                                    <span className="capitalize">{i.identifier}</span> · {i.name}
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="flex flex-wrap items-end gap-6">
                    <div>
                        <label htmlFor="strategy-cadence" className={label}>{t('strat.cadence')}</label>
                        <NumberInput id="strategy-cadence" min={1} max={21} className={`${input} w-[96px] tabular-nums`}
                            value={form.weekly_cadence}
                            onChange={(e) => setForm({ ...form, weekly_cadence: Number(e.target.value) })} />
                    </div>
                    <div>
                        <span className={label}>{t('strat.mode')}</span>
                        <div className="flex gap-0.5 rounded-lg bg-carbon-100 p-0.5">
                            {(['suggest', 'auto'] as const).map((mode) => (
                                <button key={mode} type="button" onClick={() => setForm({ ...form, autopilot: mode })}
                                    aria-pressed={form.autopilot === mode}
                                    className={cn(
                                        'rounded-md px-3 py-2 text-xs font-medium transition-all',
                                        form.autopilot === mode ? 'bg-card font-semibold text-carbon-900 shadow-sidebar-card' : 'text-carbon-500 hover:text-carbon-900',
                                    )}>
                                    {mode === 'suggest' ? t('strat.mode.suggest') : t('strat.mode.auto')}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                {/* ── Media generation ── */}
                <div className="flex flex-col gap-3 rounded-xl border border-carbon-200 bg-carbon-50 p-4">
                    <div>
                        <div className="text-sm font-semibold text-carbon-900">{t('strat.media')}</div>
                        <div className="mt-0.5 text-xs text-carbon-500">
                            {t('strat.mediaTotal').replace(':total', String(totalPosts)).replace(':cadence', String(form.weekly_cadence)).replace(':channels', String(form.channels.length))}
                        </div>
                        <div className="mt-1 text-[11px] text-carbon-400">
                            {t('strat.mediaShare').replace(':total', String(totalPosts))}
                        </div>
                    </div>

                    {/* Images */}
                    <div className="flex flex-wrap items-center gap-3">
                        <button type="button" onClick={() => setForm({ ...form, image_enabled: !form.image_enabled })}
                            aria-pressed={form.image_enabled} className={chip(form.image_enabled)}>
                            <ImageIcon size={13} />
                            {t('strat.images')}
                        </button>
                        {form.image_enabled && (
                            <label className="flex items-center gap-2 text-xs text-carbon-500">
                                {t('strat.postsWithImage')}
                                <NumberInput min={0} max={totalPosts} className={`${input} w-[76px] py-1.5 tabular-nums`}
                                    value={form.image_count}
                                    onChange={(e) => {
                                        const v = Math.min(Math.max(0, Number(e.target.value) || 0), totalPosts);
                                        const nv = form.video_enabled && v + form.video_count > totalPosts ? totalPosts - v : form.video_count;
                                        setForm({ ...form, image_count: v, video_count: nv });
                                    }} />
                                <span className="text-carbon-400 tabular-nums">/ {totalPosts}</span>
                            </label>
                        )}
                    </div>

                    {/* Videos */}
                    <div className="flex flex-wrap items-start gap-3">
                        <button type="button" onClick={() => setForm({ ...form, video_enabled: !form.video_enabled })}
                            aria-pressed={form.video_enabled} className={chip(form.video_enabled)}>
                            <Clapperboard size={13} />
                            {t('strat.videos')}
                        </button>
                        {form.video_enabled && (
                            <div className="flex flex-col gap-2.5">
                                <label className="flex items-center gap-2 text-xs text-carbon-500">
                                    {t('strat.postsWithVideo')}
                                    <NumberInput min={0} max={totalPosts} className={`${input} w-[76px] py-1.5 tabular-nums`}
                                        value={form.video_count}
                                        onChange={(e) => {
                                            const v = Math.min(Math.max(0, Number(e.target.value) || 0), totalPosts);
                                            const ni = form.image_enabled && v + form.image_count > totalPosts ? totalPosts - v : form.image_count;
                                            setForm({ ...form, video_count: v, image_count: ni });
                                        }} />
                                    <span className="text-carbon-400 tabular-nums">/ {totalPosts}</span>
                                </label>
                                <label className="flex items-center gap-2.5 text-xs text-carbon-500">
                                    {t('strat.clipLength')}
                                    <Range 
                                        min={videoTier.seconds[0]}
                                        max={videoTier.seconds[videoTier.seconds.length - 1]}
                                        step={videoTier.seconds.length > 1 ? videoTier.seconds[1] - videoTier.seconds[0] : 1}
                                        value={form.video_seconds}
                                        onChange={(e) => setForm({ ...form, video_seconds: nearest(Number(e.target.value), videoTier.seconds) })}
                                        className="w-[140px]" />
                                    <span className="font-semibold tabular-nums text-carbon-900">{form.video_seconds}s</span>
                                    <span className="text-carbon-400">({videoTier.seconds.join(' / ')})</span>
                                </label>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs text-carbon-500">{t('strat.quality')}</span>
                                    {VIDEO_TIERS.map((tier) => (
                                        <button key={tier.key} type="button"
                                            onClick={() => setForm({ ...form, video_quality: tier.key, video_seconds: nearest(form.video_seconds, tier.seconds) })}
                                            aria-pressed={form.video_quality === tier.key}
                                            className={cn(chip(form.video_quality === tier.key), 'px-2.5 py-1 text-[11px]')}>
                                            {tier.label}
                                        </button>
                                    ))}
                                </div>
                                <div className="font-mono text-[11px] text-carbon-400">
                                    {videoTier.label} · {form.video_seconds}s
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                <div className="flex justify-end">
                    <button className={btn} onClick={save}>
                        {strategy ? t('strat.save') : t('strat.create')}
                    </button>
                </div>
            </div>
        </Panel>
    );

    return (
        <div className="mx-auto max-w-[1560px]">
            <PageHeader
                eyebrow={t('page.eyebrow.ai')}
                title={t('strat.title')}
                subtitle={t('strat.sub')}
                actions={strategy && (
                    <>
                        <button
                            className="inline-flex h-10 items-center gap-2 rounded-lg border border-carbon-200 bg-card px-4 text-sm font-semibold text-carbon-900 transition-colors hover:bg-carbon-50 disabled:opacity-50"
                            onClick={runReview} disabled={reviewing}>
                            {reviewing ? <Loader2 size={15} className="animate-spin" /> : <BarChart3 size={15} />}
                            {reviewing ? t('strat.reviewing') : t('strat.review')}
                        </button>
                        <button className={cn(btn, 'bg-pulse-600 text-white shadow-card hover:bg-pulse-700 hover:shadow-cta')} onClick={generatePlan} disabled={planning}>
                            {planning ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                            {planning ? t('strat.planning') : t('strat.generate')}
                        </button>
                    </>
                )}
            />

            {error && (
                <div className="mb-5 flex items-start gap-2 rounded-xl border border-error-border bg-error-bg px-4 py-3 text-sm text-error">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                    <span className="break-words [overflow-wrap:anywhere]">{error}</span>
                </div>
            )}

            {!strategy ? (
                <div className="max-w-[860px]">{briefCard}</div>
            ) : (
                <>
                <PlanScene plan={strategy} channels={integrations.filter((i) => strategy.channels?.includes(i.id))} drafts={drafts} />
                <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
                    <div className="flex min-w-0 flex-col gap-5">
                        {/* ── Drafts awaiting approval ── */}
                        <Panel
                            title={<>{t('strat.drafts')} <span className="ms-1 rounded-full bg-carbon-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-carbon-600">{drafts.length}</span></>}
                            action={
                                <button onClick={refreshDrafts}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-carbon-200 px-3 text-xs font-medium text-carbon-600 transition-colors hover:bg-carbon-50">
                                    <RefreshCw size={13} />
                                    {t('strat.refreshMedia')}
                                </button>
                            }
                            bodyClassName={drafts.length === 0 ? 'p-5' : 'p-3'}
                        >
                            {drafts.length === 0 ? (
                                <p className="text-sm text-carbon-500">{t('strat.noDrafts')}</p>
                            ) : (
                                <div className="flex flex-col gap-2.5">
                                    {drafts.map((d) => (
                                        <div key={d.id} id={`draft-${d.id}`} className="flex gap-3 rounded-xl border border-carbon-200 bg-carbon-50 p-3">
                                            {d.image?.[0]?.url && (
                                                (d.image[0].is_video || d.image[0].url.endsWith('.mp4')) ? (
                                                    <video src={d.image[0].url} autoPlay loop muted playsInline controls
                                                        className="h-[142px] w-[80px] shrink-0 rounded-lg bg-black object-cover" />
                                                ) : (
                                                    <img src={d.image[0].url} alt="" className="size-16 shrink-0 rounded-lg object-cover" />
                                                )
                                            )}
                                            <div className="min-w-0 flex-1">
                                                <div className="mb-1 flex items-center gap-1.5 text-[11px] text-carbon-500">
                                                    <span className="rounded-full border border-carbon-200 bg-card px-2 py-0.5 font-medium capitalize text-carbon-700">{d.integration?.identifier ?? t('strat.channel')}</span>
                                                    <span className="font-mono tabular-nums">{fmtDateTime(d.published_at)}</span>
                                                </div>
                                                <div dir="auto" className="whitespace-pre-wrap text-sm text-carbon-900">{d.content}</div>
                                                {d.published_at && new Date(d.published_at) < new Date() && (
                                                    <div className="mt-1.5 flex items-start gap-1.5 text-[11px] text-warning">
                                                        <AlertTriangle size={12} className="mt-px shrink-0" />
                                                        {t('strat.pastDate')}
                                                    </div>
                                                )}
                                            </div>
                                            <div className="flex shrink-0 flex-col gap-1.5">
                                                <button onClick={() => approve(d)} disabled={approvingId === d.id}
                                                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-success-border bg-success-bg px-3 text-xs font-semibold text-success transition-colors hover:brightness-95 disabled:opacity-70">
                                                    {approvingId === d.id ? (
                                                        <>
                                                            <Loader2 size={12} className="animate-spin" />
                                                            {(!d.published_at || new Date(d.published_at) <= new Date())
                                                                ? t('strategy.publishing')
                                                                : t('strategy.scheduling')}
                                                        </>
                                                    ) : (<><Check size={13} />{t('strategy.approve')}</>)}
                                                </button>
                                                <button onClick={() => reject(d.id)}
                                                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-carbon-200 bg-card px-3 text-xs font-medium text-carbon-600 transition-colors hover:border-error-border hover:text-error">
                                                    <X size={13} />
                                                    {t('strat.reject')}
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </Panel>

                        {briefCard}
                    </div>

                    <div className="flex flex-col gap-5">
                        {/* ── Performance insights (latest review) ── */}
                        {insights && (
                            <Panel title={t('strat.insights')}>
                                <p dir="auto" className="mb-3 text-sm leading-relaxed text-carbon-700">{insights.summary}</p>
                                {!!insights.data?.recommendations?.length && (
                                    <ul className="flex flex-col gap-2">
                                        {insights.data.recommendations.map((rec, i) => (
                                            <li key={i} className="flex gap-2 text-sm text-carbon-600">
                                                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-pulse-600" />
                                                <span dir="auto">{rec}</span>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                                <div className="mt-3 border-t border-carbon-100 pt-3 text-[11px] text-carbon-400">
                                    {t('strat.analyzed').replace(':n', String(insights.data?.posts_analyzed ?? 0))} · {insights.created_at?.slice(0, 10)}
                                </div>
                            </Panel>
                        )}

                        {/* ── Activity feed ── */}
                        {runs.length > 0 && (
                            <Panel title={t('strat.activity')}>
                                <ol className="relative flex flex-col gap-3.5 border-s border-carbon-200 ps-4">
                                    {runs.map((r) => (
                                        <li key={r.id} className="relative text-sm">
                                            <span className={cn(
                                                'absolute -start-[21px] top-1.5 size-2.5 rounded-full ring-4 ring-card',
                                                r.status === 'done' ? 'bg-success' : r.status === 'failed' ? 'bg-error' : 'bg-warning',
                                            )} />
                                            <div dir="auto" className="text-carbon-700">{r.summary ?? r.error ?? `${r.type} — ${r.status}`}</div>
                                            <div className="mt-0.5 font-mono text-[11px] text-carbon-400">{fmtDateTime(r.created_at)}</div>
                                        </li>
                                    ))}
                                </ol>
                            </Panel>
                        )}
                    </div>
                </div>
                </>
            )}
        </div>
    );
}
