/** What the import says about a column and about a row, in both languages. */
import type { Reason, Suggestion } from '@shared/column-match';
import type { Tone, Words } from '../kit';

export interface PlanRow { row: number; action: 'create' | 'update' | 'skip' | 'error'; sku: string; name: string; code?: string; message?: string; value?: string; detail?: string; why?: string; deleted?: boolean }
export interface Plan {
    created: number; updated: number; errors: number; skipped?: number; plan: PlanRow[];
    newCategories?: string[]; newTags?: string[]; newOptions?: { fieldKey: string; values: string[] }[]; newAdditions?: { name: string; price: number }[]; unscored?: { id: string; name: string }[];
}

export type Source = Suggestion['source'] | 'you' | 'none';
export const SOURCES: Record<Source, readonly [Words, Tone]> = {
    memory: [['From your last import', 'من آخر استيراد لك'], 'info'], name: [['Matched by name', 'مطابق بالاسم'], 'good'], values: [['Matched by its values', 'مطابق بالقيم'], 'info'],
    loose: [['Best guess', 'أقرب احتمال'], 'warn'], you: [['Chosen by you', 'من اختيارك'], 'neutral'], none: [['Not matched', 'غير مطابق'], 'warn'],
};

const LOOKS: Record<string, Words> = {
    numbers: ['Its values are numbers.', 'القيم أرقام.'], prices: ['Its values look like prices.', 'القيم تبدو أسعارًا.'], whole_numbers: ['Its values are whole numbers.', 'القيم أرقام صحيحة.'], codes: ['Its values are codes.', 'القيم أكواد.'], barcodes: ['Its values look like barcodes.', 'القيم تبدو أرقام باركود.'],
    status: ['Its values are statuses.', 'القيم حالات.'], kind: ['Its values are product types.', 'القيم أنواع منتجات.'], choices: ['Its values are choices of this field.', 'القيم من اختيارات هذا الحقل.'], yes_no: ['Its values are yes or no.', 'القيم نعم أو لا.'], list: ['Its values are lists.', 'القيم قوائم.'],
    paths: ['Its values look like category paths.', 'القيم تبدو مسارات تصنيفات.'], urls: ['Its values are links.', 'القيم روابط.'], emails: ['Its values are email addresses.', 'القيم عناوين بريد.'], phones: ['Its values are phone numbers.', 'القيم أرقام هواتف.'], dates: ['Its values are dates.', 'القيم تواريخ.'],
    names: ['Its values look like names.', 'القيم تبدو أسماء.'], text: ['Its values are text.', 'القيم نصوص.'],
};
const KNOWN: Record<string, Words> = {
    warehouses: ['are your warehouses', 'من مستودعاتك'], bins: ['are your bins', 'من أرفف مستودعاتك'], categories: ['are your categories', 'من تصنيفاتك'], tags: ['are your tags', 'من وسومك'], additions: ['are your add-ons', 'من إضافاتك'], options: ['are choices of this field', 'من اختيارات هذا الحقل'],
};

/** Why a column was matched. Null when its name already says it all. */
export function whyMatched(s: Suggestion, day: string | null): Words | null {
    if (!s.field) return ['You left this column out last time.', 'تجاهلت هذا العمود في المرة السابقة.'];
    if (s.check) return ['The values do not look like this field. Check it.', 'القيم لا تشبه هذا الحقل. راجعه.'];
    const r: Reason = s.reason.code === 'name' && s.also ? s.also : s.reason;
    if (r.code === 'memory') return day ? [`You confirmed this on ${day}.`, `أكدت هذا في ${day}.`] : ['You confirmed this before.', 'أكدت هذا من قبل.'];
    if (r.code === 'loose') return ['Only a part of the name matches. Check it.', 'جزء فقط من الاسم متطابق. راجعه.'];
    if (r.code === 'looks') return LOOKS[r.what] ?? null;
    if (r.code === 'known') return KNOWN[r.what] ? [`${r.hits} of ${r.of} values ${KNOWN[r.what][0]}.`, `${r.hits} من ${r.of} من القيم ${KNOWN[r.what][1]}.`] : null;
    return null;
}

