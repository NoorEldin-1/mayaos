import { Link } from '@/lib/inertia';
import { Mail } from 'lucide-react';
import Logo from '@components/Brand/Logo';
import Loops from '@components/Brand/Loops';
import ThemeLangSwitcher from '@components/UI/ThemeLangSwitcher';
import { useTranslation } from '@hooks/useTranslation';
import { BRAND, SUPPORT_EMAIL } from '@/lib/brand';
import { FOOTER_COLUMNS } from './siteNav';

/** Public-site footer: brand blurb + support email + link columns + legal bar. */
export default function Footer() {
    const { t } = useTranslation();

    return (
        <footer className="relative overflow-hidden border-t border-carbon-200 bg-carbon-0">
            <span aria-hidden className="pointer-events-none absolute -bottom-40 -start-40 opacity-40 max-md:hidden"><Loops size={420} thin /></span>
            <div className="relative mx-auto w-full max-w-site px-5 py-14 lg:px-8">
                <div className="grid grid-cols-2 gap-8 md:grid-cols-6">
                    <div className="col-span-2">
                        <Logo size="md" href="/" />
                        <p className="mt-4 max-w-xs text-body-sm leading-relaxed text-carbon-500">
                            {t('kha.footer.tagline')}
                        </p>
                        <a
                            href={`mailto:${SUPPORT_EMAIL}`}
                            className="mt-5 inline-flex items-center gap-2 text-body-sm font-medium text-carbon-700 transition-colors hover:text-carbon-900"
                        >
                            <span className="grid size-8 place-items-center rounded-lg border border-carbon-200 bg-carbon-50 text-carbon-500">
                                <Mail size={15} />
                            </span>
                            <bdi dir="ltr" className="break-all">{SUPPORT_EMAIL}</bdi>
                        </a>
                    </div>

                    {FOOTER_COLUMNS.map(col => (
                        <div key={col.labelKey}>
                            <p className="text-caption font-semibold text-carbon-400">
                                {t(col.labelKey)}
                            </p>
                            <ul className="mt-3 space-y-2.5">
                                {col.items.map(it => (
                                    <li key={it.href}>
                                        <Link
                                            href={it.href}
                                            className="text-body-sm text-carbon-500 transition-colors hover:text-carbon-900"
                                        >
                                            {t(it.labelKey)}
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </div>

                <div className="mt-12 flex flex-col gap-3 border-t border-carbon-200 pt-6 text-caption text-carbon-400 md:flex-row md:items-center md:justify-between">
                    <p>© {new Date().getFullYear()} {BRAND}. {t('footer.copyright')}</p>
                    <ThemeLangSwitcher variant="landing" className="-ms-2 md:ms-0 md:-me-2" />
                </div>
            </div>
        </footer>
    );
}
