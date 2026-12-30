import { AlertTriangle, AtSign, Bell, CalendarClock, CheckSquare, CreditCard, Gauge, Heart, Image as ImageIcon, LifeBuoy, Megaphone, MessageCircle, Phone, Send, ShieldCheck, Target, UserPlus, type LucideIcon } from 'lucide-react';

export interface Notif {
    id:         string;
    content:    string;
    type:       string | null;
    url:        string | null;
    data:       Record<string, unknown> | null;
    read_at:    string | null;
    created_at: string;
}

/** Icon + tint per backend notification type (NotificationService callers). */
export function typeMeta(type: string | null): { icon: LucideIcon; chip: string } {
    const tp = type ?? '';
    if (tp.endsWith('_failed') || ['reputation_crisis', 'rim_drift_alert', 'stock_low', 'invoice_overdue', 'promise_broken', 'integration_expired', 'ai_usage_100', 'license_grace', 'ops_unprofitable'].includes(tp)) return { icon: AlertTriangle, chip: 'bg-error-bg text-error' };
    if (tp === 'post_published') return { icon: Send, chip: 'bg-success-bg text-success' };
    if (tp.startsWith('image_') || tp.startsWith('content_')) return { icon: ImageIcon, chip: 'bg-pulse-50 text-pulse-600 dark:bg-pulse-500/15 dark:text-pulse-400' };
    if (tp.startsWith('engagement_')) return { icon: tp === 'engagement_reaction' ? Heart : tp === 'engagement_mention' ? AtSign : MessageCircle, chip: 'bg-carbon-100 text-carbon-700' };
    if (tp.startsWith('strategy_')) return { icon: Target, chip: 'bg-blaze-50 text-blaze-600 dark:bg-blaze-500/15 dark:text-blaze-400' };
    const icon = tp === 'campaign_published' ? Megaphone : tp.startsWith('task_') ? CheckSquare : tp.startsWith('time_') ? CalendarClock : tp.startsWith('ticket_') ? LifeBuoy : tp === 'lead_created' ? UserPlus : ['call_transfer', 'call_unhappy'].includes(tp) ? Phone : ['signin', 'password_changed'].includes(tp) ? ShieldCheck : ['invoice', 'license_renewal'].includes(tp) ? CreditCard : tp.startsWith('ai_usage_') || tp === 'ai_limit' ? Gauge : null;
    if (icon) return { icon, chip: 'bg-carbon-100 text-carbon-700' };
    return { icon: Bell, chip: 'bg-carbon-100 text-carbon-600' };
}

/** "5m ago"-style label in the UI language. */
export function timeAgo(iso: string, t: (key: string) => string): string {
    const diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 60)     return t('notif.justNow');
    if (diff < 3600)   return t('notif.mAgo').replace(':n', String(Math.floor(diff / 60)));
    if (diff < 86400)  return t('notif.hAgo').replace(':n', String(Math.floor(diff / 3600)));
    if (diff < 604800) return t('notif.dAgo').replace(':n', String(Math.floor(diff / 86400)));
    return new Date(iso).toLocaleDateString();
}