const ROWS: Record<string, Words> = {
    name_required: ['A name is required.', 'الاسم مطلوب.'], price_invalid: ['The price must be a number of zero or more.', 'يجب أن يكون السعر رقمًا من صفر فأكثر.'], cost_invalid: ['The cost must be a number, or empty.', 'يجب أن تكون التكلفة رقمًا أو خانة فارغة.'], quantity_invalid: ['The quantity must be zero or more.', 'يجب أن تكون الكمية صفرًا أو أكثر.'],
    sku_duplicate_in_file: ['This code appears more than once in the file.', 'هذا الكود مكرر في الملف.'], 'sku_duplicate_in_file:name': ['This name appears more than once in the file.', 'هذا الاسم مكرر في الملف.'], 'sku_duplicate_in_file:variation': ['This variation appears more than once in the file.', 'هذا الشكل مكرر في الملف.'],
    sku_taken: ['Another product or variation already has this code.', 'هذا الكود مستخدم لمنتج أو شكل آخر.'], service_type_invalid: ['This is not a type of service.', 'هذا ليس نوع خدمة معروفًا.'],
    category_unknown: ['There is no such category.', 'لا يوجد تصنيف بهذا الاسم.'], 'category_unknown:too_deep': ['This category has too many levels.', 'مستويات هذا التصنيف أكثر من المسموح.'], tag_unknown: ['There is no such tag yet.', 'لا يوجد وسم بهذا الاسم بعد.'], 'tag_unknown:too_many': ['Too many tags.', 'عدد الوسوم أكثر من المسموح.'],
    addition_unknown: ['There is no such add-on. Write a new one with its price, such as “Gift wrap 25 SAR”.', 'لا توجد إضافة بهذا الاسم. اكتب الإضافة الجديدة مع سعرها، مثل «تغليف هدية 25 ريال».'], variant_option_unknown: ['This is not a choice of this field yet.', 'هذا ليس من اختيارات الحقل بعد.'],
    warehouse_unknown: ['No warehouse has this code.', 'لا يوجد مستودع بهذا الكود.'], warehouse_inactive: ['This warehouse is not in use, so nothing can go in.', 'هذا المستودع غير نشط، فلا يمكن وضع شيء فيه.'], warehouse_full: ['Every bin of this warehouse is full or blocked.', 'كل أرفف هذا المستودع ممتلئة أو مغلقة.'],
    bin_required: ['Say which bin: this warehouse has several.', 'حدد الرف، ففي هذا المستودع أكثر من رف.'], bin_unusable: ['This warehouse has no such bin.', 'لا يوجد رف بهذا الكود في هذا المستودع.'], 'bin_unusable:full': ['This bin is full.', 'هذا الرف ممتلئ.'],
    variant_limit_exceeded: ['Too many variations for one product.', 'عدد الأشكال أكثر من المسموح لمنتج واحد.'], parent_unknown: ['No product in this file or in your catalog has this code.', 'لا يوجد منتج بهذا الكود في الملف ولا في الكتالوج.'], parent_not_variable: ['A digital product cannot have variations.', 'المنتج الرقمي ليس له أشكال.'],
    variant_needs_one_option: ['The row of a variation takes one choice, not a list. A list belongs on the row of the product.', 'صف الشكل يأخذ اختيارًا واحدًا وليس قائمة. القائمة مكانها صف المنتج.'], variant_axis_required: ['Say what makes this variation different, such as its colour.', 'حدد ما يميز هذا الشكل، مثل اللون.'],
    contact_required: ['An email or a phone number is required.', 'البريد أو رقم الهاتف مطلوب.'], email_invalid: ['This is not an email address.', 'هذا ليس بريدًا إلكترونيًا صحيحًا.'], score_invalid: ['The score must be a number from 0 to 100.', 'يجب أن يكون التقييم رقمًا من 0 إلى 100.'], value_invalid: ['The value of the deal must be a number.', 'يجب أن تكون قيمة الصفقة رقمًا.'],
    stage_unknown: ['This is not a stage of a deal.', 'هذه ليست مرحلة من مراحل الصفقات.'], lead_duplicate_in_file: ['This person appears more than once in the file.', 'هذا الشخص مكرر في الملف.'], lead_known: ['Already here.', 'موجود بالفعل.'],
};
/** A row in words. A code nobody knows here says what the server said, and never nothing. */
export const rowSays = (r: PlanRow): Words => ROWS[`${r.code}:${r.why}`] ?? ROWS[r.code ?? ''] ?? [r.message ?? 'This row could not be read.', r.message ?? 'تعذرت قراءة هذا الصف.'];
/** What would have worked: a list of answers, or the most that is allowed. */
export const rowHelp = (r: PlanRow): Words | null => (!r.detail ? null : /^\d+$/.test(r.detail) && (r.why || r.code === 'variant_limit_exceeded') ? [`The most is ${r.detail}.`, `الحد الأقصى ${r.detail}.`] : [`You can use: ${r.detail}`, `يمكنك استخدام: ${r.detail}`]);
