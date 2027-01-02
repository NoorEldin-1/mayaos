import { askFirst } from '@components/UI/Ask';
import { router } from '@/lib/inertia';

/** Signing out from anywhere: asked once, because the button sits beside everyday links. */
export async function signOut(ar: boolean): Promise<void> {
    const yes = await askFirst({
        title: ar ? 'تسجيل الخروج؟' : 'Sign out?',
        text: ar ? 'ستحتاج إلى تسجيل الدخول مرة أخرى على هذا الجهاز. ما حفظته يبقى كما هو، وما لم تحفظه سيضيع.' : 'You will need to sign in again on this device. Everything you saved stays; anything not saved is lost.',
        action: ar ? 'تسجيل الخروج' : 'Sign out',
        calm: true,
    });
    if (yes) router.post('/logout');
}
