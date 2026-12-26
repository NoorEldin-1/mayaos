interface IconProps {
    className?: string;
}

const base = {
    viewBox:        '0 0 24 24',
    fill:           'none',
    stroke:         'currentColor',
    strokeWidth:    1.8,
    strokeLinecap:  'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden':  true,
};

export const CheckIcon = ({ className = 'w-4 h-4' }: IconProps) => (
    <svg {...base} strokeWidth={2.4} className={className}><path d="M20 6 9 17l-5-5" /></svg>
);

export const ArrowIcon = ({ className = 'w-4 h-4' }: IconProps) => (
    <svg {...base} strokeWidth={2.2} className={`${className} rtl:rotate-180`}><path d="M5 12h14M13 6l6 6-6 6" /></svg>
);

export const PlusIcon = ({ className = 'w-4 h-4' }: IconProps) => (
    <svg {...base} strokeWidth={2.2} className={className}><path d="M12 5v14M5 12h14" /></svg>
);

export const MailIcon = ({ className = 'w-5 h-5' }: IconProps) => (
    <svg {...base} className={className}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>
);

export const SparkIcon = ({ className = 'w-5 h-5' }: IconProps) => (
    <svg {...base} className={className}><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" /></svg>
);

export const CalendarIcon = ({ className = 'w-6 h-6' }: IconProps) => (
    <svg {...base} className={className}><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
);

export const ChartIcon = ({ className = 'w-6 h-6' }: IconProps) => (
    <svg {...base} className={className}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>
);

export const ImageIcon = ({ className = 'w-6 h-6' }: IconProps) => (
    <svg {...base} className={className}><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="9" cy="9" r="2" /><path d="m21 15-5-5L5 21" /></svg>
);

export const TeamIcon = ({ className = 'w-6 h-6' }: IconProps) => (
    <svg {...base} className={className}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" /></svg>
);

export const BoltIcon = ({ className = 'w-6 h-6' }: IconProps) => (
    <svg {...base} className={className}><path d="M13 2 3 14h7l-1 8 10-12h-7l1-8z" /></svg>
);

export const LinkIcon = ({ className = 'w-6 h-6' }: IconProps) => (
    <svg {...base} className={className}><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></svg>
);

export const RobotIcon = ({ className = 'w-6 h-6' }: IconProps) => (
    <svg {...base} className={className}><rect x="4" y="8" width="16" height="12" rx="3" /><path d="M12 4v4M9 14h.01M15 14h.01M2 13v3M22 13v3" /></svg>
);

export const CodeIcon = ({ className = 'w-6 h-6' }: IconProps) => (
    <svg {...base} className={className}><path d="m8 9-4 3 4 3M16 9l4 3-4 3M14 5l-4 14" /></svg>
);

export const FlowIcon = ({ className = 'w-6 h-6' }: IconProps) => (
    <svg {...base} className={className}><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /><path d="M10 6.5h4a3 3 0 0 1 3 3V14" /></svg>
);
