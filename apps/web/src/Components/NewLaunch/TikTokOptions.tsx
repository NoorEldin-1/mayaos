import { Select } from '@components/Controls';
import { useEffect, useState } from 'react';
import axios from 'axios';
import clsx from 'clsx';

/**
 * TikTok Content Posting API options panel.
 *
 * TikTok's Direct Post audit requires that the creator — not the app — chooses
 * the audience and the interaction settings, that the options offered come from
 * TikTok's own `creator_info` response, and that commercial content is declared
 * before posting. This panel implements those rules; `onReadyChange` gates the
 * composer's publish button until the selection is complete and valid.
 */

export interface TikTokSettings {
    privacy_level:        string;
    disable_comment:      boolean;
    disable_duet:         boolean;
    disable_stitch:       boolean;
    brand_organic_toggle: boolean;
    brand_content_toggle: boolean;
}

interface CreatorInfo {
    creator_nickname:      string;
    creator_username:      string;
    creator_avatar_url:    string | null;
    privacy_level_options: string[];
    comment_disabled:      boolean;
    duet_disabled:         boolean;
    stitch_disabled:       boolean;
    max_video_post_duration_sec: number | null;
}

interface Props {
    integrationId: string;
    value:         TikTokSettings;
    onChange:      (next: TikTokSettings) => void;
    onReadyChange: (ready: boolean) => void;
    /** Duet and stitch apply to video posts only. */
    hasVideo:      boolean;
    /** URLs of the attached videos, checked against the account's max duration. */
    videoUrls?:    string[];
}

export const emptyTikTokSettings: TikTokSettings = {
    privacy_level:        '',
    // TikTok requires Comment/Duet/Stitch to start switched off — the creator
    // turns on the ones they want.
    disable_comment:      true,
    disable_duet:         true,
    disable_stitch:       true,
    brand_organic_toggle: false,
    brand_content_toggle: false,
};

const PRIVACY_LABELS: Record<string, string> = {
    PUBLIC_TO_EVERYONE:    'Everyone',
    MUTUAL_FOLLOW_FRIENDS: 'Friends',
    FOLLOWER_OF_CREATOR:   'Followers',
    SELF_ONLY:             'Only me',
};

function Switch({
    checked,
    onChange,
    disabled,
    label,
    hint,
}: {
    checked:  boolean;
    onChange: (v: boolean) => void;
    disabled?: boolean;
    label:    string;
    hint?:    string;
}) {
    return (
        <label
            className={clsx(
                'flex items-start gap-3',
                disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
            )}
        >
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-label={label}
                disabled={disabled}
                onClick={() => !disabled && onChange(!checked)}
                className={clsx(
                    'w-9 h-5 rounded-full transition-colors relative shrink-0 mt-0.5',
                    checked ? 'bg-pulse-500' : 'bg-carbon-300',
                    disabled && 'cursor-not-allowed',
                )}
            >
                <span
                    className={clsx(
                        'absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-[inset-inline-start]',
                        checked ? 'start-[18px]' : 'start-0.5',
                    )}
                />
            </button>
            <span className="min-w-0">
                <span className="block text-sm font-medium text-carbon-900">{label}</span>
                {hint && <span className="block text-[11px] text-carbon-400">{hint}</span>}
            </span>
        </label>
    );
}

/** Reads a video's duration (seconds) from its metadata; null if unreadable. */
function videoDuration(url: string): Promise<number | null> {
    return new Promise((resolve) => {
        const v = document.createElement('video');
        v.preload = 'metadata';
        v.onloadedmetadata = () => resolve(Number.isFinite(v.duration) ? v.duration : null);
        v.onerror = () => resolve(null);
        v.src = url;
    });
}

