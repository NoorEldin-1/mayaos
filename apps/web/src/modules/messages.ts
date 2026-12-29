import axios from 'axios';
import type { Language } from '@stores/useThemeStore';

/** The API answers in English; these are the answers people meet in the business sections. */
const AR: Record<string, string> = {
    'Insufficient permissions.': 'ليست لديك صلاحية لهذا الإجراء.',
    'The date is not valid.': 'التاريخ غير صحيح.',
    'The time is not valid.': 'الوقت غير صحيح.',
    'The link is not valid.': 'الرابط غير صحيح.',
    'The email field must be a valid email address.': 'اكتب بريدًا إلكترونيًا صحيحًا.',
    'The selected item does not exist.': 'العنصر المختار لم يعد موجودًا.',
    'Add at least one line.': 'أضف بندًا واحدًا على الأقل.',
    'Add at least one product.': 'أضف منتجًا واحدًا على الأقل.',
    'Add at least one step.': 'أضف خطوة واحدة على الأقل.',
    'Choose a customer or write their name.': 'اختر عميلًا أو اكتب اسمه.',
    'Choose a category for the new expense.': 'اختر تصنيفًا للمصروف الجديد.',
    'Choose a month.': 'اختر الشهر.',
    'Choose a channel.': 'اختر قناة.',
    'Choose one of your channels.': 'اختر إحدى قنواتك.',
    'Choose someone from your team.': 'اختر شخصًا من فريقك.',
    'Replying needs a trigger that comes from a customer.': 'الرد يحتاج إلى حدث قادم من عميل.',
    'The shift must end after it starts.': 'نهاية الوردية يجب أن تكون بعد بدايتها.',
    'A shift cannot be longer than 24 hours.': 'لا يمكن أن تتجاوز الوردية 24 ساعة.',
    'This person already has a shift at that time.': 'لدى هذا الشخص وردية في هذا الوقت.',
    'This person is on approved leave at that time.': 'هذا الشخص في إجازة معتمدة في هذا الوقت.',
    'This account already belongs to another employee.': 'هذا الحساب مرتبط بموظف آخر.',
    'Only a draft order can be changed.': 'يمكن تعديل الطلب وهو مسودة فقط.',
    'Cancel this order instead: it already moved stock.': 'ألغِ الطلب بدلًا من حذفه، فقد أثّر على المخزون.',
    'Only a draft invoice can be changed.': 'يمكن تعديل الفاتورة وهي مسودة فقط.',
    'Void this invoice instead: it was already sent.': 'ألغِ الفاتورة بدلًا من حذفها، فقد أُرسلت.',
    'The due date is before the invoice date.': 'تاريخ الاستحقاق قبل تاريخ الفاتورة.',
    'The end date is before the start date.': 'تاريخ النهاية قبل تاريخ البداية.',
    'Services have no stock.': 'الخدمات ليس لها مخزون.',
    'The quantity cannot be zero.': 'الكمية لا يمكن أن تكون صفرًا.',
    'Confirm the order first.': 'أكّد الطلب أولًا.',
    'The order is no longer in a state that allows this.': 'حالة الطلب تغيّرت ولم تعد تسمح بهذا.',
    'This invoice is matched to a bank line. Unmatch it first.': 'الفاتورة مطابقة لحركة بنكية. ألغِ المطابقة أولًا.',
    'Someone else changed this invoice. Refresh the page.': 'عدّل شخص آخر هذه الفاتورة. حدّث الصفحة.',
    'The first line needs a date column and an amount column.': 'السطر الأول يجب أن يحتوي على عمود للتاريخ وعمود للمبلغ.',
    'The first line needs a column named text or review.': 'السطر الأول يجب أن يحتوي على عمود باسم text أو review أو نص.',
    'This line is already matched.': 'هذه الحركة مطابقة بالفعل.',
    'The amounts are not the same.': 'المبلغان غير متساويين.',
    'Only a sent invoice can be matched.': 'يمكن مطابقة الفواتير المرسلة فقط.',
    'This expense is already matched.': 'هذا المصروف مطابق بالفعل.',
    'Your account is not linked to an employee yet. Ask an admin to link it.': 'حسابك غير مرتبط بملف موظف بعد. اطلب من المدير ربطه.',
    'This request was already decided.': 'تم البت في هذا الطلب من قبل.',
    'No active employee has a salary for this month.': 'لا يوجد موظف نشط له راتب في هذا الشهر.',
    'The salaries of this month are already in the expenses.': 'رواتب هذا الشهر مسجلة في المصروفات بالفعل.',
    'Paste the CV text first.': 'ألصق نص السيرة الذاتية أولًا.',
    'This person is already an employee.': 'هذا الشخص موظف بالفعل.',
    'The last day is before the first day.': 'آخر يوم قبل أول يوم.',
    'A leave cannot be longer than a year.': 'لا يمكن أن تتجاوز الإجازة سنة.',
    'There is already a leave in these days.': 'توجد إجازة في هذه الأيام بالفعل.',
    'The end must be after the start.': 'وقت النهاية يجب أن يكون بعد البداية.',
    'One entry cannot be longer than 24 hours.': 'لا يمكن أن يتجاوز التسجيل الواحد 24 ساعة.',
    'This conversation already has an open ticket.': 'لهذه المحادثة تذكرة مفتوحة بالفعل.',
    'The email could not be sent.': 'تعذر إرسال البريد.',
    'Write the website address.': 'اكتب عنوان الموقع.',
    'The website did not answer. Check the address.': 'الموقع لا يستجيب. تأكد من العنوان.',
    'Describe the business in a sentence or two.': 'صف نشاطك في جملة أو جملتين.',
    'The AI answer could not be read. Please try again.': 'تعذرت قراءة رد الذكاء الاصطناعي. حاول مرة أخرى.',
    'There is not enough feedback yet.': 'لا توجد آراء كافية بعد (ثلاثة على الأقل).',
    'Please wait for the answer.': 'انتظر الرد الحالي أولًا.',
    'There is nothing to confirm.': 'لا يوجد ما يحتاج إلى تأكيد.',
    'This conversation is long. Start a new one.': 'المحادثة طويلة. ابدأ محادثة جديدة.',
    'This call has ended.': 'انتهت المكالمة.',
    'Calls are not available right now.': 'المكالمات غير متاحة الآن.',
    'The line is busy. Please try again later.': 'الخط مشغول. حاول لاحقًا.',
    'The total is too large.': 'الإجمالي أكبر من المسموح.',
    'The server is busy. Please try again in a moment.': 'الخادم مشغول الآن. حاول بعد لحظات.',
    'The file is empty.': 'الملف فارغ.',
    'This is too large. Send it in smaller parts.': 'الحجم كبير. أرسله على أجزاء أصغر.',
    'Write your name.': 'اكتب اسمك.',
    'Write an email or a phone number.': 'اكتب بريدًا أو رقم هاتف.',
    'Too many attempts. Please try again later.': 'محاولات كثيرة. حاول لاحقًا.',
    'This workspace reached its monthly AI limit. An admin can raise it on the Usage page.': 'وصلت مساحة العمل إلى حد الذكاء الاصطناعي الشهري. يمكن للمدير رفعه من صفحة الاستهلاك.',
    'Use a three-letter currency code, for example USD.': 'اكتب رمز العملة من ثلاثة أحرف، مثل USD.',
    'This time is not free any more. Choose another one.': 'لم يعد هذا الوقت متاحًا. اختر وقتًا آخر.',
    'We are closed now. Leave your number and we will call you back.': 'نحن مغلقون الآن. اترك رقمك وسنتصل بك.',
    'Choose a time.': 'اختر وقتًا.',
    'Choose from 1 to 5.': 'اختر من 1 إلى 5.',
    'Write your phone number.': 'اكتب رقم هاتفك.',
    'Write your email so we can answer.': 'اكتب بريدك لنتمكن من الرد.',
    'Closing time must be after opening time.': 'يجب أن يكون وقت الإغلاق بعد وقت الفتح.',
    'Write the time as 09:00.': 'اكتب الوقت بالشكل 09:00.',
    'You can watch five websites at most.': 'يمكنك مراقبة خمسة مواقع بحد أقصى.',
    'Write their website address first.': 'اكتب عنوان موقعهم أولًا.',
    'You already checked in today.': 'سجّلت حضورك اليوم من قبل.',
    'Check in first.': 'سجّل حضورك أولًا.',
    'This time has not come yet.': 'هذا الوقت لم يأتِ بعد.',
    'The end must be after the start, within a day.': 'يجب أن تكون النهاية بعد البداية وخلال يوم واحد.',
    'This payslip was already paid, so it cannot change.': 'صُرفت هذه القسيمة، فلا يمكن تعديلها.',
    'The deductions are more than the pay.': 'الخصومات أكبر من الراتب.',
    'These hours are on an invoice.': 'هذه الساعات محسوبة في فاتورة.',
    'Give the project an hourly price first.': 'حدد سعر الساعة للمشروع أولًا.',
    'There are no billable hours to invoice.': 'لا توجد ساعات محسوبة على العميل لفوترتها.',
    'There is already a project with this name.': 'يوجد مشروع بهذا الاسم بالفعل.',
    'Choose two different tickets.': 'اختر تذكرتين مختلفتين.',
    'This ticket was already merged.': 'دُمجت هذه التذكرة من قبل.',
    'Solve the ticket first.': 'حل التذكرة أولًا.',
    'Answer the customer first; the article is written from your answer.': 'رد على العميل أولًا، فالمقال يُكتب من ردك.',
    'You already answered. Thank you.': 'وصلنا رأيك من قبل. شكرًا لك.',
    'You already applied for this job. Thank you.': 'تقدمت لهذه الوظيفة من قبل. شكرًا لك.',
    'Fill in the parts between brackets first.': 'أكمل الأجزاء الموجودة بين الأقواس أولًا.',
    'This document is signed, so it stays as it is.': 'هذا المستند موقّع، لذلك يبقى كما هو.',
    'This text was sent to be signed. Take it back before you change it.': 'أُرسل هذا النص للتوقيع. اسحبه قبل تعديله.',
    'This document is already signed.': 'هذا المستند موقّع بالفعل.',
    'This document already has a renewal.': 'لهذا المستند تجديد بالفعل.',
    'The text has changed. Refresh the page and read it again.': 'تغيّر النص. حدّث الصفحة واقرأه مرة أخرى.',
    'Say that you read it and agree.': 'أكّد أنك قرأته وتوافق عليه.',
    'This already exists. Refresh the page.': 'هذا موجود بالفعل. حدّث الصفحة.',
    'Only a draft quote can be changed.': 'يمكن تعديل العرض وهو مسودة فقط.',
    'The customer accepted this quote, so it stays in the records.': 'قبل العميل هذا العرض، لذلك يبقى في السجلات.',
    'The quote ends before today. Change its date first.': 'تاريخ العرض انتهى. غيّر تاريخه أولًا.',
    'This quote is no longer valid. Ask for a new one.': 'انتهت صلاحية هذا العرض. اطلب عرضًا جديدًا.',
    'This quote was already answered.': 'تم الرد على هذا العرض من قبل.',
    'Only a draft purchase can be changed.': 'يمكن تعديل أمر الشراء وهو مسودة فقط.',
    'Close this purchase instead: it was already ordered.': 'أغلق أمر الشراء بدلًا من حذفه، فقد طُلب بالفعل.',
    'This purchase was already ordered.': 'أمر الشراء هذا طُلب من قبل.',
    'Only an ordered purchase can be received.': 'يمكن استلام أمر شراء تم طلبه فقط.',
    'Only an ordered purchase can be closed.': 'يمكن إغلاق أمر شراء تم طلبه فقط.',
    'Write what arrived.': 'اكتب ما وصل.',
    'Choose two different warehouses.': 'اختر مستودعين مختلفين.',
    'Count at least one product.': 'اكتب عدد منتج واحد على الأقل.',
    'The purchases are being made. Wait a moment.': 'جارٍ إنشاء أوامر الشراء. انتظر لحظة.',
    'A selected product no longer exists.': 'أحد المنتجات المختارة لم يعد موجودًا.',
    'Choose a category for this expense.': 'اختر تصنيفًا لهذا المصروف.',
    'Write the amount.': 'اكتب المبلغ.',
    'Choose today or a later day.': 'اختر اليوم أو يومًا بعده.',
    'The end date is before the next date.': 'تاريخ النهاية قبل التاريخ القادم.',
    'This category already has a budget.': 'لهذا التصنيف ميزانية بالفعل.',
    'Only a sent invoice takes payments.': 'تُسجَّل الدفعات على الفاتورة المرسلة فقط.',
    'This day has not come yet.': 'هذا اليوم لم يأتِ بعد.',
    'Remove the payments of this invoice first.': 'احذف دفعات هذه الفاتورة أولًا.',
    'This payment came from a bank line. Unmatch it in the bank.': 'هذه الدفعة من حركة بنكية. ألغِ مطابقتها من البنك.',
    'Mark the invoice as sent first.': 'سجّل الفاتورة كمرسلة أولًا.',
    'The first line needs a column named name.': 'السطر الأول يجب أن يحتوي على عمود باسم name أو الاسم.',
    'Another import is running. Try again in a moment.': 'يجري استيراد آخر الآن. حاول بعد لحظات.',
    'Choose two different contacts.': 'اختر عميلين مختلفين.',
    'Unknown time zone.': 'المنطقة الزمنية غير معروفة.',
    'Some sent invoices are still unpaid in the old currency. Close them first.': 'توجد فواتير مرسلة لم تُدفع بالعملة القديمة. أغلقها أولًا.',
};
const PATTERNS: [RegExp, string][] = [
    [/^Not enough stock of (.+): (-?\d+) left, (\d+) ordered\.$/, 'المخزون لا يكفي من $1: المتاح $2 والمطلوب $3.'],
    [/^Only (-?\d+) in this warehouse\.$/, 'المتاح في هذا المستودع $1 فقط.'],
    [/^Only ([\d.]+) is left to pay\.$/, 'المتبقي للدفع $1 فقط.'],
    [/^Only (\d+) of (.+) are still expected\.$/, 'المنتظر من $2 هو $1 فقط.'],
    [/^Only (-?\d+) days of annual leave are left\.$/, 'المتبقي من الإجازة السنوية $1 يوم فقط.'],
    [/^The website answered with an error \((\d+)\)\.$/, 'الموقع رد بخطأ ($1).'],
    [/^Import at most ([\d,]+) lines at a time\.$/, 'استورد $1 سطر على الأكثر في المرة الواحدة.'],
];

