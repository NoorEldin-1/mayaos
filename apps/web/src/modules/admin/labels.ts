import type { Option } from '../kit';

/** The words of the audit log. */
export const ENTITIES: readonly Option[] = [
    ['tenants', ['Workspaces', 'مساحات العمل']], ['users', ['Users', 'المستخدمون']], ['plans', ['Plans', 'الباقات']], ['licenses', ['Licenses', 'التراخيص']], ['license_keys', ['License keys', 'مفاتيح التراخيص']], ['models', ['AI models', 'النماذج']], ['prompts', ['Prompts', 'الطلبات الجاهزة']], ['sources', ['Legal texts', 'النصوص القانونية']], ['legal_library', ['Legal library', 'المكتبة القانونية']],
    ['settings', ['Settings', 'الإعدادات']], ['announcements', ['Announcements', 'الإعلانات']], ['incidents', ['Incidents', 'الأعطال']], ['stories', ['Customer stories', 'قصص العملاء']],
    ['connections', ['Connections', 'الحسابات المتصلة']], ['prompt_library', ['Workspace instructions', 'تعليمات المساحة']], ['ai_providers', ['AI services', 'خدمات الذكاء الاصطناعي']], ['ai_routes', ['Models of a section', 'نماذج قسم']],
];
export const ACTIONS: readonly Option[] = [
    ['created', ['Added', 'إضافة']], ['updated', ['Changed', 'تعديل']], ['deleted', ['Deleted', 'حذف']], ['suspended', ['Suspended', 'إيقاف']], ['resumed', ['Opened again', 'إعادة فتح']], ['tested', ['Tested', 'اختبار']], ['extended', ['Extended', 'تمديد']], ['cancelled', ['Ended a subscription', 'إنهاء اشتراك']], ['released', ['Released', 'إخلاء']],
    ['disabled', ['Disabled', 'تعطيل']], ['restored', ['Restored', 'استعادة']], ['impersonated', ['Signed in as', 'دخول باسم مستخدم']], ['impersonate_denied', ['Was refused to sign in as', 'رُفض دخوله باسم']], ['impersonate_stop_failed', ['Could not go back to their account', 'تعذرت عودته إلى حسابه']], ['revoked', ['Disconnected', 'فصل']], ['regenerated', ['Had it written again', 'إعادة كتابة']], ['returned', ['Went back to their own account', 'عودة إلى حسابه']],
    ['import_processed', ['Added articles', 'إضافة مواد']], ['fetch_source', ['Added from a link', 'إضافة من رابط']], ['activate_source', ['Switched on', 'تشغيل']], ['deactivate_source', ['Switched off', 'إيقاف']], ['reprocess_source', ['Read again', 'إعادة قراءة']], ['delete_source', ['Deleted', 'حذف']],
    ['taxonomy_upsert', ['Changed the lists', 'تعديل القوائم']], ['taxonomy_delete', ['Removed from the lists', 'حذف من القوائم']], ['unanswered_update', ['Settled a question', 'البت في سؤال']], ['settings_update', ['Changed the rules', 'تعديل القواعد']],
];