export default function TikTokOptions({ integrationId, value, onChange, onReadyChange, hasVideo, videoUrls = [] }: Props) {
    const [info, setInfo]       = useState<CreatorInfo | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError]     = useState<string | null>(null);
    // Master switch for the commercial-content disclosure section.
    const [commercial, setCommercial] = useState(false);
    // Longest attached video, in seconds (null until measured / no video).
    const [longestVideo, setLongestVideo] = useState<number | null>(null);
    const videoKey = videoUrls.join('|');

    useEffect(() => {
        let cancelled = false;
        if (videoUrls.length === 0) {
            setLongestVideo(null);
            return;
        }
        Promise.all(videoUrls.map(videoDuration)).then((d) => {
            if (cancelled) return;
            const known = d.filter((x): x is number => x !== null);
            setLongestVideo(known.length ? Math.max(...known) : null);
        });
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [videoKey]);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError(null);
        setInfo(null);

        axios
            .get(`/api/integrations/${integrationId}/tiktok/creator-info`)
            .then((res) => {
                if (cancelled) return;
                const data = res.data as CreatorInfo;
                setInfo(data);
                // Reset the selection for the newly-selected account: its
                // permitted options and account settings may differ.
                // No default audience and every interaction off: TikTok requires
                // the creator to choose each of these themselves.
                onChange({ ...emptyTikTokSettings });
                setCommercial(false);
            })
            .catch((e) => {
                if (cancelled) return;
                setError(
                    axios.isAxiosError(e)
                        ? e.response?.data?.message ?? 'Could not load TikTok account settings.'
                        : 'Could not load TikTok account settings.',
                );
            })
            .finally(() => !cancelled && setLoading(false));

        return () => {
            cancelled = true;
        };
        // onChange is recreated each render by the parent; depending on it here
        // would refetch in a loop.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [integrationId]);

    const brandedContent = value.brand_content_toggle;
    // TikTok forbids branded content on private posts, so that option must
    // disappear from the picker while the disclosure is on.
    const privacyOptions = info?.privacy_level_options ?? [];

    const maxDuration  = info?.max_video_post_duration_sec ?? null;
    const tooLong      = !!maxDuration && longestVideo !== null && longestVideo > maxDuration;

    const commercialIncomplete = commercial && !value.brand_organic_toggle && !brandedContent;
    const ready =
        !!info &&
        !error &&
        !tooLong &&
        !!value.privacy_level &&
        !commercialIncomplete &&
        !(brandedContent && value.privacy_level === 'SELF_ONLY');

    useEffect(() => {
        onReadyChange(ready);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ready]);

    // Clear a now-invalid private selection when branded content is switched on.
    useEffect(() => {
        if (brandedContent && value.privacy_level === 'SELF_ONLY') {
            onChange({ ...value, privacy_level: '' });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [brandedContent]);

    const set = <K extends keyof TikTokSettings>(key: K, v: TikTokSettings[K]) =>
        onChange({ ...value, [key]: v });

    if (loading) {
        return (
            <div className="rounded-xl border border-carbon-200 bg-carbon-50 p-4 text-xs text-carbon-500">
                Loading TikTok account settings…
            </div>
        );
    }

    if (error) {
        return (
            <div className="rounded-xl border border-error-border bg-error-bg p-4 space-y-1">
                <p className="text-xs text-error break-words [overflow-wrap:anywhere]">{error}</p>
                <p className="text-[11px] text-carbon-400">
                    Reconnect the TikTok account from Integrations if this persists.
                </p>
            </div>
        );
    }

    if (!info) return null;

    return (
        <div className="rounded-xl border border-carbon-200 bg-card p-4 space-y-4">
            {/* Creator identity — TikTok requires the target account to be shown. */}
            <div className="flex items-center gap-2.5 border-b border-carbon-100 pb-3">
                {info.creator_avatar_url && (
                    <img src={info.creator_avatar_url} alt="" className="size-8 rounded-full object-cover" />
                )}
                <span className="text-sm font-semibold text-carbon-900">{info.creator_nickname}</span>
                {info.creator_username && (
                    <span className="text-xs text-carbon-400">@{info.creator_username}</span>
                )}
            </div>

            {/* Audience — options come from TikTok, never hardcoded. */}
            <div className="space-y-1">
                <label className="block text-caption font-semibold text-carbon-600">
                    Who can view this post <span className="text-error">*</span>
                </label>
                <Select
                    value={value.privacy_level}
                    onChange={(e) => set('privacy_level', e.target.value)}
                    className="h-10 w-full px-3 rounded-lg border border-carbon-200 bg-card text-carbon-900 text-sm outline-none focus:border-carbon-300 focus:ring-2 focus:ring-pulse-500/15"
                >
                    <option value="">Select an audience…</option>
                    {privacyOptions.map((o) => {
                        const blocked = brandedContent && o === 'SELF_ONLY';
                        return (
                            <option key={o} value={o} disabled={blocked}>
                                {PRIVACY_LABELS[o] ?? o}
                                {blocked ? ' — Branded content visibility cannot be set to private.' : ''}
                            </option>
                        );
                    })}
                </Select>
                {tooLong && (
                    <p className="text-[11px] text-error">
                        This video is {Math.ceil(longestVideo!)} seconds long. This TikTok account can post
                        videos up to {maxDuration} seconds. Choose a shorter video.
                    </p>
                )}
                {!value.privacy_level && (
                    <p className="text-[11px] text-warning">
                        Choose who can view this post before publishing.
                    </p>
                )}
            </div>

            {/* Interaction settings — a switch the creator's account disables
                stays off and cannot be turned on here. */}
            <div className="space-y-2">
                <span className="block text-caption font-semibold text-carbon-600">Allow users to</span>
                <div className="grid sm:grid-cols-3 gap-2">
                    <Switch
                        label="Comment"
                        checked={!value.disable_comment}
                        disabled={info.comment_disabled}
                        hint={info.comment_disabled ? 'Turned off for this account' : undefined}
                        onChange={(v) => set('disable_comment', !v)}
                    />
                    {hasVideo && (
                        <>
                            <Switch
                                label="Duet"
                                checked={!value.disable_duet}
                                disabled={info.duet_disabled}
                                hint={info.duet_disabled ? 'Turned off for this account' : undefined}
                                onChange={(v) => set('disable_duet', !v)}
                            />
                            <Switch
                                label="Stitch"
                                checked={!value.disable_stitch}
                                disabled={info.stitch_disabled}
                                hint={info.stitch_disabled ? 'Turned off for this account' : undefined}
                                onChange={(v) => set('disable_stitch', !v)}
                            />
                        </>
                    )}
                </div>
            </div>

            {/* Commercial content disclosure. */}
            <div className="space-y-2 pt-1 border-t border-carbon-100">
                <div className="pt-2">
                    <Switch
                        label="Disclose post content"
                        hint="Turn on to declare that this post promotes a brand, product or service."
                        checked={commercial}
                        onChange={(v) => {
                            setCommercial(v);
                            if (!v) {
                                onChange({ ...value, brand_organic_toggle: false, brand_content_toggle: false });
                            }
                        }}
                    />
                </div>

                {commercial && (
                    <div className="ps-12 space-y-2">
                        <Switch
                            label="Your brand"
                            hint="You are promoting yourself or your own business. Your photo/video will be labeled as “Promotional content”."
                            checked={value.brand_organic_toggle}
                            onChange={(v) => set('brand_organic_toggle', v)}
                        />
                        <Switch
                            label="Branded content"
                            hint="You are promoting another brand or a third party. Your photo/video will be labeled as “Paid partnership”."
                            checked={value.brand_content_toggle}
                            onChange={(v) => set('brand_content_toggle', v)}
                        />
                        {commercialIncomplete && (
                            <p className="text-[11px] text-warning">
                                You need to indicate if your content promotes yourself, a third party, or both.
                            </p>
                        )}
                        {brandedContent && (
                            <p className="text-[11px] text-carbon-400">
                                Branded content can’t be posted with “Only me” visibility.
                            </p>
                        )}
                    </div>
                )}
            </div>

            {/* TikTok requires telling the creator that processing takes time. */}
            <p className="text-[11px] text-carbon-400 leading-relaxed">
                After you post, it may take a few minutes for the content to process and appear on
                your TikTok profile.
            </p>

            {/* Required compliance declaration. */}
            <p className="text-[11px] text-carbon-400 leading-relaxed">
                By posting, you agree to TikTok’s{' '}
                {brandedContent && (
                    <>
                        <a
                            href="https://www.tiktok.com/legal/page/global/bc-policy/en"
                            target="_blank"
                            rel="noreferrer noopener"
                            className="text-brand underline"
                        >
                            Branded Content Policy
                        </a>{' '}
                        and{' '}
                    </>
                )}
                <a
                    href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-brand underline"
                >
                    Music Usage Confirmation
                </a>
                .
            </p>
        </div>
    );
}
