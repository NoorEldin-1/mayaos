import SocialButton from '@components/Brand/SocialButton';
import { OrDivider } from '@components/Brand/authParts';
import { usePage } from '@/lib/inertia';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';

/** The other accounts a person can sign in with. Those without keys on the server are not shown. */
export default function SocialLogins() {
    const { t } = useTranslation();
    const { social_logins } = usePage<PageProps>().props;
    const shown = (['google', 'facebook'] as const).filter((key) => social_logins?.includes(key));
    if (!shown.length) return null;
    return (
        <div className="mt-8 space-y-6">
            <div className="space-y-3">
                {shown.map((key) => <SocialButton key={key} provider={key} onClick={() => (window.location.href = `/api/auth/social/${key}`)} />)}
            </div>
            <OrDivider label={t('auth.orEmail')} />
        </div>
    );
}
