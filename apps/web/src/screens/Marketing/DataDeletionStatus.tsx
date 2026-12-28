'use client';

import { CheckCircle2, Clock, SearchX, XCircle } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { DocCard, DocSection } from '@components/Landing/ui';
import { cn } from '@/lib/utils';

interface DataDeletionStatusProps {
    code: string;
    found: boolean;
    status: 'pending' | 'completed' | 'failed' | null;
    deleted: number;
    createdAt: string | null;
}

const STATUS_STYLE = {
    completed: { icon: CheckCircle2, cls: 'border-success-border bg-success-bg text-success' },
    pending:   { icon: Clock,        cls: 'border-warning-border bg-warning-bg text-warning' },
    failed:    { icon: XCircle,      cls: 'border-error-border bg-error-bg text-error' },
} as const;

export default function DataDeletionStatus({ code, found, status, deleted, createdAt }: DataDeletionStatusProps) {
    const style = status ? STATUS_STYLE[status] : null;
    const Icon = style?.icon;

    return (
        <MarketingLayout
            title="Data Deletion Status"
            description="Verify the status of a data deletion request."
        >
            <MarketingHero
                eyebrow="Privacy"
                title="Data Deletion Status"
                subtitle={<>Confirmation code: <code className="font-mono text-carbon-900 break-all">{code}</code></>}
            />

            <div dir="ltr">
                <DocCard>
                    {!found && (
                        <div className="flex items-start gap-3 py-7 text-start">
                            <SearchX size={20} className="mt-0.5 shrink-0 text-carbon-400" />
                            <p className="text-body leading-relaxed text-carbon-600">
                                No deletion request was found for this confirmation code. If you just made the request,
                                please try again in a few moments.
                            </p>
                        </div>
                    )}

                    {found && (
                        <>
                            <DocSection title="Status">
                                <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-body-sm font-semibold capitalize', style?.cls ?? 'border-carbon-200 bg-carbon-50 text-carbon-600')}>
                                    {Icon && <Icon size={15} />}
                                    {status}
                                </span>
                            </DocSection>
                            <DocSection title="Integrations removed">
                                <p className="font-mono tabular-nums">{deleted}</p>
                            </DocSection>
                            {createdAt && (
                                <DocSection title="Requested at">
                                    <p className="font-mono">{createdAt}</p>
                                </DocSection>
                            )}
                        </>
                    )}
                </DocCard>
            </div>
        </MarketingLayout>
    );
}
