import { Post } from '@/Types';

/** Badge/chip colors per post state — shared by PostChip, PostDetails and CalendarList. */
export const POST_STATE_COLORS: Record<Post['state'], string> = {
    QUEUE:     'bg-info-bg text-info border-info-border',
    PUBLISHED: 'bg-success-bg text-success border-success-border',
    ERROR:     'bg-error-bg text-error border-error-border',
    DRAFT:     'bg-carbon-100 text-carbon-600 border-carbon-200',
};

/** Solid dot colour per state (chips, legends). */
export const POST_STATE_DOT: Record<Post['state'], string> = {
    QUEUE:     'bg-info',
    PUBLISHED: 'bg-success',
    ERROR:     'bg-error',
    DRAFT:     'bg-carbon-400',
};
