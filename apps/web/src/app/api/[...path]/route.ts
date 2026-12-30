import { passFile } from '@/lib/upload';

export const dynamic = 'force-dynamic';
/** Only files come here; everything else goes to the API by the rewrites. */
export const POST = passFile;
