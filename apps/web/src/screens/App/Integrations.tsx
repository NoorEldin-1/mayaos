'use client';

import { Check, Select, TextArea } from '@components/Controls';
import { Window } from '@components/UI/Window';
import { askFirst } from '@components/UI/Ask';
import { useState, useEffect, type FormEvent } from 'react';
import { Head, usePage } from '@/lib/inertia';
import axios from 'axios';
import AppLayout from '@components/Layout/AppLayout';
import Tabs from '@components/UI/Tabs';
import PageHeader from '@components/UI/PageHeader';
import { Boxes, CheckCircle2, LayoutGrid, Plug, Plus } from 'lucide-react';
import KpiCard from '@components/UI/KpiCard';
import { useTranslation } from '@hooks/useTranslation';
import { OrbitScene } from '@/scenes/system';
import ConnectedApps from '@/modules/connectors';
import { HealthLine, whyOf } from '@/modules/connection-health';
import { localize } from '@/modules/messages';
import { post, type Row, useApi, useIsAdmin, useRun, useWords } from '@/modules/kit';
import { PageProps } from '@/Types';

interface Integration {
    id: string;
    name: string;
    identifier: string;
    username: string;
    profile_picture: string | null;
    disabled: boolean;
    created_at?: string | null;
    /** Set when the shared Meta grant no longer covers this card: 'page' | 'instagram' | 'token'. */
    needs_reconnect?: string[] | null;
    status?: string;
    error_code?: string | null;
}

interface Provider {
    identifier: string;
    name: string;
    /** False until the administrator of the platform has set this network up. */
    ready?: boolean;
}

const PROVIDER_COLORS: Record<string, string> = {
    twitter:   'bg-black',
    facebook:  'bg-blue-700', // brand-ok: the network’s own colour
    instagram: 'bg-pink-600', // brand-ok: the network’s own colour
    linkedin:  'bg-blue-600', // brand-ok: the network’s own colour
    youtube:   'bg-red-600', // brand-ok: the network’s own colour
    tiktok:    'bg-black',
    pinterest: 'bg-red-500', // brand-ok: the network’s own colour
    reddit:    'bg-orange-600', // brand-ok: the network’s own colour
    threads:   'bg-black',
    bluesky:    'bg-sky-500', // brand-ok: the network’s own colour
    meta_ads:   'bg-blue-500', // brand-ok: the network’s own colour
    tiktok_ads: 'bg-black',
    linkedin_ads: 'bg-sky-700', // brand-ok: the network’s own colour
    facebook_page_insights:  'bg-blue-700', // brand-ok: the network’s own colour
    instagram_page_insights: 'bg-pink-600', // brand-ok: the network’s own colour
    threads_page_insights:   'bg-black',
    youtube_page_insights:   'bg-red-600', // brand-ok: the network’s own colour
    linkedin_page_insights:  'bg-blue-600', // brand-ok: the network’s own colour
    tiktok_page_insights:    'bg-black',
    twitter_page_insights:   'bg-black',
    twitter_ads:  'bg-black',
    google_ads: 'bg-red-600', // brand-ok: the network’s own colour
    messenger:    'bg-[#0084FF]',
    instagram_dm: 'bg-pink-600', // brand-ok: the network’s own colour
    whatsapp:     'bg-[#25D366]',
};

const DISABLED_PROVIDERS = ['pinterest', 'reddit'];

// The Add tab groups providers by what the connection is actually used for, so a
// card is never ambiguous: posting channels, ad accounts, and the inbox channels.
const ADS_IDENTIFIERS       = ['meta_ads', 'tiktok_ads', 'linkedin_ads', 'google_ads', 'twitter_ads'];
const MESSAGING_IDENTIFIERS = ['messenger', 'instagram_dm', 'whatsapp', 'telegram', 'twilio_sms', 'twilio_voice', 'gmail', 'outlook', 'sendgrid', 'x_dm'];
/** Connected with a key, which is typed on the tab of the apps. */
const BY_KEY = ['telegram', 'twilio_sms', 'sendgrid'];
const INSIGHTS_IDENTIFIERS  = [
    'facebook_page_insights', 'instagram_page_insights', 'threads_page_insights',
    'youtube_page_insights', 'linkedin_page_insights', 'tiktok_page_insights',
    'twitter_page_insights',
];

/** "7 Aug 2026" — compact enough to sit on the card's title row. */
const connectedOn = (iso?: string | null): string =>
    iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

const PROVIDER_SECTIONS = [
    { key: 'social',    match: (id: string) => !ADS_IDENTIFIERS.includes(id) && !MESSAGING_IDENTIFIERS.includes(id) && !INSIGHTS_IDENTIFIERS.includes(id) },
    { key: 'ads',       match: (id: string) => ADS_IDENTIFIERS.includes(id) },
    { key: 'messaging', match: (id: string) => MESSAGING_IDENTIFIERS.includes(id) },
    { key: 'insights',  match: (id: string) => INSIGHTS_IDENTIFIERS.includes(id) },
] as const;

