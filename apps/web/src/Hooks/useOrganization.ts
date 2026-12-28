import { usePage } from '@/lib/inertia';
import { PageProps } from '@/Types';

export function useOrganization() {
    const { organization } = usePage<PageProps>().props;
    return organization;
}
