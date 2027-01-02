'use client';

import { BookOpen, Bot, Building2, ChevronRight, ClipboardList, KeyRound, Mail, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { Badge, Loading, type Row, type Tone, useApi, useIsAdmin, useWords, type Words } from '../kit';

const PLACES: [href: string, icon: ReactNode, name: Words, about: Words, admin?: boolean][] = [
    ['/settings', <Building2 key="w" size={17} />, ['Workspace', 'مساحة العمل'], ['Its name and how links are shortened.', 'اسمها وطريقة اختصار الروابط.']],
    ['/operations-hub#settings', <ClipboardList key="d" size={17} />, ['Business details', 'بيانات النشاط'], ['Language, time zone, currency and tax.', 'اللغة والمنطقة الزمنية والعملة والضريبة.'], true],
    ['/brand-voice#profile', <ClipboardList key="b" size={17} />, ['Business profile', 'ملف النشاط'], ['The answers the AI knows your business from.', 'الإجابات التي يعرف منها الذكاء الاصطناعي نشاطك.']],
    ['/brand-voice', <Bot key="v" size={17} />, ['AI voice', 'شخصية الذكاء الاصطناعي'], ['How it speaks and what it is told in each section.', 'كيف يتحدث وما تعليماته في كل قسم.']],
    ['/knowledge-base', <BookOpen key="k" size={17} />, ['Knowledge base', 'قاعدة المعرفة'], ['Files and notes it answers from.', 'الملفات والملاحظات التي يجيب منها.']],
    ['/settings#email', <Mail key="m" size={17} />, ['Mail server', 'خادم البريد'], ['Where emails to your customers leave from.', 'الخادم الذي تخرج منه رسائل عملائك.'], true],
    ['/settings#team', <Users key="t" size={17} />, ['Team', 'الفريق'], ['Members, roles and seats.', 'الأعضاء والأدوار والمقاعد.']],
    ['/settings#tokens', <KeyRound key="a" size={17} />, ['Access keys', 'مفاتيح الوصول'], ['For your own programs.', 'لبرامجك الخاصة.']],
];

/** Everything that belongs to the workspace and not to the person has its own page; this is the way there. */
export function Workspace() {
    const { say } = useWords();
    const admin = useIsAdmin();
    return (
        <Panel bodyClassName="p-2">
            <ul className="grid gap-1 [grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
                {PLACES.filter(([, , , , only]) => admin || !only).map(([href, icon, name, about]) => (
                    <li key={href}>
                        <Link href={href} className="flex items-center gap-3 rounded-lg px-3 py-3 transition-colors hover:bg-carbon-50">
                            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-carbon-100 text-carbon-600">{icon}</span>
                            <span className="min-w-0 flex-1">
                                <span className="block text-body-sm font-medium text-carbon-900">{say(name)}</span>
                                <span className="block text-pretty text-xs text-carbon-500">{say(about)}</span>
                            </span>
                            <ChevronRight size={16} className="shrink-0 text-carbon-400 rtl:-scale-x-100" aria-hidden />
                        </Link>
                    </li>
                ))}
            </ul>
        </Panel>
    );
}

const STATUS: Record<string, [Tone, Words]> = { active: ['good', ['Active', 'نشطة']], trial: ['info', ['Trial', 'فترة تجربة']], free: ['neutral', ['Free', 'مجانية']], expired: ['warn', ['Ended', 'منتهية']], suspended: ['bad', ['Suspended', 'موقوفة']] };

export function Subscription() {
    const { tr, say, day } = useWords();
    const { data, error, reload } = useApi<Row>('/api/profile/subscription');
    if (!data) return <Loading error={error} reload={reload} />;
    const [tone, status] = STATUS[data.status];
    const many = (n: number | null) => (n === null ? '—' : n < 0 ? tr('No limit', 'بلا حد') : new Intl.NumberFormat('en').format(n));
    const facts: [string, string][] = [
        [tr('Conversations this month', 'محادثات هذا الشهر'), many(data.conversations_used)],
        [tr('Channels', 'القنوات'), many(data.channels)],
        [tr('Posts a month', 'المنشورات شهريًا'), many(data.posts_per_month)],
        [tr('Team members', 'أعضاء الفريق'), many(data.team_members)],
    ];
    return (
        <Panel
            split title={tr('Subscription', 'الاشتراك')} sub={<bdi>{data.workspace}</bdi>}
            action={<Link href="/billing" className="inline-flex h-8 shrink-0 items-center rounded-lg bg-carbon-900 px-3 text-xs font-semibold text-carbon-0">{tr('Manage billing', 'إدارة الاشتراك')}</Link>}
        >
            <p className="flex flex-wrap items-baseline gap-2.5">
                <span className="font-display text-2xl font-bold text-carbon-900">{data.plan}</span>
                <Badge tone={tone}>{say(status)}</Badge>
                {data.price_monthly !== null && <span className="text-body-sm text-carbon-500">{tr(`$${data.price_monthly} a month`, `${data.price_monthly}$ شهريًا`)}</span>}
            </p>
            {data.expires_at && <p className="mt-1 text-xs text-carbon-500">{tr('Paid until', 'مدفوع حتى')} {day(data.expires_at)}</p>}
            <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
                {facts.map(([name, value]) => <div key={name}><dt className="text-xs text-carbon-500">{name}</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-carbon-900">{value}</dd></div>)}
            </dl>
        </Panel>
    );
}
