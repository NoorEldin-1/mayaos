/**
 * Public-site navigation: one list shared by the top nav and the footer.
 * Labels are translation keys. Every target is a real route of this app.
 */

export interface SiteLink {
    labelKey: string;
    href:     string;
}

export interface SiteGroup {
    labelKey: string;
    items:    SiteLink[];
}

export const NAV_LINKS: SiteLink[] = [
    { labelKey: 'site.nav.home',    href: '/' },
    { labelKey: 'kha.nav.features', href: '/features' },
    { labelKey: 'nav.pricing',      href: '/pricing' },
];

export const NAV_GROUPS: SiteGroup[] = [
    {
        labelKey: 'kha.footer.company',
        items: [
            { labelKey: 'site.nav.about',        href: '/about' },
            { labelKey: 'site.nav.customers',    href: '/customers' },
            { labelKey: 'site.nav.careers',      href: '/hiring' },
            { labelKey: 'enterprise.head.title', href: '/enterprise' },
            { labelKey: 'kha.footer.contact',    href: '/contact' },
        ],
    },
    {
        labelKey: 'footer.resources',
        items: [
            { labelKey: 'site.nav.docs',      href: '/docs' },
            { labelKey: 'nav.agent',          href: '/agent' },
            { labelKey: 'site.nav.tools',     href: '/tools' },
            { labelKey: 'site.nav.evaluate',  href: '/evaluate' },
            { labelKey: 'site.nav.compare',   href: '/compare' },
            { labelKey: 'nav.blog',           href: '/blog' },
            { labelKey: 'nav.news',           href: '/news' },
            { labelKey: 'site.nav.status',    href: '/status' },
        ],
    },
    {
        labelKey: 'kha.footer.legal',
        items: [
            { labelKey: 'site.nav.terms',          href: '/terms-of-service' },
            { labelKey: 'site.nav.privacy',        href: '/privacy-policy' },
            { labelKey: 'kha.footer.dataDeletion', href: '/data-deletion-instructions' },
            { labelKey: 'site.nav.dpa',            href: '/dpa' },
            { labelKey: 'site.nav.security',       href: '/security' },
        ],
    },
];

export const FOOTER_COLUMNS: SiteGroup[] = [
    {
        labelKey: 'kha.footer.product',
        items: [
            { labelKey: 'kha.nav.features',      href: '/features' },
            { labelKey: 'nav.pricing',           href: '/pricing' },
            { labelKey: 'nav.agent',             href: '/agent' },
            { labelKey: 'site.nav.tools',        href: '/tools' },
            { labelKey: 'site.nav.evaluate',     href: '/evaluate' },
            { labelKey: 'site.nav.compare',      href: '/compare' },
            { labelKey: 'enterprise.head.title', href: '/enterprise' },
        ],
    },
    {
        labelKey: 'kha.footer.company',
        items: [
            { labelKey: 'site.nav.about',     href: '/about' },
            { labelKey: 'site.nav.customers', href: '/customers' },
            { labelKey: 'site.nav.careers',   href: '/hiring' },
            { labelKey: 'kha.footer.contact', href: '/contact' },
        ],
    },
    {
        labelKey: 'footer.resources',
        items: [
            { labelKey: 'site.nav.docs',      href: '/docs' },
            { labelKey: 'nav.blog',           href: '/blog' },
            { labelKey: 'nav.news',           href: '/news' },
            { labelKey: 'site.nav.status',    href: '/status' },
        ],
    },
    {
        labelKey: 'kha.footer.legal',
        items: [
            { labelKey: 'site.nav.terms',          href: '/terms-of-service' },
            { labelKey: 'site.nav.privacy',        href: '/privacy-policy' },
            { labelKey: 'kha.footer.dataDeletion', href: '/data-deletion-instructions' },
            { labelKey: 'site.nav.dpa',            href: '/dpa' },
            { labelKey: 'site.nav.security',       href: '/security' },
        ],
    },
];
