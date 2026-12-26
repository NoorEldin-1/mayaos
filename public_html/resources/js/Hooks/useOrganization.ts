import { usePage } from '@inertiajs/react';
import { PageProps } from '@/Types';

export function useOrganization() {
    const { organization } = usePage<PageProps>().props;
    return organization;
}
