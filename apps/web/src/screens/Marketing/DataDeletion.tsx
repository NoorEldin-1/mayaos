'use client';

import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { DocCard, DocSection } from '@components/Landing/ui';
import { SUPPORT_EMAIL } from '@/lib/brand';

export default function DataDeletion() {
    return (
        <MarketingLayout
            title="Data Deletion Instructions"
            description="How to request deletion of your data from MayaOS."
        >
            <MarketingHero
                eyebrow="Privacy"
                title="Data Deletion Instructions"
                subtitle="Remove your Facebook, Instagram or Threads data from our platform at any time."
            />

            <div dir="ltr">
                <DocCard>
                    <DocSection title="What gets deleted">
                        <p>
                            When you disconnect a social account or request deletion, we permanently remove the
                            access tokens, profile information, page/account references, and any cached profile
                            data we stored for that integration.
                        </p>
                    </DocSection>

                    <DocSection title="Option 1 — Disconnect from inside the app">
                        <p>
                            Sign in, open Integrations, and click Disconnect next to the Facebook, Instagram or
                            Threads account you want removed. The integration and its tokens are deleted immediately.
                        </p>
                    </DocSection>

                    <DocSection title="Option 2 — Revoke access from Meta">
                        <p>
                            Go to your Facebook or Instagram settings, find Apps and Websites, locate MayaOS
                            and click Remove. Meta will notify us automatically through its data deletion
                            callback and we will delete your data on our side.
                        </p>
                    </DocSection>

                    <DocSection title="Option 3 — Email request">
                        <p>
                            Send an email to{' '}
                            <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-pulse-600 underline underline-offset-4 dark:text-pulse-400">
                                {SUPPORT_EMAIL}
                            </a>{' '}
                            from the address associated with your account. Include the social account username you
                            want removed. We will confirm deletion within 30 days.
                        </p>
                    </DocSection>

                    <DocSection title="Checking the status of a deletion request">
                        <p>
                            If Meta initiated a deletion, you can verify it at{' '}
                            <code className="rounded-md border border-carbon-200 bg-carbon-50 px-1.5 py-0.5 font-mono text-body-sm text-carbon-900">
                                /data-deletion/status/&lt;confirmation_code&gt;
                            </code>{' '}
                            using the code Meta returned.
                        </p>
                    </DocSection>
                </DocCard>
            </div>
        </MarketingLayout>
    );
}