/** What the API says when a value has the wrong size or kind, in words people use. */
const CHECKS: [RegExp, en: string, ar: string][] = [
    [/^Not found\.$/, 'This item no longer exists. It may have been deleted.', 'هذا العنصر لم يعد موجودًا، وربما حُذف.'],
    [/^Too big: expected string to have <=(\d+) characters$/, 'Write at most $1 characters.', 'اكتب $1 حرف على الأكثر.'],
    [/^Too small: expected number to be >0$/, 'Write a number above 0.', 'اكتب رقمًا أكبر من 0.'],
    [/^Too small: expected number to be >=(-?\d+)$/, 'Write $1 or more.', 'اكتب $1 أو أكثر.'],
    [/^Too big: expected number to be <=(-?\d+)$/, 'Write $1 or less.', 'اكتب $1 أو أقل.'],
    [/^Too big: expected array to have <=(\d+) items$/, 'Add at most $1.', 'أضف $1 على الأكثر.'],
    [/^Invalid input: expected int, .*$/, 'Write a whole number.', 'اكتب رقمًا صحيحًا بلا كسور.'],
    [/^Invalid input: expected number, .*$/, 'Write a number.', 'اكتب رقمًا.'],
    [/^Invalid input: expected string, received (null|undefined)$/, 'This field is required.', 'هذا الحقل مطلوب.'],
    [/^(Invalid|Too (big|small)).*$/, 'This value is not valid.', 'هذه القيمة غير صحيحة.'],
];

