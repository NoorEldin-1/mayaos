'use client';

/** The names of the fields every workspace starts with. What a workspace writes itself always wins. */
import { useWords, Words } from '../kit';
import type { Def, Text } from './store';

const FIELDS: Record<string, Words> = {
    name: ['Name', 'الاسم'], sku: ['Code (SKU)', 'الكود (SKU)'], kind: ['Type', 'النوع'], status: ['Status', 'الحالة'], price: ['Price', 'السعر'], balance: ['Stock', 'المخزون'], stockStatus: ['Stock state', 'حالة المخزون'],
    description: ['Description', 'الوصف'], imageUrl: ['Photo', 'الصورة'], cost: ['Cost', 'التكلفة'], taxRate: ['Tax %', 'نسبة الضريبة %'], minStock: ['Warn when stock reaches', 'نبّهني عندما يصل المخزون إلى'],
    uom: ['Unit', 'الوحدة'], barcode: ['Barcode', 'الباركود'], warehouseId: ['Warehouse', 'المستودع'], binId: ['Bin', 'الرف'], categoryId: ['Category', 'التصنيف'], tags: ['Tags', 'الوسوم'],
    dtype: ['Kind of file', 'نوع المنتج الرقمي'], delivery: ['Delivered as', 'طريقة التسليم'], deliveryValue: ['Link or access', 'الرابط أو بيانات الدخول'], sold: ['Sold', 'المباع'],
    cat: ['Where', 'المكان'], type: ['Kind of service', 'نوع الخدمة'], employeeId: ['Done by', 'ينفذها'], durationMin: ['Minutes', 'المدة بالدقائق'], maxAttendees: ['Most people at once', 'أقصى عدد للحضور'],
    platform: ['Meeting app', 'تطبيق الاجتماع'], taskType: ['Kind of work', 'نوع العمل'], location: ['Place', 'المكان'], availableTime: ['Opening times', 'المواعيد المتاحة'], clientLocationRequired: ['Ask the customer for the address', 'اطلب عنوان العميل'],
    code: ['Code', 'الكود'], skuCount: ['Products', 'المنتجات'], totalQty: ['Pieces', 'القطع'], lowStockCount: ['Low', 'منخفض'], outOfStockCount: ['Out', 'نافد'], address: ['Address', 'العنوان'], managerId: ['Manager', 'المسؤول'], contact: ['Phone or email', 'الهاتف أو البريد'],
};
const HELP: Record<string, Words> = {
    description: ['The AI Call Center and Website read this.', 'يقرأه مركز الاتصال الذكي وصفحة الموقع.'],
    sku: ['Left empty, one is made for you.', 'إذا تُرك فارغًا سننشئه لك.'],
    minStock: ['The admins get a notification.', 'يصل إشعار للمسؤولين.'],
};
const CHOICES: Record<string, Record<string, Words>> = {
    kind: { physical: ['Physical', 'مادي'], digital: ['Digital', 'رقمي'], service: ['Service', 'خدمة'] },
    status: { active: ['Active', 'نشط'], inactive: ['Inactive', 'غير نشط'], maintenance: ['Under maintenance', 'تحت الصيانة'] },
    stockStatus: { in_stock: ['In stock', 'متاح'], low_stock: ['Low stock', 'منخفض'], out_of_stock: ['Out of stock', 'نافد'], discontinued: ['Not for sale', 'خارج البيع'], quarantine: ['Set aside', 'محجوز للفحص'] },
    uom: { unit: ['Piece', 'قطعة'], kg: ['Kilogram', 'كيلوجرام'], g: ['Gram', 'جرام'], litre: ['Litre', 'لتر'], box: ['Box', 'صندوق'], pack: ['Pack', 'عبوة'], metre: ['Metre', 'متر'], hour: ['Hour', 'ساعة'] },
    delivery: { download_link: ['A link to download', 'رابط تحميل'], portal_access: ['Access to a site', 'دخول إلى موقع'], sending_code: ['A code of their own', 'كود خاص بكل عميل'] },
    dtype: { course: ['Course', 'دورة'], ebook: ['E-book', 'كتاب إلكتروني'], software: ['Software', 'برنامج'], license: ['License', 'ترخيص'], other: ['Other', 'أخرى'] },
    cat: { online: ['Online', 'عن بُعد'], offline: ['In person', 'حضوريًا'] },
    type: { time: ['By time', 'بالوقت'], task: ['By task', 'بالمهمة'], instore: ['At your place', 'في مكانك'], onsite: ['At the customer', 'عند العميل'] },
    platform: { zoom: ['Zoom', 'Zoom'], google_meet: ['Google Meet', 'Google Meet'], teams: ['Microsoft Teams', 'Microsoft Teams'], other: ['Other', 'أخرى'] },
};
export const GROUPS: Record<string, Words> = {
    basics: ['Basics', 'الأساسيات'], pricing: ['Price', 'السعر'], stock: ['Stock', 'المخزون'], delivery: ['Delivery', 'التسليم'], details: ['Details', 'التفاصيل'], contact: ['Place and contact', 'المكان والتواصل'], custom: ['Your own fields', 'حقولك الخاصة'],
};
export const TYPES: Record<string, Words> = {
    text: ['Text', 'نص'], textarea: ['Long text', 'نص طويل'], number: ['Whole number', 'رقم صحيح'], decimal: ['Decimal', 'رقم عشري'], currency: ['Money', 'مبلغ'], boolean: ['Yes or no', 'نعم أو لا'], date: ['Date', 'تاريخ'],
    select: ['Choice', 'اختيار'], multi_select: ['Several choices', 'اختيارات متعددة'], url: ['Link', 'رابط'], email: ['Email', 'بريد إلكتروني'], image: ['Photo', 'صورة'], reference: ['From a list', 'من قائمة'], category: ['Category', 'تصنيف'], tags: ['Tags', 'وسوم'],
};

const plain = (key: string): string => {
    const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
};

export function useFieldWords() {
    const { lang, say } = useWords();
    const pick = (text: Text | null | undefined): string => (lang === 'ar' ? text?.ar?.trim() || text?.en?.trim() : text?.en?.trim() || text?.ar?.trim()) || '';
    const own = (key: string, value: string): string => (CHOICES[key]?.[value] ? say(CHOICES[key][value]) : plain(value));
    return {
        pick, own,
        label: (f: Pick<Def, 'key' | 'tier' | 'label'>): string => pick(f.label) || (f.tier !== 'custom' && FIELDS[f.key] ? say(FIELDS[f.key]) : plain(f.key)),
        help: (f: Pick<Def, 'key' | 'tier' | 'helpText'>): string => pick(f.helpText) || (f.tier !== 'custom' && HELP[f.key] ? say(HELP[f.key]) : ''),
        choice: (f: Pick<Def, 'key' | 'options'>, value: string): string => pick(f.options?.find((o) => o.value === value)?.label) || own(f.key, value),
        group: (name: string): string => (GROUPS[name] ? say(GROUPS[name]) : plain(name)),
    };
}
