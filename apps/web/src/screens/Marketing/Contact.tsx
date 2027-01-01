'use client';

import { Link } from '@/lib/inertia';
import { ArrowRight, Briefcase, Building2, LifeBuoy, ShieldCheck, type LucideIcon } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container } from '@components/Landing/ui';
import { IconTile, type TileAccent } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';
import { SUPPORT_EMAIL } from '@/lib/brand';

const CAREERS_EMAIL = 'careers@kha-marketing.maya-os.com'; // brand-ok: the address in use

interface Channel {
    icon:    LucideIcon;
    accent:  TileAccent;
    title:   string;
    body:    string;
    action:  string;
    href:    string;
    mail?:   boolean;
}

export default function Contact() {
    const { t } = useTranslation();

    const channels: Channel[] = [
        { icon: LifeBuoy,    accent: 'pulse',  title: t('site.contact.support.h'), body: t('site.contact.support.b'), action: SUPPORT_EMAIL,               href: `mailto:${SUPPORT_EMAIL}`, mail: true },
        { icon: Building2,   accent: 'mixed',  title: t('site.contact.sales.h'),   body: t('enterprise.hero.subtitle'), action: t('enterprise.form.cta'), href: '/enterprise' },
        { icon: Briefcase,   accent: 'blaze',  title: t('site.nav.careers'),       body: t('site.contact.careers.b'), action: CAREERS_EMAIL,               href: `mailto:${CAREERS_EMAIL}`, mail: true },
        { icon: ShieldCheck, accent: 'info',   title: t('site.contact.privacy.h'), body: t('site.contact.privacy.b'), action: t('kha.footer.dataDeletion'), href: '/data-deletion-instructions' },
    ];

    return (
        <MarketingLayout title={t('kha.footer.contact')} description={t('site.contact.sub')}>
            <MarketingHero
                eyebrow={t('kha.footer.contact')}
                title={t('site.contact.title')}
                accent={t('site.contact.accent')}
                subtitle={t('site.contact.sub')}
            />

            <Container className="max-w-5xl pb-16 pt-6">
                <div className="grid gap-5 sm:grid-cols-2">
                    {channels.map(c => {
                        const cls = 'group flex h-full flex-col rounded-2xl border border-carbon-200 bg-card p-6 text-start shadow-card transition-all hover:-translate-y-0.5 hover:border-carbon-300 hover:shadow-card-hover';
                        const inner = (
                            <>
                                <IconTile icon={c.icon} accent={c.accent} />
                                <h2 className="mt-5 font-display text-h4 text-carbon-900">{c.title}</h2>
                                <p className="mt-2 flex-1 text-body-sm leading-relaxed text-carbon-500">{c.body}</p>
                                <span className="mt-5 inline-flex items-center gap-1.5 text-body-sm font-semibold text-carbon-900 transition-colors group-hover:text-brand">
                                    {c.mail ? <bdi dir="ltr" className="break-all">{c.action}</bdi> : c.action}
                                    <ArrowRight size={15} className="shrink-0 rtl:-scale-x-100" />
                                </span>
                            </>
                        );
                        return c.mail
                            ? <a key={c.title} href={c.href} className={cls}>{inner}</a>
                            : <Link key={c.title} href={c.href} className={cls}>{inner}</Link>;
                    })}
                </div>

                <p className="mt-10 text-center text-body-sm text-carbon-500">
                    {t('site.contact.faq')}{' '}
                    <a href="/#faq" className="font-semibold text-carbon-900 underline underline-offset-4 hover:text-brand">
                        {t('site.contact.faqLink')}
                    </a>
                </p>
            </Container>
        </MarketingLayout>
    );
}
