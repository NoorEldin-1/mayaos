'use client';

import { Select } from '@components/Controls';
import { useState, FormEventHandler } from 'react';
import { Check, Send } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container, SiteCard } from '@components/Landing/ui';
import { useTranslation } from '@hooks/useTranslation';
import { SUPPORT_EMAIL } from '@/lib/brand';

const INPUT = 'h-11 w-full rounded-lg border border-carbon-200 bg-card px-3.5 text-body-sm text-carbon-900 placeholder:text-carbon-400 outline-none transition-colors focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5';
const LABEL = 'text-body-sm font-medium text-carbon-700';

const FEATURE_IDS = [1, 2, 3, 4, 5, 6];

export default function Enterprise() {
    const { t } = useTranslation();
    const [form, setForm] = useState({ name: '', email: '', company: '', size: '50-100', message: '' });
    const [sent, setSent] = useState(false);

    const submit: FormEventHandler = (e) => {
        e.preventDefault();
        const subject = encodeURIComponent(`Enterprise inquiry — ${form.company || form.name}`);
        const body = encodeURIComponent(
`Name: ${form.name}
Email: ${form.email}
Company: ${form.company}
Team size: ${form.size}

${form.message}`
        );
        window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
        setSent(true);
    };

    return (
        <MarketingLayout
            title={t('enterprise.head.title')}
            description={t('enterprise.head.description')}
        >
            <MarketingHero
                eyebrow={t('enterprise.hero.eyebrow')}
                title={t('enterprise.hero.title')}
                subtitle={t('enterprise.hero.subtitle')}
            />

            <Container className="max-w-5xl pb-24 pt-4">
                <div className="grid gap-10 lg:grid-cols-2">
                    <div className="flex flex-col gap-6 text-start">
                        <h2 className="font-display text-h3 text-carbon-900">{t('enterprise.features.title')}</h2>
                        <ul className="flex flex-col gap-5">
                            {FEATURE_IDS.map(id => (
                                <li key={id} className="flex gap-3">
                                    <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-success-bg text-success">
                                        <Check size={13} strokeWidth={3} />
                                    </span>
                                    <div>
                                        <p className="font-semibold text-carbon-900">{t(`enterprise.f${id}.h`)}</p>
                                        <p className="mt-0.5 text-body-sm leading-relaxed text-carbon-500">{t(`enterprise.f${id}.b`)}</p>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    </div>

                    <SiteCard className="h-fit p-7 shadow-card-hover">
                        <form onSubmit={submit} className="flex flex-col gap-4 text-start">
                            <div>
                                <h3 className="font-display text-h4 text-carbon-900">{t('enterprise.form.title')}</h3>
                                <p className="mt-1 text-body-sm text-carbon-500">{t('enterprise.form.subtitle')}</p>
                            </div>

                            <Field label={t('enterprise.form.name')}    value={form.name}    onChange={v => setForm({ ...form, name: v })} />
                            <Field label={t('enterprise.form.email')}   type="email" value={form.email} onChange={v => setForm({ ...form, email: v })} />
                            <Field label={t('enterprise.form.company')} value={form.company} onChange={v => setForm({ ...form, company: v })} />

                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="ent-size" className={LABEL}>{t('enterprise.form.size')}</label>
                                <Select
                                    id="ent-size"
                                    value={form.size}
                                    onChange={e => setForm({ ...form, size: e.target.value })}
                                    className={INPUT}
                                    dir="ltr"
                                >
                                    <option>10-50</option>
                                    <option>50-100</option>
                                    <option>100-500</option>
                                    <option>500+</option>
                                </Select>
                            </div>

                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="ent-msg" className={LABEL}>{t('enterprise.form.message')}</label>
                                <textarea
                                    id="ent-msg"
                                    rows={4}
                                    value={form.message}
                                    onChange={e => setForm({ ...form, message: e.target.value })}
                                    className={`${INPUT} h-auto resize-none py-3`}
                                    placeholder={t('enterprise.form.placeholder')}
                                />
                            </div>

                            <button
                                type="submit"
                                className="mt-2 inline-flex h-11 items-center justify-center gap-2 rounded-full bg-pulse-600 px-5 text-body font-semibold text-white shadow-card transition-all hover:shadow-cta hover:bg-pulse-700 active:translate-y-px"
                            >
                                <Send size={16} className="rtl:-scale-x-100" />
                                {sent ? t('enterprise.form.sending') : t('enterprise.form.cta')}
                            </button>
                            <p className="text-center text-caption text-carbon-500">
                                {t('enterprise.form.or')} <a href={`mailto:${SUPPORT_EMAIL}`} className="underline underline-offset-2 hover:text-carbon-900" dir="ltr">{SUPPORT_EMAIL}</a> {t('enterprise.form.directly')}
                            </p>
                        </form>
                    </SiteCard>
                </div>
            </Container>
        </MarketingLayout>
    );
}

function Field({ label, value, onChange, type = 'text' }: { label: string; value: string; onChange: (v: string) => void; type?: string }) {
    const id = `ent-${label.toLowerCase().replace(/\W+/g, '-')}`;
    return (
        <div className="flex flex-col gap-1.5">
            <label htmlFor={id} className={LABEL}>{label}</label>
            <input
                id={id}
                type={type}
                value={value}
                onChange={e => onChange(e.target.value)}
                required
                dir={type === 'email' ? 'ltr' : undefined}
                className={INPUT}
            />
        </div>
    );
}