function localize(message: string, lang: Language): string {
    for (const [pattern, en, ar] of CHECKS) {
        const match = pattern.exec(message);
        if (match) return (lang === 'ar' ? ar : en).replace('$1', () => Number(match[1]).toLocaleString('en'));
    }
    if (lang !== 'ar') return message;
    if (AR[message]) return AR[message];
    for (const [pattern, text] of PATTERNS) if (pattern.test(message)) return message.replace(pattern, text);
    return message;
}

export function messageOf(error: unknown, lang: Language): string {
    const fallback = lang === 'ar' ? 'حدث خطأ. حاول مرة أخرى.' : 'Something went wrong. Please try again.';
    if (!axios.isAxiosError(error)) return fallback;
    if (!error.response) return lang === 'ar' ? 'تعذر الوصول إلى الخادم. تأكد من الاتصال ثم حاول مرة أخرى.' : 'The server could not be reached. Check your connection and try again.';
    const body = error.response?.data as { message?: string; errors?: Record<string, string[]> } | undefined;
    return localize(Object.values(body?.errors ?? {})[0]?.[0] ?? body?.message ?? '', lang) || fallback;
}

/** Messages by field. A nested field ("items.0.price") also counts for its first part. */
export function fieldErrors(error: unknown, lang: Language): Record<string, string> {
    if (!axios.isAxiosError(error)) return {};
    const errors = (error.response?.data as { errors?: Record<string, string[]> } | undefined)?.errors ?? {};
    return Object.fromEntries(Object.entries(errors).flatMap(([name, list]) => [[name.split('.')[0], localize(list[0], lang)], [name, localize(list[0], lang)]]));
}
