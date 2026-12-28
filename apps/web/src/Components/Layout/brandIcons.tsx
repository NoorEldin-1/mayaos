/**
 * Platform marks for the ads-manager nav items, drawn in the same stroke style as
 * the lucide icons (currentColor, 1.6 stroke) so they sit naturally in the sidebar.
 */
interface IconProps { size?: number; className?: string }

const Svg = ({ size = 18, className, children }: IconProps & { children: React.ReactNode }) => (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
        {children}
    </svg>
);

// Meta's infinity mark.
export const MetaIcon = (p: IconProps) => (
    <Svg {...p}>
        <path d="M10 10c1.55-2.3 2.75-3.9 4.45-3.9C16.5 6.1 18 8.05 18 10s-1.5 3.9-3.55 3.9c-1.7 0-2.9-1.6-4.45-3.9Z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M10 10C8.45 7.7 7.25 6.1 5.55 6.1 3.5 6.1 2 8.05 2 10s1.5 3.9 3.55 3.9c1.7 0 2.9-1.6 4.45-3.9Z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
);

export const TikTokIcon = (p: IconProps) => (
    <Svg {...p}>
        <path d="M12.5 2.5v9.75a2.75 2.75 0 1 1-2.75-2.75c.26 0 .51.04.75.11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M12.5 2.5a4 4 0 0 0 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
);

export const LinkedInIcon = (p: IconProps) => (
    <Svg {...p}>
        <rect x="3" y="3" width="14" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
        <path d="M6.6 8.8v4.4M6.6 6.7v.02M9.6 13.2V8.8m0 1.6c0-1 .8-1.6 1.9-1.6s1.9.8 1.9 1.9v2.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
);

// X logo.
export const XIcon = (p: IconProps) => (
    <Svg {...p}>
        <path d="M3.5 3.5h3.6l9.4 13h-3.6l-9.4-13Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M16 3.5l-5.2 5.8M9.2 10.7 4 16.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </Svg>
);

// Google "G" mark (covers every Google Ads campaign type).
export const GoogleIcon = (p: IconProps) => (
    <Svg {...p}>
        <circle cx="10" cy="10" r="7.2" stroke="currentColor" strokeWidth="1.6" />
        <path d="M13.4 10.05c0-.34-.03-.67-.09-.98H10v1.86h1.9a1.63 1.63 0 0 1-.71 1.07v.9h1.15c.67-.62 1.06-1.53 1.06-2.85Z" fill="currentColor" />
        <path d="M10 13.9c.96 0 1.77-.32 2.36-.86l-1.15-.9c-.32.21-.73.34-1.21.34-.93 0-1.72-.63-2-1.47H6.8v.92A3.9 3.9 0 0 0 10 13.9Z" fill="currentColor" />
        <path d="M8 11.01a2.35 2.35 0 0 1 0-1.5v-.92H6.8a3.9 3.9 0 0 0 0 3.34L8 11.01Z" fill="currentColor" />
        <path d="M10 8.06c.52 0 1 .18 1.36.53l1.02-1.02A3.86 3.86 0 0 0 10 6.5a3.9 3.9 0 0 0-3.2 1.67l1.2.92c.28-.84 1.07-1.47 2-1.47Z" fill="currentColor" />
    </Svg>
);