/** Minimal surface of the Facebook JS SDK used by the Embedded Signup popup. */
interface FBSdk {
    init(opts: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void;
    login(
        cb: (response: { authResponse?: { code?: string } }) => void,
        opts: {
            config_id: string;
            response_type: string;
            override_default_response_type: boolean;
            extras: Record<string, unknown>;
        },
    ): void;
}

export default function Integrations() {
    const { t } = useTranslation();
    const { tr, say, lang } = useWords();
    const admin = useIsAdmin();
    const { busy, run, notice: toast } = useRun();
    const overview = useApi('/api/integrations/overview');
    const health = useApi<Record<string, Row>>(admin ? '/api/integrations/health' : null);
    const { flash } = usePage<PageProps>().props;
    const [integrations, setIntegrations] = useState<Integration[]>([]);
    const [providers, setProviders]       = useState<Provider[]>([]);
    const [loading, setLoading]           = useState(true);
    /** Accounts whose picture no longer opens: links of the platforms run out. */
    const [lost, setLost]                 = useState(new Set<string>());
    const [tab, setTab]                   = useState<'connected' | 'add' | 'apps'>('connected');
    const [pageError, setPageError]       = useState<string | null>(null);
    const [templatesOpen, setTemplatesOpen] = useState(false);
    const [waConnecting, setWaConnecting] = useState(false);
    const [metaNotice, setMetaNotice]     = useState<string | null>(null);
    const [pending, setPending]           = useState<PendingAccounts | null>(null);
    const [notice, setNotice]             = useState<string | null>(null);
    const [blueskyOpen, setBlueskyOpen]   = useState(false);

    // Accounts from the last Instagram (Unified) login that have no card yet:
    // Meta keeps every account ever shared, so the user picks which to add.
    const loadPending = () => {
        if (!admin) return;
        axios.get('/api/integrations/pending')
            .then(r => setPending(r.data && r.data.accounts?.length ? r.data : null))
            .catch(() => setPending(null));
    };

    useEffect(loadPending, []);

    const loadIntegrations = () => {
        Promise.all([
            axios.get('/api/integrations'),
            axios.get('/api/integrations/providers'),
        ]).then(([intRes, provRes]) => {
            setIntegrations(intRes.data);
            setProviders(provRes.data);
        }).finally(() => setLoading(false));
    };
    const recount = () => { overview.reload(); health.reload(); };
    const refresh = () => { loadIntegrations(); recount(); };

    const test = async (int: Integration) => {
        const answer = await run(`test-${int.id}`, () => post(`/api/integrations/${int.id}/test`));
        refresh();
        if (!answer) return;
        if (answer.status !== 'ok') toast(say(whyOf(answer.reason_code)), false);
        else toast(answer.reason_code === 'unchecked' ? tr('This network has no way to check a connection. Nothing is known to be wrong.', 'لا تتيح هذه الشبكة فحص الربط، ولا توجد مشكلة معروفة.') : tr('This connection works.', 'هذا الربط يعمل.'), true);
    };

    useEffect(loadIntegrations, []);
    useEffect(() => { if (window.location.hash === '#apps') setTab('apps'); }, []);

    const toggle = async (id: string, disabled: boolean) => {
        const endpoint = disabled ? 'enable' : 'disable';
        const res = await axios.patch(`/api/integrations/${id}/${endpoint}`);
        setIntegrations(prev => prev.map(i => i.id === id ? res.data : i));
        recount();
    };

    const remove = async (id: string) => {
        if (!(await askFirst({ title: t('integrations.remove'), text: t('integrations.removeConfirm'), action: t('integrations.remove') }))) return;
        await axios.delete(`/api/integrations/${id}`);
        setIntegrations(prev => prev.filter(i => i.id !== id));
        recount();
    };

    const connect = (identifier: string) => {
        // WhatsApp uses the SELF-HOSTED Embedded Signup popup: the Meta-hosted
        // onboarding link completes on Meta's side without ever redirecting back
        // to our callback (observed live), so the OAuth code + asset ids must be
        // captured client-side from the popup instead.
        if (identifier === 'whatsapp') {
            launchWhatsAppSignup();
            return;
        }
        // Bluesky has no sign-in page to send people to.
        if (identifier === 'bluesky') {
            setBlueskyOpen(true);
            return;
        }
        if (BY_KEY.includes(identifier)) {
            setTab('apps');
            return;
        }
        // Numbers for calls are set up beside the calls.
        if (identifier === 'twilio_voice') {
            window.location.href = '/call-center';
            return;
        }
        // These all sign in to the same Meta app, so they share one grant per
        // person: a login that unticks a Page/account silently breaks the other
        // cards. Explain that once before sending the user to Meta.
        if (META_SHARED_GRANT.includes(identifier) && localStorage.getItem(META_NOTICE_KEY) !== '1') {
            setMetaNotice(identifier);
            return;
        }
        window.location.href = `/integrations/connect/${identifier}`;
    };

    /** Load the Facebook JS SDK once and resolve with the FB global. */
    const loadFacebookSdk = (appId: string, version: string): Promise<FBSdk> =>
        new Promise((resolve, reject) => {
            const w = window as unknown as { FB?: FBSdk };
            if (w.FB) { resolve(w.FB); return; }

            const script = document.createElement('script');
            script.src = 'https://connect.facebook.net/en_US/sdk.js';
            script.async = true;
            script.onload = () => {
                const fb = (window as unknown as { FB?: FBSdk }).FB;
                if (!fb) { reject(new Error('SDK load failed')); return; }
                fb.init({ appId, autoLogAppEvents: false, xfbml: false, version });
                resolve(fb);
            };
            script.onerror = () => reject(new Error('SDK load failed'));
            document.body.appendChild(script);
        });

    const launchWhatsAppSignup = async () => {
        setPageError(null);
        setWaConnecting(true);

        // Asset ids arrive out-of-band via a message event from the popup —
        // captured here and combined with the OAuth code from FB.login.
        const session: { waba_id?: string; phone_number_id?: string } = {};
        const onMessage = (event: MessageEvent) => {
            if (!String(event.origin).endsWith('facebook.com')) return;
            try {
                const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
                if (data?.type === 'WA_EMBEDDED_SIGNUP' && data?.data) {
                    if (data.data.waba_id) session.waba_id = String(data.data.waba_id);
                    if (data.data.phone_number_id) session.phone_number_id = String(data.data.phone_number_id);
                }
            } catch { /* non-JSON frames are not ours */ }
        };
        window.addEventListener('message', onMessage);

        const finish = () => {
            window.removeEventListener('message', onMessage);
            setWaConnecting(false);
        };

        try {
            const { data: cfg } = await axios.get('/api/integrations/whatsapp/signup-config');
            const FB = await loadFacebookSdk(cfg.app_id, cfg.graph_version);

            FB.login((response) => {
                const code = response?.authResponse?.code;
                if (!code) { finish(); return; } // user closed / cancelled the popup

                axios.post('/api/integrations/whatsapp/finalize', {
                    code,
                    waba_id: session.waba_id ?? null,
                    phone_number_id: session.phone_number_id ?? null,
                })
                    .then(() => { refresh(); setTab('connected'); })
                    .catch(e => setPageError(
                        axios.isAxiosError<{ message?: string }>(e)
                            ? e.response?.data?.message ?? t('integrations.whatsapp.failed')
                            : t('integrations.whatsapp.failed'),
                    ))
                    .finally(finish);
            }, {
                config_id: cfg.config_id,
                response_type: 'code',
                override_default_response_type: true,
                extras: {
                    sessionInfoVersion: '3',
                    featureType: 'whatsapp_business_app_onboarding',
                },
            });
        } catch {
            finish();
            setPageError(t('integrations.whatsapp.failed'));
        }
    };

    return (
        <AppLayout>
            <Head title={t('integrations.title')} />
            <div>
                <PageHeader
                    eyebrow={t('page.eyebrow.workspace')}
                    title={t('integrations.title')}
                    subtitle={t('integrations.sub')}
                    actions={admin && tab === 'connected' && (
                        <button onClick={() => setTab('add')} className="inline-flex h-10 items-center gap-1.5 rounded-lg px-4 text-sm font-semibold bg-carbon-900 text-carbon-0 hover:bg-carbon-800">
                            <Plus size={16} /> {t('integrations.tab.add')}
                        </button>
                    )}
                />

                {flash?.error && (
                    <div dir="auto" className="mb-[16px] rounded-xl border border-error-border bg-error-bg px-4 py-3 text-[13px] text-error break-words [overflow-wrap:anywhere]">
                        {localize(flash.error, lang)}
                    </div>
                )}
                {flash?.warning && (
                    <div dir="auto" className="mb-[16px] rounded-xl border border-warning-border bg-warning-bg px-4 py-3 text-[13px] text-warning break-words [overflow-wrap:anywhere]">
                        {localize(flash.warning, lang)}
                    </div>
                )}
                {flash?.success && (
                    <div dir="auto" className="mb-[16px] rounded-xl border border-success-border bg-success-bg px-4 py-3 text-[13px] text-success break-words [overflow-wrap:anywhere]">
                        {localize(flash.success, lang)}
                    </div>
                )}
                {notice && (
                    <div dir="auto" className="mb-[16px] rounded-xl border border-success-border bg-success-bg px-4 py-3 text-[13px] text-success break-words [overflow-wrap:anywhere]">
                        {notice}
                    </div>
                )}
                {pageError && (
                    <div dir="auto" className="mb-[16px] rounded-xl border border-error-border bg-error-bg px-4 py-3 text-[13px] text-error break-words [overflow-wrap:anywhere]">
                        {pageError}
                    </div>
                )}

                <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <KpiCard label={tr('Connected', 'مربوط')} value={overview.data?.connected} icon={CheckCircle2} />
                    <KpiCard label={tr('Ready to connect', 'متاح للربط')} value={overview.data?.available} icon={Plug} />
                    <KpiCard label={tr('All apps', 'كل التطبيقات')} value={overview.data?.catalogue} icon={LayoutGrid} />
                    <KpiCard label={tr('Kinds', 'الأنواع')} value={overview.data?.categories} icon={Boxes} />
                </div>

                {/* Tabs */}
                <Tabs
                    tabs={[
                        { key: 'connected' as const, label: t('integrations.tab.connected'), count: integrations.length },
                        { key: 'add' as const,       label: t('integrations.tab.add') },
                        { key: 'apps' as const,      label: tr('Apps', 'التطبيقات') },
                    ]}
                    active={tab}
                    onChange={setTab}
                />

                {tab === 'apps' ? <ConnectedApps onChange={overview.reload} /> : loading ? (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map(i => <div key={i} className="h-[150px] animate-pulse rounded-2xl bg-carbon-100" />)}</div>
                ) : <OrbitScene
                    core={tr('accounts', 'حساب')}
                    near={integrations.map((int) => ({
                        id: int.id, title: int.name, image: int.profile_picture, owner: int.username ? `@${int.username}` : undefined, status: int.disabled ? tr('Paused', 'متوقف') : int.needs_reconnect?.length ? tr('Sign in again', 'يحتاج دخولًا جديدًا') : tr('In use', 'مستخدم'),
                        tone: int.disabled ? 'neutral' as const : int.needs_reconnect?.length ? 'warn' as const : 'good' as const, facts: [[tr('Network', 'الشبكة'), providers.find((p) => p.identifier === int.identifier)?.name ?? int.identifier], [tr('Since', 'منذ'), connectedOn(int.created_at)]],
                        ...(admin && int.needs_reconnect?.length ? { onOpen: () => connect(int.identifier), open: tr('Sign in to it', 'تسجيل الدخول إليه') } : {}),
                    }))}
                    far={providers.filter((p) => p.ready !== false && !DISABLED_PROVIDERS.includes(p.identifier) && !integrations.some((int) => int.identifier === p.identifier)).map((p) => ({
                        id: p.identifier, title: p.name, tone: 'neutral' as const, ...(admin && !(p.identifier === 'whatsapp' && waConnecting) ? { onOpen: () => connect(p.identifier), open: tr('Connect it now', 'ربطه الآن') } : {}),
                    }))}
                >{tab === 'connected' ? (
                    integrations.length === 0 ? (
                        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-carbon-200 bg-card py-16 text-center">
                            <span className="grid size-12 place-items-center rounded-2xl bg-carbon-100 text-carbon-400"><Plug size={20} /></span>
                            <p className="text-sm text-carbon-500">{t('integrations.empty')}</p>
                            {admin && <button onClick={() => setTab('add')} className="h-10 px-5 rounded-lg text-sm font-semibold bg-carbon-900 text-carbon-0 hover:bg-carbon-800">
                                {t('integrations.empty.cta')}
                            </button>}
                        </div>
                    ) : (
                        // Grouped by connection type, mirroring the Add Channel
                        // tab so a card sits in the same place it was created
                        // from. Newest connection first within each group.
                        <div className="flex flex-col gap-[28px]">
                        {PROVIDER_SECTIONS.map(section => {
                            const sectionIntegrations = integrations
                                .filter(int => section.match(int.identifier))
                                .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));

                            if (sectionIntegrations.length === 0) return null;

                            return (
                            <div key={section.key}>
                                <h2 className="mb-3.5 flex items-center gap-2 text-body font-bold text-carbon-900">
                                    {t(`integrations.${section.key}.title`)}
                                    <span className="rounded-full bg-carbon-100 px-2 py-0.5 font-mono text-[11px] font-medium text-carbon-500">{sectionIntegrations.length}</span>
                                </h2>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
                            {sectionIntegrations.map(int => (
                                <div key={int.id} className={`bg-card border rounded-2xl p-5 flex flex-col gap-3 transition-shadow hover:shadow-card ${int.disabled ? 'border-error-border opacity-60' : int.needs_reconnect?.length ? 'border-warning-border' : 'border-carbon-200'}`}>
                                    <div className="flex items-center gap-[12px]">
                                        {int.profile_picture && !lost.has(int.id) ? (
                                            <img src={int.profile_picture} alt="" onError={() => setLost((now) => new Set(now).add(int.id))} className="w-[40px] h-[40px] rounded-full object-cover" />
                                        ) : (
                                            <div className={`w-[40px] h-[40px] rounded-full ${PROVIDER_COLORS[int.identifier] ?? 'bg-pulse-600'} flex items-center justify-center text-white font-bold text-[16px] ring-1 ring-inset ring-white/10`}>
                                                {int.name[0]}
                                            </div>
                                        )}
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-baseline gap-[8px]">
                                                <p dir="auto" className="text-[14px] font-semibold text-carbon-900 truncate">{int.name}</p>
                                                {int.created_at && (
                                                    <span
                                                        className="text-[11px] text-carbon-500 whitespace-nowrap ms-auto shrink-0"
                                                        title={`Connected ${new Date(int.created_at).toLocaleString()}`}
                                                    >
                                                        {connectedOn(int.created_at)}
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-[12px] text-carbon-500 truncate"><bdi>@{int.username}</bdi> · {providers.find(p => p.identifier === int.identifier)?.name ?? int.identifier}</p>
                                        </div>
                                    </div>
                                    {!!int.needs_reconnect?.length && (
                                        <div dir="auto" className="rounded-xl border border-warning-border bg-warning-bg px-3 py-2.5 flex flex-col gap-2">
                                            <p className="text-[12px] font-semibold text-warning">{t('integrations.needsReconnect.title')}</p>
                                            <p className="text-[12px] text-carbon-700">
                                                {int.needs_reconnect.includes('token')
                                                    ? (int.status === 'expired' ? say(whyOf(int.error_code)) : t('integrations.needsReconnect.token'))
                                                    : int.needs_reconnect.includes('instagram')
                                                        ? t('integrations.needsReconnect.instagram')
                                                        : t('integrations.needsReconnect.page')}
                                            </p>
                                            {admin && <button
                                                onClick={() => connect(int.identifier)}
                                                className="h-8 rounded-lg text-[12px] font-semibold bg-blaze-400 text-ink transition hover:opacity-90"
                                            >
                                                {t('integrations.needsReconnect.action')}
                                            </button>}
                                        </div>
                                    )}
                                    {!int.disabled && !int.needs_reconnect?.length && <HealthLine health={health.data?.[int.id]} />}
                                    {int.identifier === 'whatsapp' && (
                                        <button
                                            onClick={() => setTemplatesOpen(true)}
                                            className="h-9 rounded-lg text-[13px] font-medium text-carbon-700 border border-carbon-200 hover:bg-carbon-50 hover:text-carbon-900 transition-colors"
                                        >
                                            {t('integrations.whatsapp.templates')}
                                        </button>
                                    )}
                                    {admin && <div className="flex gap-[8px]">
                                        {!int.disabled && (
                                            <button
                                                onClick={() => void test(int)}
                                                disabled={busy === `test-${int.id}`}
                                                aria-label={tr(`Test ${int.name}`, `فحص ${int.name}`)}
                                                className="h-9 px-3 rounded-lg text-[13px] font-medium border border-carbon-200 text-carbon-700 transition-colors hover:bg-carbon-50 hover:text-carbon-900 disabled:opacity-40"
                                            >
                                                {busy === `test-${int.id}` ? '…' : tr('Test', 'فحص')}
                                            </button>
                                        )}
                                        <button
                                            onClick={() => toggle(int.id, int.disabled)}
                                            className={`flex-1 h-9 rounded-lg text-[13px] font-medium border transition-colors ${int.disabled ? 'border-success-border bg-success-bg text-success hover:opacity-90' : 'border-carbon-200 text-carbon-700 hover:bg-carbon-50 hover:text-carbon-900'}`}
                                        >
                                            {int.disabled ? t('integrations.enable') : t('integrations.disable')}
                                        </button>
                                        <button
                                            onClick={() => remove(int.id)}
                                            className="h-9 px-3 rounded-lg text-[13px] font-medium border border-error-border text-error transition-colors hover:bg-error-bg"
                                        >
                                            {t('integrations.remove')}
                                        </button>
                                    </div>}
                                </div>
                            ))}
                        </div>
                            </div>
                            );
                        })}
                        </div>
                    )
                ) : (
                    <div className="flex flex-col gap-[28px]">
                        {PROVIDER_SECTIONS.map(section => {
                            const sectionProviders = providers.filter(p => section.match(p.identifier));
                            if (sectionProviders.length === 0) return null;

                            return (
                                <div key={section.key}>
                                    <h2 className="mb-1 text-body font-bold text-carbon-900">{t(`integrations.${section.key}.title`)}</h2>
                                    <p className="text-[13px] text-carbon-500 mb-3.5">{t(`integrations.${section.key}.subtitle`)}</p>
                                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
                                        {sectionProviders.map(p => {
                                            const isDisabled = DISABLED_PROVIDERS.includes(p.identifier)
                                                || p.ready === false || !admin
                                                || (p.identifier === 'whatsapp' && waConnecting);
                                            return (
                                                <button
                                                    key={p.identifier}
                                                    onClick={() => connect(p.identifier)}
                                                    disabled={isDisabled}
                                                    className={`group bg-card border border-carbon-200 rounded-2xl p-5 flex flex-col items-center gap-3 transition-all ${
                                                        isDisabled ? 'opacity-40 cursor-not-allowed' : 'hover:-translate-y-0.5 hover:border-carbon-300 hover:shadow-card-hover'
                                                    }`}
                                                >
                                                    <div className={`w-12 h-12 rounded-xl ${PROVIDER_COLORS[p.identifier] ?? 'bg-pulse-600'} flex items-center justify-center text-white font-bold text-[20px] shadow-sm ring-1 ring-inset ring-white/10`}>
                                                        {p.name[0]}
                                                    </div>
                                                    <span className="text-[14px] font-semibold text-carbon-900">{p.name}</span>
                                                    <span className="text-[12px] font-medium text-carbon-500 transition-colors group-hover:text-brand">
                                                        {p.identifier === 'whatsapp' && waConnecting
                                                            ? t('integrations.whatsapp.connecting')
                                                            : p.ready === false ? tr('Setup needed', 'يحتاج إلى إعداد') : t('integrations.connect')}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}</OrbitScene>}
            </div>

            {templatesOpen && <WhatsAppTemplatesModal onClose={() => setTemplatesOpen(false)} />}
            {pending && (
                <PendingAccountsModal
                    pending={pending}
                    onDone={message => {
                        setPending(null);
                        if (message) setNotice(message);
                        refresh();
                    }}
                />
            )}
            {blueskyOpen && (
                <BlueskyModal
                    onCancel={() => setBlueskyOpen(false)}
                    onDone={() => {
                        setBlueskyOpen(false);
                        refresh();
                        setTab('connected');
                    }}
                />
            )}
            {metaNotice && (
                <MetaGrantNotice
                    onCancel={() => setMetaNotice(null)}
                    onContinue={dontShow => {
                        if (dontShow) localStorage.setItem(META_NOTICE_KEY, '1');
                        window.location.href = `/integrations/connect/${metaNotice}`;
                    }}
                />
            )}
        </AppLayout>
    );
}

interface PendingAccounts {
    identifier: string;
    label: string;
    accounts: { id: string; username: string | null; name: string | null; picture: string | null; previously_removed: boolean }[];
}

/**
 * After an Instagram (Unified login) connect: the token lists every account
 * ever shared with the app, ticked in that login or not. Only the accounts
 * chosen here get a card; ones removed before start unticked.
 */
function PendingAccountsModal({ pending, onDone }: { pending: PendingAccounts; onDone: (message: string | null) => void }) {
    const { t } = useTranslation();
    const [chosen, setChosen] = useState<string[]>(pending.accounts.filter(a => !a.previously_removed).map(a => a.id));
    const [saving, setSaving] = useState(false);
    const [error, setError]   = useState<string | null>(null);

    const toggleId = (id: string) => setChosen(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

    const submit = async () => {
        setSaving(true);
        setError(null);
        try {
            const r = await axios.post('/api/integrations/pending', { ids: chosen });
            onDone(r.data?.message ?? null);
        } catch (e: unknown) {
            setError(axios.isAxiosError<{ message?: string }>(e) ? e.response?.data?.message ?? t('integrations.pending.failed') : t('integrations.pending.failed'));
            setSaving(false);
        }
    };

    const skip = async () => {
        await axios.delete('/api/integrations/pending').catch(() => undefined);
        onDone(null);
    };

    return (
        // Nothing closes it but an answer: the accounts wait on the server until then.
        <Window onLeave={() => undefined} aria-labelledby="pending-title" className="max-w-[520px]">
                <div className="px-6 pt-5 pb-3 flex flex-col gap-1.5">
                    <h2 id="pending-title" className="font-display text-lg font-bold text-carbon-900">
                        {t('integrations.pending.title').replace(':label', pending.label)}
                    </h2>
                    <p dir="auto" className="text-[13px] leading-[1.6] text-carbon-500">{t('integrations.pending.body')}</p>
                </div>

                <div className="px-6 pb-2 overflow-y-auto scrollbar-custom flex flex-col gap-2">
                    {pending.accounts.map(a => (
                        <label key={a.id} className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 cursor-pointer transition-colors ${chosen.includes(a.id) ? 'border-pulse-500 bg-carbon-50' : 'border-carbon-200 hover:bg-carbon-50'}`}>
                            <Check type="checkbox" checked={chosen.includes(a.id)} onChange={() => toggleId(a.id)} />
                            {a.picture ? (
                                <img src={a.picture} alt="" className="size-9 rounded-full object-cover" />
                            ) : (
                                <span className="grid size-9 place-items-center rounded-full bg-carbon-200 text-carbon-700 text-sm font-bold">{(a.username ?? a.name ?? '?')[0]?.toUpperCase()}</span>
                            )}
                            <span className="flex-1 min-w-0">
                                {a.username ? (
                                    <>
                                        <span className="block truncate text-[13px] font-semibold text-carbon-900"><bdi>@{a.username}</bdi></span>
                                        {a.name && <span dir="auto" className="block truncate text-[12px] text-carbon-500">{a.name}</span>}
                                    </>
                                ) : (
                                    // Facebook Pages have no username: show the Page name.
                                    <span dir="auto" className="block truncate text-[13px] font-semibold text-carbon-900">{a.name ?? a.id}</span>
                                )}
                            </span>
                            {a.previously_removed && (
                                <span className="shrink-0 rounded-full border border-carbon-200 px-2 py-0.5 text-[10px] font-medium text-carbon-500">{t('integrations.pending.removedBefore')}</span>
                            )}
                        </label>
                    ))}
                </div>

                {error && (
                    <div dir="auto" className="mx-6 mt-2 rounded-xl border border-error-border bg-error-bg px-3 py-2 text-[12px] text-error">{error}</div>
                )}

                <div className="flex justify-end gap-2 px-6 py-4 border-t border-carbon-100 mt-2">
                    <button onClick={skip} disabled={saving} className="h-9 px-4 rounded-lg border border-carbon-200 text-[13px] font-medium text-carbon-700 hover:bg-carbon-50">
                        {t('integrations.pending.skip')}
                    </button>
                    <button onClick={submit} disabled={saving || chosen.length === 0} autoFocus className="h-9 px-4 rounded-lg text-[13px] font-semibold bg-carbon-900 text-carbon-0 hover:bg-carbon-800 disabled:opacity-40">
                        {saving ? '…' : t('integrations.pending.add').replace(':count', String(chosen.length))}
                    </button>
                </div>
        </Window>
    );
}

/** Bluesky connects with a handle and an app password, typed here. */
function BlueskyModal({ onCancel, onDone }: { onCancel: () => void; onDone: () => void }) {
    const { t } = useTranslation();
    const [handle, setHandle]     = useState('');
    const [password, setPassword] = useState('');
    const [saving, setSaving]     = useState(false);
    const [error, setError]       = useState<string | null>(null);
    const field = 'h-10 w-full rounded-lg border border-carbon-200 bg-card px-3 text-[13px] text-carbon-900';

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setSaving(true);
        setError(null);
        try {
            await axios.post('/api/integrations/connect/bluesky', { handle: handle.trim().replace(/^@/, ''), app_password: password.trim() });
            onDone();
        } catch (err: unknown) {
            setError(axios.isAxiosError<{ message?: string }>(err) ? err.response?.data?.message ?? t('integrations.bluesky.failed') : t('integrations.bluesky.failed'));
            setSaving(false);
        }
    };

    return (
        <Window onLeave={() => { if (!saving) onCancel(); }} aria-labelledby="bluesky-title" className="max-w-[440px]">
            <form onSubmit={submit} className="flex min-h-0 flex-col gap-4 overflow-y-auto p-6">
                <h2 id="bluesky-title" className="font-display text-lg font-bold text-carbon-900">{t('integrations.bluesky.title')}</h2>
                <p dir="auto" className="text-[13px] leading-[1.6] text-carbon-500">
                    {t('integrations.bluesky.body')}{' '}
                    <a href="https://bsky.app/settings/app-passwords" target="_blank" rel="noopener noreferrer" className="font-medium text-brand underline">{t('integrations.bluesky.link')}</a>
                </p>
                <label className="flex flex-col gap-1.5 text-[13px] font-medium text-carbon-700">
                    {t('integrations.bluesky.handle')}
                    <input dir="ltr" name="handle" value={handle} onChange={e => setHandle(e.target.value)} placeholder="name.bsky.social" autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus required className={field} />
                </label>
                <label className="flex flex-col gap-1.5 text-[13px] font-medium text-carbon-700">
                    {t('integrations.bluesky.password')}
                    <input dir="ltr" name="app_password" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="xxxx-xxxx-xxxx-xxxx" autoComplete="new-password" required className={field} />
                </label>
                {error && <div role="alert" dir="auto" className="rounded-xl border border-error-border bg-error-bg px-3 py-2 text-[12px] text-error">{error}</div>}
                <div className="flex justify-end gap-2">
                    <button type="button" onClick={onCancel} disabled={saving} className="h-9 px-4 rounded-lg border border-carbon-200 text-[13px] font-medium text-carbon-700 hover:bg-carbon-50">
                        {t('integrations.bluesky.cancel')}
                    </button>
                    <button type="submit" disabled={saving || !handle.trim() || !password.trim()} className="h-9 px-4 rounded-lg text-[13px] font-semibold bg-carbon-900 text-carbon-0 hover:bg-carbon-800 disabled:opacity-40">
                        {saving ? '…' : t('integrations.connect')}
                    </button>
                </div>
            </form>
        </Window>
    );
}

/** Connections that sign in to the main Meta app and so share one grant per person. */
const META_SHARED_GRANT = ['facebook', 'facebook_page_insights', 'messenger', 'instagram', 'instagram_page_insights', 'instagram_dm'];
const META_NOTICE_KEY = 'kha.metaGrantNotice.hidden';

/** Shown before a Meta login: unticking a Page/account there breaks the other Meta cards. */
function MetaGrantNotice({ onCancel, onContinue }: { onCancel: () => void; onContinue: (dontShow: boolean) => void }) {
    const { t } = useTranslation();
    const [dontShow, setDontShow] = useState(false);

    return (
        <Window soft onLeave={onCancel} aria-labelledby="meta-notice-title" className="max-w-[520px] gap-3 overflow-y-auto p-6">
                <h2 id="meta-notice-title" className="font-display text-lg font-bold text-carbon-900">{t('integrations.metaNotice.title')}</h2>
                <p dir="auto" className="text-[13px] leading-[1.6] text-carbon-700">{t('integrations.metaNotice.body')}</p>
                <p dir="auto" className="text-[13px] leading-[1.6] rounded-xl border border-carbon-200 bg-carbon-50 px-3 py-2.5 text-carbon-800">{t('integrations.metaNotice.doThis')}</p>
                <p dir="auto" className="text-[12px] leading-[1.6] text-warning">{t('integrations.metaNotice.warning')}</p>
                <label className="flex items-center gap-[8px] text-[12px] text-carbon-500 cursor-pointer select-none">
                    <Check type="checkbox" checked={dontShow} onChange={e => setDontShow(e.target.checked)} />
                    {t('integrations.metaNotice.dontShow')}
                </label>
                <div className="flex justify-end gap-[8px] pt-[4px]">
                    <button onClick={onCancel} className="h-9 px-4 rounded-lg border border-carbon-200 text-[13px] font-medium text-carbon-700 hover:bg-carbon-50">
                        {t('integrations.metaNotice.cancel')}
                    </button>
                    <button onClick={() => onContinue(dontShow)} autoFocus className="h-9 px-4 rounded-lg text-[13px] font-semibold bg-carbon-900 text-carbon-0 hover:bg-carbon-800">
                        {t('integrations.metaNotice.continue')}
                    </button>
                </div>
        </Window>
    );
}

interface WhatsAppTemplate {
    id: string | null;
    name: string;
    status: string;
    category: string;
    language: string;
    body: string;
}

/**
 * WhatsApp message templates for the connected number. Templates are the only
 * way to message a customer once the 24-hour service window has closed.
 */
function WhatsAppTemplatesModal({ onClose }: { onClose: () => void }) {
    const { t } = useTranslation();
    const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
    const [account, setAccount]     = useState<{ name: string; number: string } | null>(null);
    const [loading, setLoading]     = useState(true);
    const [error, setError]         = useState<string | null>(null);
    const [creating, setCreating]   = useState(false);
    const [showForm, setShowForm]   = useState(false);

    const [name, setName]         = useState('');
    const [category, setCategory] = useState('UTILITY');
    const [language, setLanguage] = useState('en_US');
    const [body, setBody]         = useState('');

    const load = () => {
        setLoading(true);
        axios.get('/api/inbox/whatsapp/templates')
            .then(r => { setTemplates(r.data.templates ?? []); setAccount(r.data.account ?? null); setError(null); })
            .catch(e => setError(axios.isAxiosError<{ message?: string }>(e)
                ? e.response?.data?.message ?? t('integrations.whatsapp.templatesFailed')
                : t('integrations.whatsapp.templatesFailed')))
            .finally(() => setLoading(false));
    };

    useEffect(load, []);

    const create = async () => {
        setCreating(true);
        setError(null);
        try {
            const res = await axios.post('/api/inbox/whatsapp/templates', {
                name: name.trim(), category, language, body: body.trim(),
            });
            setTemplates(prev => [res.data, ...prev]);
            setName(''); setBody(''); setShowForm(false);
        } catch (e: unknown) {
            setError(axios.isAxiosError<{ message?: string }>(e)
                ? e.response?.data?.message ?? t('integrations.whatsapp.templateFailed')
                : t('integrations.whatsapp.templateFailed'));
        } finally {
            setCreating(false);
        }
    };

    const statusColor = (s: string) =>
        s === 'APPROVED' ? 'text-success border-success-border bg-success-bg'
            : s === 'REJECTED' ? 'text-error border-error-border bg-error-bg'
            : 'text-warning border-warning-border bg-warning-bg';

    const ready = /^[a-z0-9_]+$/.test(name.trim()) && body.trim().length > 0;

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-carbon-950/50 backdrop-blur-sm p-4"
            onClick={e => { if (e.target === e.currentTarget) onClose(); }}
        >
            <div className="w-full max-w-[620px] max-h-[90vh] flex flex-col rounded-2xl border border-carbon-200 bg-card shadow-modal overflow-hidden">
                <div className="flex items-center justify-between px-6 py-4 border-b border-carbon-100">
                    <div>
                        <h2 className="font-display text-lg font-bold text-carbon-900">{t('integrations.whatsapp.templates')}</h2>
                        {account && (
                            <p className="text-[11px] text-carbon-500 mt-[2px]"><bdi>{account.name}</bdi> · <bdi dir="ltr">{account.number}</bdi></p>
                        )}
                    </div>
                    <button onClick={onClose} aria-label={t('common.close')} className="grid size-8 place-items-center rounded-lg text-carbon-500 hover:bg-carbon-100 hover:text-carbon-900">
                        <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeWidth={2} d="M6 18 18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <div className="px-6 py-5 overflow-y-auto scrollbar-custom flex flex-col gap-3">
                    <p className="text-[12px] text-carbon-500 leading-[1.6]">
                        {t('integrations.whatsapp.templatesHelp')}
                    </p>

                    {error && (
                        <div dir="auto" className="rounded-xl border border-error-border bg-error-bg px-3 py-2 text-[12px] text-error break-words [overflow-wrap:anywhere]">
                            {error}
                        </div>
                    )}

                    {!showForm && (
                        <button
                            onClick={() => setShowForm(true)}
                            className="self-start inline-flex items-center gap-1.5 h-9 px-4 rounded-lg text-[13px] font-semibold bg-carbon-900 text-carbon-0 hover:bg-carbon-800"
                        >
                            {t('integrations.whatsapp.newTemplate')}
                        </button>
                    )}

                    {showForm && (
                        <div className="rounded-xl border border-carbon-200 bg-carbon-50 p-4 flex flex-col gap-2.5">
                            <label className="flex flex-col gap-[5px]">
                                <span className="text-[12px] text-carbon-500">{t('integrations.whatsapp.templateName')}</span>
                                <input
                                    value={name}
                                    onChange={e => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))}
                                    placeholder="order_confirmation"
                                    className="h-[36px] rounded-lg bg-card border border-carbon-200 px-[12px] text-[13px] outline-none focus:border-carbon-400"
                                />
                            </label>

                            <div className="flex gap-[10px]">
                                <label className="flex flex-col gap-[5px] flex-1">
                                    <span className="text-[12px] text-carbon-500">{t('integrations.whatsapp.templateCategory')}</span>
                                    <Select
                                        value={category}
                                        onChange={e => setCategory(e.target.value)}
                                        className="h-[36px] rounded-lg bg-card border border-carbon-200 px-[10px] text-[13px] outline-none focus:border-carbon-400"
                                    >
                                        <option value="UTILITY">Utility</option>
                                        <option value="MARKETING">Marketing</option>
                                        <option value="AUTHENTICATION">Authentication</option>
                                    </Select>
                                </label>
                                <label className="flex flex-col gap-[5px] flex-1">
                                    <span className="text-[12px] text-carbon-500">{t('integrations.whatsapp.templateLanguage')}</span>
                                    <Select
                                        value={language}
                                        onChange={e => setLanguage(e.target.value)}
                                        className="h-[36px] rounded-lg bg-card border border-carbon-200 px-[10px] text-[13px] outline-none focus:border-carbon-400"
                                    >
                                        <option value="en_US">English (US)</option>
                                        <option value="en">English</option>
                                        <option value="ar">العربية</option>
                                    </Select>
                                </label>
                            </div>

                            <label className="flex flex-col gap-[5px]">
                                <span className="text-[12px] text-carbon-500">{t('integrations.whatsapp.templateBody')}</span>
                                <TextArea
                                    dir="auto"
                                    rows={3}
                                    value={body}
                                    onChange={e => setBody(e.target.value)}
                                    placeholder="Hello {{1}}, your order is on its way!"
                                    className="resize-none rounded-lg bg-card border border-carbon-200 px-[12px] py-[9px] text-[13px] outline-none focus:border-carbon-400"
                                />
                                <span className="text-[10px] text-carbon-500">{t('integrations.whatsapp.templateVars')}</span>
                            </label>

                            <div className="flex justify-end gap-[8px]">
                                <button onClick={() => setShowForm(false)} className="h-9 px-3.5 rounded-lg text-[13px] font-medium border border-carbon-200 bg-card text-carbon-700 hover:text-carbon-900">
                                    {t('common.cancel')}
                                </button>
                                <button
                                    onClick={create}
                                    disabled={!ready || creating}
                                    className="h-9 px-4 rounded-lg text-[13px] font-semibold disabled:opacity-40 bg-carbon-900 text-carbon-0 hover:bg-carbon-800"
                                >
                                    {creating ? '…' : t('integrations.whatsapp.createTemplate')}
                                </button>
                            </div>
                        </div>
                    )}

                    <div className="flex flex-col gap-[8px]">
                        {loading ? (
                            <div className="h-20 animate-pulse rounded-xl bg-carbon-100" />
                        ) : templates.length === 0 ? (
                            <p className="text-[13px] text-carbon-500">{t('integrations.whatsapp.noTemplates')}</p>
                        ) : templates.map((tpl, i) => (
                            <div key={tpl.id ?? i} className="rounded-xl border border-carbon-200 p-3">
                                <div className="flex items-center gap-[8px] mb-[6px]">
                                    <span className="font-mono text-[12.5px] font-medium text-carbon-900 truncate flex-1">{tpl.name}</span>
                                    <span className={`shrink-0 text-[10px] px-[8px] py-[2px] rounded-full border ${statusColor(tpl.status)}`}>
                                        {tpl.status}
                                    </span>
                                </div>
                                <p dir="auto" className="text-[12px] text-carbon-500 break-words">{tpl.body}</p>
                                <p className="text-[10px] text-carbon-500 mt-[6px]">{tpl.category} · {tpl.language}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
}

