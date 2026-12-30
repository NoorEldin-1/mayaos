'use client';

import { Option, post, Row, Tone } from '../kit';

export const reputation = (action: string, input: object = {}): Promise<Row> => post('/api/app/reputation/run', { action, input }) as Promise<Row>;

export const PLACES: readonly Option[] = [
    ['google', ['Google', 'جوجل']], ['facebook', ['Facebook', 'فيسبوك']], ['instagram', ['Instagram', 'إنستجرام']], ['tripadvisor', ['Tripadvisor', 'تريب أدفايزر']], ['trustpilot', ['Trustpilot', 'تراست بايلوت']], ['app_store', ['App stores', 'متاجر التطبيقات']], ['other', ['Other', 'أخرى']],
];
export const SOURCES: readonly Option[] = [['inbox', ['Inbox', 'صندوق الوارد']], ['direct', ['Your review page', 'صفحة التقييم']], ['x', ['X', 'إكس']], ...PLACES];
export const LEVELS: readonly Option[] = [['critical', ['Critical', 'حرج']], ['high', ['High', 'مرتفع']], ['medium', ['Medium', 'متوسط']], ['low', ['Low', 'منخفض']]];
export const LEVEL_TONE: Record<string, Tone> = { critical: 'bad', high: 'bad', medium: 'warn', low: 'neutral' };
export const TONES: readonly Option[] = [['angry', ['Angry', 'غاضب']], ['sarcastic', ['Sarcastic', 'ساخر']]];
export const REPLIES: readonly Option[] = [['friendly', ['Friendly', 'ودود']], ['formal', ['Formal', 'رسمي']], ['apology', ['Apology', 'اعتذار']], ['de_escalation', ['Calming', 'تهدئة']], ['legal', ['Legally careful', 'حذر قانونيًا']], ['pr_team', ['Public relations', 'علاقات عامة']]];
