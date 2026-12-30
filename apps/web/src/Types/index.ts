export interface User {
    id: string;
    name: string;
    email: string;
    isSuperAdmin: boolean;
    timezone: string | null;
    show_welcome_screen: boolean;
    weekly_digest: boolean;
    picture_id: string | null;
}

export interface Organization {
    id: string;
    name: string;
    subscription_tier: 'FREE' | 'STANDARD' | 'PRO' | 'TEAM' | 'ULTIMATE';
    subscription_expires_at: string | null;
    shortlink: 'NO' | 'ALL' | 'MIXED';
}

export interface Integration {
    id: string;
    name: string;
    identifier: string;
    provider_identifier: string;
    username: string;
    profile_picture: string | null;
    disabled: boolean;
    posting_times: PostingTime[];
    organization_id: string;
    customer_id: string | null;
}

export interface PostingTime {
    time: string;
    timezone?: string;
}

export interface Post {
    id: string;
    content: string | null;
    state: 'QUEUE' | 'PUBLISHED' | 'ERROR' | 'DRAFT';
    published_at: string | null;
    organization_id: string;
    integration_id: string | null;
    parent_post_id: string | null;
    image?: { id: string; url: string }[] | null;
    error?: string | null;
    release_id?: string | null;   // the platform's id for the published post
    release_url?: string | null;  // link to the live post on the platform
    integration?: Integration | null;
    tags?: Tag[];
}

export interface AdAccount {
    id: string;          // Meta: act_<id> · TikTok: the bare advertiser_id
    account_id: string;
    name: string;
    currency: string | null;
    account_status: number | null;  // 1 = usable (TikTok's string status is mapped onto this)
    integration_id?: string;   // the connection that owns/operates this account
    connection_name?: string;  // that connection's display name
    connection_type?: string;  // e.g. meta_ads, tiktok_ads, facebook, instagram
    disabled?: boolean;        // owning connection is disabled — shown but not usable
    timezone?: string | null;  // TikTok only
    country?: string | null;   // TikTok only
}

/**
 * Connection + ad-account status for a paid-ads provider. Meta and TikTok return
 * the same shape (the TikTok backend deliberately mirrors Meta's), so both pages
 * share this type via the aliases below.
 */
export interface AdsStatus {
    connected: boolean;
    has_ads_connection?: boolean;
    connections?: { id: string; name: string; type: string }[];
    name?: string;
    ad_accounts?: AdAccount[];
    selected_account?: string | null;
}

export type MetaAdsStatus = AdsStatus;
export type TikTokAdsStatus = AdsStatus;
export type LinkedInAdsStatus = AdsStatus;
export type TwitterAdsStatus = AdsStatus;
export type GoogleAdsStatus = AdsStatus;

export interface AdEntity {
    id: string;
    name: string;
    status: string;
    effective_status: string | null;
    remote_id: string | null;
}

export interface AdSetEntity extends AdEntity {
    daily_budget: number | null;
    lifetime_budget: number | null;
    ads?: AdEntity[];
}

export interface AdCampaign {
    id: string;
    name: string;
    objective: string;
    buying_type?: string;
    status: string;
    effective_status: string | null;
    ad_account_id: string;
    remote_id: string | null;
    error: string | null;
    created_at: string;
    ad_sets?: AdSetEntity[];
}

export interface Tag {
    id: string;
    name: string;
    color: string;
    organization_id: string;
}

export interface Customer {
    id: string;
    name: string;
    color: string;
    customer_avatar: string | null;
    organization_id: string;
}

export interface Media {
    id: string;
    path: string;
    name: string;
    ext: string;
    size: number;
}

export interface Flash {
    success?: string;
    error?: string;
    warning?: string;
    /** Starter password, present only on the redirect right after OTP signup. */
    new_account_password?: string;
}

/** Why a section is not fully open to a workspace. */
export type SectionVerdict = 'not_in_plan' | 'overflow_read_only' | 'switched_off';

export type PageProps<T extends Record<string, unknown> = Record<string, unknown>> = T & {
    auth: { user: User | null; picture?: string | null };
    organization: Organization | null;
    /** The person's role in this workspace. */
    role: 'SUPERADMIN' | 'ADMIN' | 'MANAGER' | 'USER' | null;
    /** On the team, but an admin put their seat on hold. */
    seat_paused?: boolean;
    /** They changed their address and have not opened the link we sent to the new one. */
    email_unverified?: boolean;
    /** The subscription ended or was stopped: only billing and the account are open. */
    blocked?: 'subscription_required' | 'license_suspended' | 'license_revoked' | 'license_expired' | null;
    /** The sections that are not fully open. */
    sections?: Record<string, SectionVerdict>;
    /** The agent may be used in this workspace. */
    agent?: boolean;
    /** The password was right and the second step is still to come. */
    two_factor?: boolean;
    /** The other accounts a visitor can sign in with. */
    social_logins?: string[];
    /** Whether this browser measures how fast the pages are, and how many of the page loads do. */
    rum?: { enabled: boolean; sample_rate: number };
    flash: Flash;
    impersonating?: boolean;
};
