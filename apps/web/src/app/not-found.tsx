import type { Metadata } from 'next';
import Lost from '@components/Layout/Lost';

export const metadata: Metadata = { title: 'Page not found · MayaOS', robots: { index: false } };

export default function NotFound() {
    return <Lost code={['Error 404', 'خطأ 404']} title={['Page not found', 'الصفحة غير موجودة']} text={['This page does not exist. It may have moved, or the address may have a typing mistake.', 'هذه الصفحة غير موجودة. ربما نُقلت، أو في العنوان خطأ كتابي.']} />;
}
