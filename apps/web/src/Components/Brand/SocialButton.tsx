import { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';

type Provider = 'google' | 'facebook' | 'github' | 'farcaster' | 'wallet';

interface SocialButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
    provider: Provider;
    label?:   string;
    size?:    'md' | 'lg';
}

/** Official third-party marks keep their own brand colours by design. */
const ICONS: Record<Provider, { label: string; icon: ReactNode }> = {
    google: {
        label: 'Google',
        icon: (
            <svg viewBox="0 0 24 24" width={16} height={16} aria-hidden>
                <path fill="#4285F4" d="M23.52 12.27c0-.82-.07-1.6-.2-2.36H12v4.47h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.1 3.57-5.18 3.57-8.74Z" />
                <path fill="#34A853" d="M12 24c3.24 0 5.96-1.08 7.95-2.9l-3.88-3c-1.08.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.29v3.1A12 12 0 0 0 12 24Z" />
                <path fill="#FBBC05" d="M5.27 14.29a7.2 7.2 0 0 1 0-4.58v-3.1H1.29a12 12 0 0 0 0 10.78l3.98-3.1Z" />
                <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.44-3.44A11.5 11.5 0 0 0 12 0 12 12 0 0 0 1.29 6.61l3.98 3.1C6.22 6.86 8.87 4.75 12 4.75Z" />
            </svg>
        ),
    },
    facebook: {
        label: 'Facebook',
        icon: (
            <svg viewBox="0 0 24 24" width={16} height={16} aria-hidden>
                <path fill="#1877F2" d="M24 12a12 12 0 1 0-13.88 11.85v-8.38H7.08V12h3.04V9.36c0-3.01 1.8-4.67 4.54-4.67 1.31 0 2.68.23 2.68.23v2.96h-1.51c-1.49 0-1.95.92-1.95 1.87V12h3.32l-.53 3.47h-2.79v8.38A12 12 0 0 0 24 12Z" />
            </svg>
        ),
    },
    github: {
        label: 'GitHub',
        icon: (
            <svg viewBox="0 0 24 24" width={16} height={16} fill="currentColor" aria-hidden>
                <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.55v-2c-3.2.69-3.87-1.36-3.87-1.36-.53-1.35-1.29-1.71-1.29-1.71-1.05-.72.08-.7.08-.7 1.17.08 1.78 1.2 1.78 1.2 1.04 1.78 2.73 1.26 3.4.96.1-.75.41-1.27.74-1.56-2.55-.29-5.23-1.28-5.23-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .98-.31 3.2 1.18a11.1 11.1 0 0 1 5.83 0c2.22-1.5 3.2-1.18 3.2-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.43-2.69 5.4-5.25 5.69.42.36.79 1.07.79 2.16v3.2c0 .31.21.67.8.55C20.21 21.39 23.5 17.08 23.5 12 23.5 5.65 18.35.5 12 .5z" />
            </svg>
        ),
    },
    farcaster: {
        label: 'Farcaster',
        icon: (
            <svg viewBox="0 0 32 32" width={16} height={16} fill="#7C65C1" aria-hidden>
                <path d="M6 3h20v3.5h-2.5v22H26V32H6v-3.5h2.5v-22H6V3zm6 6.5v8.75h2.5V11h3v2c0 .55.45 1 1 1s1-.45 1-1v-2h3v7.25H24V9.5h-12z" />
            </svg>
        ),
    },
    wallet: {
        label: 'Wallet',
        icon: (
            <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden>
                <path d="M20 12V8.5A2.5 2.5 0 0 0 17.5 6H4.5A2.5 2.5 0 0 1 2 3.5M2 3.5v15A2.5 2.5 0 0 0 4.5 21h15a2.5 2.5 0 0 0 2.5-2.5V12" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx="16" cy="14" r="1" fill="currentColor" />
            </svg>
        ),
    },
};

/** Outlined "Continue with …" pill, as in the MayaOS auth design. */
export default function SocialButton({ provider, label, size = 'md', className, ...rest }: SocialButtonProps) {
    const { t } = useTranslation();
    const meta = ICONS[provider];
    return (
        <button
            {...rest}
            type="button"
            className={cn(
                'flex w-full flex-1 items-center justify-center gap-2 rounded-full border border-carbon-200 bg-card font-medium text-carbon-700',
                'transition-colors hover:border-carbon-300 hover:bg-carbon-50 disabled:cursor-not-allowed disabled:opacity-60',
                size === 'lg' ? 'h-12 text-body' : 'h-11 text-body-sm',
                className,
            )}
        >
            {meta.icon}
            <span>{label ?? `${t('auth.continueWith')} ${meta.label}`}</span>
        </button>
    );
}
