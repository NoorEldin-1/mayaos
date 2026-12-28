'use client';

import { use, useEffect, useState } from 'react';
import axios from 'axios';
import DataDeletionStatus from '@/screens/Marketing/DataDeletionStatus';

type Status = Parameters<typeof DataDeletionStatus>[0];

export default function Page({ params }: { params: Promise<{ code: string }> }) {
    const { code } = use(params);
    const [status, setStatus] = useState<Status | null>(null);

    useEffect(() => {
        axios.get<Status>(`/api/data-deletion/status/${encodeURIComponent(code)}`).then((r) => setStatus(r.data)).catch(() => undefined);
    }, [code]);
    return status && <DataDeletionStatus {...status} />;
}
