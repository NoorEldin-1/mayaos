import type { Words } from '../kit';

export interface Choice {
    value: string;
    label: Words;
    hint?: Words;
}
export interface Question {
    id: string;
    label: Words;
    type: 'text' | 'url' | 'textarea' | 'yes_no' | 'single_select' | 'multi_select' | 'scale' | 'color_picker' | 'multi_field' | 'contacts';
    required?: boolean;
    options?: Choice[];
    fields?: { key: string; label: Words; type: string; options?: Choice[]; placeholder?: string }[];
    max?: number;
    placeholder?: Words;
    hint?: Words;
    /** Takes the whole line. */
    wide?: boolean;
    /** The AI can write it better. */
    enhance?: boolean;
    scale?: { min: number; max: number; left?: Words; right?: Words };
    axis?: string;
}
export type Answers = Record<string, unknown>;

const c = (value: string, en: string, ar: string, hintEn?: string, hintAr?: string): Choice => ({ value, label: [en, ar], ...(hintEn ? { hint: [hintEn, hintAr ?? hintEn] as const } : {}) });
/** The values are kept in the database and read by the API, so only the words may change. */
const same = (...names: string[]): Choice[] => names.map((n) => c(n.toLowerCase(), n, n));

const INDUSTRIES = [
    c('restaurant_fnb', 'Restaurants, food and drinks', 'مطاعم وأغذية ومشروبات'), c('saas_software', 'Software', 'برمجيات'), c('ecommerce_retail', 'Online shop or retail', 'متجر إلكتروني أو تجزئة'), c('healthcare', 'Healthcare', 'رعاية صحية'),
    c('legal', 'Law', 'محاماة وقانون'), c('finance', 'Finance and banking', 'تمويل ومصارف'), c('real_estate', 'Real estate', 'عقارات'), c('logistics', 'Shipping and logistics', 'شحن ولوجستيات'), c('consulting', 'Consulting', 'استشارات'),
    c('fitness', 'Fitness and wellness', 'لياقة وعافية'), c('fashion', 'Fashion', 'أزياء'), c('automotive', 'Cars', 'سيارات'), c('travel', 'Travel and hospitality', 'سفر وضيافة'), c('education', 'Education', 'تعليم'),
    c('media', 'Media and content', 'إعلام ومحتوى'), c('manufacturing', 'Manufacturing', 'تصنيع'), c('nonprofit', 'Non-profit', 'منظمة غير ربحية'), c('government', 'Government', 'قطاع حكومي'), c('other', 'Other', 'أخرى'),
];
const COUNTRIES = ([
    ['Saudi Arabia', 'السعودية'], ['United Arab Emirates', 'الإمارات'], ['Qatar', 'قطر'], ['Kuwait', 'الكويت'], ['Bahrain', 'البحرين'], ['Oman', 'عُمان'], ['Egypt', 'مصر'], ['Jordan', 'الأردن'], ['Lebanon', 'لبنان'], ['Iraq', 'العراق'],
    ['Morocco', 'المغرب'], ['Tunisia', 'تونس'], ['Algeria', 'الجزائر'], ['United States', 'الولايات المتحدة'], ['United Kingdom', 'المملكة المتحدة'], ['Canada', 'كندا'], ['Germany', 'ألمانيا'], ['France', 'فرنسا'], ['Spain', 'إسبانيا'],
    ['Italy', 'إيطاليا'], ['Netherlands', 'هولندا'], ['Sweden', 'السويد'], ['Turkey', 'تركيا'], ['India', 'الهند'], ['Pakistan', 'باكستان'], ['Indonesia', 'إندونيسيا'], ['Malaysia', 'ماليزيا'], ['Singapore', 'سنغافورة'],
    ['Australia', 'أستراليا'], ['Brazil', 'البرازيل'], ['Other', 'أخرى'],
] as const).map(([en, ar]) => c(en, en, ar));
const LANGUAGES = ([['Arabic', 'العربية'], ['English', 'الإنجليزية'], ['French', 'الفرنسية'], ['Spanish', 'الإسبانية'], ['German', 'الألمانية'], ['Turkish', 'التركية'], ['Urdu', 'الأردية'], ['Hindi', 'الهندية']] as const).map(([en, ar]) => c(en, en, ar));
const MODULES = [
    c('ai-marketing', 'Marketing', 'التسويق', 'Write content and schedule posts', 'كتابة المحتوى وجدولة المنشورات'), c('ai-support-engine', 'Support', 'الدعم', 'Answer customers and follow their tickets', 'الرد على العملاء ومتابعة تذاكرهم'),
    c('ai-sales', 'Sales', 'المبيعات', 'Contacts, deals and follow-up', 'العملاء والصفقات والمتابعة'), c('ai-finance', 'Finance', 'المالية', 'Invoices and payments', 'الفواتير والمدفوعات'),
    c('ai-collections', 'Collections', 'التحصيل', 'Late payments', 'المدفوعات المتأخرة'), c('ai-hr', 'HR and team', 'الموارد البشرية', 'People, leave and tasks', 'الموظفون والإجازات والمهام'),
];

const IDENTITY: Question[] = [
    { id: 'name', label: ['Brand name', 'اسم العلامة التجارية'], type: 'text', required: true, placeholder: ['e.g. Northwind Traders', 'مثال: محمصة الركن'] },
    { id: 'industry', label: ['Industry', 'المجال'], type: 'single_select', required: true, options: INDUSTRIES },
    { id: 'region', label: ['Country', 'الدولة'], type: 'single_select', required: true, options: COUNTRIES },
    { id: 'city', label: ['City', 'المدينة'], type: 'text', placeholder: ['e.g. Dubai', 'مثال: دبي'] },
    { id: 'website', label: ['Website', 'الموقع الإلكتروني'], type: 'url', placeholder: ['https://…', 'https://…'] },
    { id: 'company_size', label: ['Team size', 'حجم الفريق'], type: 'single_select', required: true, options: [c('1-5', '1–5', '1–5'), c('6-20', '6–20', '6–20'), c('21-50', '21–50', '21–50'), c('50+', 'More than 50', 'أكثر من 50')] },
    { id: 'company_age', label: ['Company age', 'عمر الشركة'], type: 'single_select', required: true, options: [c('Startup', 'New', 'ناشئة', 'Less than 2 years', 'أقل من سنتين'), c('Growing', 'Growing', 'في مرحلة نمو', '2 to 5 years', 'من سنتين إلى 5 سنوات'), c('Established', 'Established', 'راسخة', 'More than 5 years', 'أكثر من 5 سنوات')] },
    { id: 'business_model', label: ['Where do you sell?', 'أين تبيع؟'], type: 'single_select', required: true, options: [c('Online Only', 'Online only', 'عبر الإنترنت فقط'), c('Physical Only', 'In person only', 'حضوريًا فقط'), c('Hybrid', 'Both', 'الاثنان معًا')] },
    { id: 'has_branches', label: ['Do you have more than one branch?', 'هل لديك أكثر من فرع؟'], type: 'yes_no', required: true },
    { id: 'working_languages', label: ['Languages you work in', 'اللغات التي تعمل بها'], type: 'multi_select', required: true, options: LANGUAGES, hint: ['The first one you pick becomes the main language of your content.', 'أول لغة تختارها تصبح اللغة الأساسية لمحتواك.'], wide: true },
];
const CONTEXT: Question[] = [
    { id: 'business_type', label: ['Who do you sell to?', 'لمن تبيع؟'], type: 'single_select', required: true, options: [c('B2B', 'Companies', 'شركات'), c('B2C', 'People', 'أفراد'), c('B2B2C', 'Both', 'الاثنان معًا')] },
    { id: 'price_range', label: ['Price range', 'الفئة السعرية'], type: 'single_select', required: true, options: [c('Budget', 'Low', 'اقتصادية'), c('Mid-range', 'Medium', 'متوسطة'), c('Premium', 'High', 'مرتفعة'), c('Luxury', 'Luxury', 'فاخرة')] },
    { id: 'target_market', label: ['Who is your ideal customer?', 'من هو عميلك المثالي؟'], type: 'textarea', required: true, placeholder: ['The people or companies you serve best…', 'الأشخاص أو الشركات الذين تخدمهم أفضل من غيرك…'], wide: true },
    { id: 'core_problem_solved', label: ['What problem do you solve for them?', 'ما المشكلة التي تحلها لهم؟'], type: 'textarea', required: true, placeholder: ['The worry you take away…', 'العبء الذي تزيله عنهم…'], wide: true },
    { id: 'products_services', label: ['Your main products or services', 'أهم منتجاتك أو خدماتك'], type: 'textarea', required: true, placeholder: ['What you sell…', 'اكتب ما تبيعه…'], wide: true },
    { id: 'differentiator', label: ['What sets you apart?', 'ما الذي يميزك؟'], type: 'textarea', required: true, placeholder: ['What you do better or differently…', 'ما تفعله أفضل أو بشكل مختلف…'], wide: true },
    { id: 'acquisition_channels', label: ['How do new customers find you?', 'كيف يصل إليك العملاء الجدد؟'], type: 'multi_select', required: true, wide: true, options: [c('social', 'Social media', 'مواقع التواصل'), c('referral', 'Referrals', 'ترشيح من عملاء'), c('search', 'Search', 'محركات البحث'), c('ads', 'Paid ads', 'إعلانات مدفوعة'), c('events', 'Events', 'الفعاليات'), c('word_of_mouth', 'Word of mouth', 'كلام الناس')] },
    { id: 'main_challenge', label: ['Your biggest challenge now', 'أكبر تحدٍّ أمامك الآن'], type: 'single_select', required: true, options: [c('acquisition', 'Finding customers', 'الوصول إلى عملاء'), c('retention', 'Keeping customers', 'الحفاظ على العملاء'), c('competition', 'Competition', 'المنافسة'), c('operations', 'Running the daily work', 'إدارة العمل اليومي'), c('awareness', 'Being known', 'أن يعرفنا الناس')] },
    { id: 'maya_primary_goal', label: ['Your main goal with MayaOS', 'هدفك الأول من MayaOS'], type: 'single_select', required: true, options: [c('increase_sales', 'Sell more', 'زيادة المبيعات'), c('improve_service', 'Serve customers better', 'خدمة العملاء بشكل أفضل'), c('automate_operations', 'Automate the work', 'أتمتة العمل'), c('grow_audience', 'Reach more people', 'الوصول إلى جمهور أكبر'), c('analyze_data', 'Understand the numbers', 'فهم الأرقام')] },
    { id: 'active_channels', label: ['Channels you use today', 'القنوات التي تستخدمها اليوم'], type: 'multi_select', required: true, wide: true, options: [...same('Instagram', 'Facebook', 'LinkedIn', 'WhatsApp'), c('email', 'Email', 'البريد الإلكتروني'), ...same('TikTok', 'X')] },
];
const GOVERNANCE: Question[] = [
    { id: 'content_approval_flow', label: ['Who approves content before it is published?', 'من يوافق على المحتوى قبل نشره؟'], type: 'single_select', required: true, options: [c('owner_only', 'The owner', 'صاحب العمل'), c('designated_reviewer', 'One person we choose', 'شخص نختاره'), c('team_vote', 'The team together', 'الفريق معًا'), c('no_review', 'Nobody', 'لا أحد')] },
    { id: 'auto_reply_enabled', label: ['Should the AI answer customers by itself?', 'هل يرد الذكاء الاصطناعي على العملاء بنفسه؟'], type: 'single_select', required: true, hint: ['This describes your policy. Nothing is sent until you switch the agent on in the inbox.', 'هذا وصف لسياستك فقط. لن يُرسل شيء حتى تشغّل الوكيل من صندوق الوارد.'], options: [c('yes_always', 'Yes, always', 'نعم، دائمًا'), c('yes_business_hours', 'In working hours only', 'في ساعات العمل فقط'), c('yes_simple_queries', 'Simple questions only', 'للأسئلة البسيطة فقط'), c('no', 'No, the team answers', 'لا، الفريق يرد')] },
    { id: 'auto_approval', label: ['What may the AI do without asking?', 'ما الذي يمكن للذكاء الاصطناعي فعله دون سؤال؟'], type: 'multi_select', wide: true, options: [c('auto_reply', 'Answer customers', 'الرد على العملاء'), c('create_ticket', 'Open support tickets', 'فتح تذاكر الدعم'), c('create_lead', 'Record new leads', 'تسجيل العملاء المحتملين'), c('send_invoice', 'Send invoices', 'إرسال الفواتير'), c('send_reminder', 'Send reminders', 'إرسال التذكيرات'), c('schedule_post', 'Schedule posts', 'جدولة المنشورات')] },
    { id: 'require_human_approval', label: ['What always needs a person to approve?', 'ما الذي يحتاج دائمًا إلى موافقة شخص؟'], type: 'multi_select', wide: true, options: [c('publishing_posts', 'Publishing content', 'نشر المحتوى'), c('invoicing', 'Issuing invoices', 'إصدار الفواتير'), c('employee_changes', 'Changes to employees', 'تغييرات الموظفين'), c('large_proposals', 'Large offers', 'العروض الكبيرة'), c('refunds_or_discounts', 'Refunds and discounts', 'رد المبالغ والخصومات'), c('external_communications', 'Official letters', 'المراسلات الرسمية')] },
    { id: 'governance_text', label: ['Rules the AI must follow', 'قواعد يلتزم بها الذكاء الاصطناعي'], type: 'textarea', enhance: true, wide: true, placeholder: ['e.g. never promise a delivery date…', 'مثال: لا تَعِد بموعد تسليم…'], hint: ['Write it in plain words. “Improve” makes it more precise.', 'اكتبها بكلامك العادي. زر «تحسين» يجعلها أدق.'] },
];
const GOALS: Question[] = [
    { id: 'goals', label: ['Your main goals for the next 6 months', 'أهم أهدافك في الستة أشهر القادمة'], type: 'multi_select', required: true, max: 3, wide: true, hint: ['Choose up to 3.', 'اختر 3 على الأكثر.'], options: [c('grow_social_audience', 'Grow our audience', 'زيادة الجمهور'), c('increase_sales', 'Sell more', 'زيادة المبيعات'), c('improve_customer_retention', 'Keep more customers', 'الحفاظ على العملاء'), c('automate_support', 'Automate support', 'أتمتة الدعم'), c('collect_overdue_payments', 'Collect late payments', 'تحصيل المتأخرات'), c('hire_and_onboard_team', 'Hire and train a team', 'توظيف الفريق وتدريبه'), c('streamline_operations', 'Simplify the work', 'تبسيط العمل'), c('enter_new_market', 'Enter a new market', 'دخول سوق جديد')] },
    { id: 'kpis', label: ['Numbers you follow today', 'الأرقام التي تتابعها اليوم'], type: 'multi_select', required: true, wide: true, options: [c('revenue_monthly', 'Monthly income', 'الدخل الشهري'), c('customer_acquisition_cost', 'Cost of a new customer', 'تكلفة العميل الجديد'), c('churn_rate', 'Customers who leave', 'العملاء الذين يغادرون'), c('response_time', 'Response time', 'سرعة الرد'), c('social_engagement', 'Engagement', 'التفاعل'), c('collection_rate', 'Payments collected', 'نسبة التحصيل'), c('employee_satisfaction', 'Employee satisfaction', 'رضا الموظفين')] },
    { id: 'growth_target', label: ['A number you want to reach', 'رقم تريد الوصول إليه'], type: 'text', wide: true, placeholder: ['e.g. 10,000 followers', 'مثال: 10 آلاف متابع'] },
    { id: 'ideal_customer', label: ['The customer you want more of', 'العميل الذي تريد المزيد منه'], type: 'textarea', wide: true },
];
const BUDGET: Question[] = [
    { id: 'budget_monthly', label: ['Monthly budget for online marketing', 'ميزانية التسويق الرقمي الشهرية'], type: 'single_select', options: [c('under_500', 'Under $500', 'أقل من 500 دولار'), c('500_2000', '$500 – $2,000', '500 – 2,000 دولار'), c('2000_5000', '$2,000 – $5,000', '2,000 – 5,000 دولار'), c('5000_plus', 'More than $5,000', 'أكثر من 5,000 دولار'), c('prefer_not_to_say', 'I prefer not to say', 'أفضل عدم الإجابة')] },
    { id: 'has_agency', label: ['Do you work with an agency?', 'هل تعمل مع وكالة؟'], type: 'yes_no' },
    { id: 'paid_channels', label: ['Where do you pay for ads?', 'أين تدفع مقابل الإعلانات؟'], type: 'multi_select', wide: true, options: [...(['Meta', 'Google', 'TikTok', 'LinkedIn', 'Snapchat'] as const).map((n) => c(`${n.toLowerCase()}_ads`, n, n)), c('none', 'Nowhere', 'لا شيء')] },
];
const DATA: Question[] = [
    { id: 'has_existing_customers', label: ['Do you have customers to bring in?', 'هل لديك عملاء تريد إدخالهم؟'], type: 'yes_no' },
    { id: 'customers_csv', label: ['Customer list', 'قائمة العملاء'], type: 'contacts', hint: ['A CSV file with the columns name, company, email, phone, notes. They are added to Sales right away.', 'ملف CSV بالأعمدة: الاسم، الشركة، البريد، الهاتف، ملاحظات. يُضافون إلى المبيعات مباشرة.'] },
    { id: 'external_crm', label: ['Do you use another CRM?', 'هل تستخدم نظام CRM آخر؟'], type: 'single_select', options: [c('none', 'None', 'لا'), ...same('HubSpot', 'Salesforce', 'Zoho', 'Pipedrive'), c('other', 'Other', 'آخر')] },
    { id: 'google_analytics', label: ['Do you use Google Analytics?', 'هل تستخدم Google Analytics؟'], type: 'yes_no' },
    { id: 'meta_pixel', label: ['Do you use Meta Pixel?', 'هل تستخدم Meta Pixel؟'], type: 'yes_no' },
];
const SECTIONS: Question[] = [
    { id: 'modules', label: ['Which sections do you want to use?', 'أي الأقسام تريد استخدامها؟'], type: 'multi_select', required: true, options: MODULES, wide: true, hint: ['All sections stay open. This tells the AI where to help first.', 'كل الأقسام تبقى مفتوحة. هذا يوضح للذكاء الاصطناعي أين يساعدك أولًا.'] },
    { id: 'priority_module', label: ['Which one comes first?', 'أيها يأتي أولًا؟'], type: 'single_select', required: true, options: MODULES, wide: true },
];

export interface Scene {
    id: 'identity' | 'context' | 'persona' | 'governance' | 'goals' | 'budget' | 'data' | 'modules' | 'knowledge' | 'launch';
    title: Words;
    sub: Words;
    questions?: Question[];
    /** The name the AI knows this step by. */
    known?: string;
    tip?: Words;
    optional?: boolean;
}
export const SCENES: readonly Scene[] = [
    { id: 'identity', known: 'Business Identity', questions: IDENTITY, title: ['Your business', 'نشاطك'], sub: ['A few facts, so that the AI knows who it works for.', 'بعض المعلومات ليعرف الذكاء الاصطناعي لمن يعمل.'], tip: ['Use the name your customers know. It appears in what the AI writes.', 'اكتب الاسم الذي يعرفه عملاؤك، فهو يظهر فيما يكتبه الذكاء الاصطناعي.'] },
    { id: 'context', known: 'Market & Team', questions: CONTEXT, title: ['What you sell, and to whom', 'ماذا تبيع ولمن'], sub: ['The more exact you are, the more the AI sounds like you.', 'كلما كنت أدق، كان كلام الذكاء الاصطناعي أقرب إليك.'], tip: ['General answers give general texts. Name real products and real people.', 'الإجابات العامة تعطي نصوصًا عامة. اذكر منتجات حقيقية وأشخاصًا حقيقيين.'] },
    { id: 'persona', known: 'AI Persona', title: ['How the AI speaks for you', 'كيف يتحدث الذكاء الاصطناعي باسمك'], sub: ['Questions chosen from your answers so far.', 'أسئلة مختارة بناءً على إجاباتك حتى الآن.'], tip: ['You can change all of this later.', 'يمكنك تغيير كل هذا لاحقًا.'] },
    { id: 'governance', known: 'Governance Protocols', questions: GOVERNANCE, title: ['Rules and approval', 'القواعد والموافقات'], sub: ['What the AI may do alone, and what needs a person.', 'ما يفعله الذكاء الاصطناعي وحده، وما يحتاج إلى شخص.'], tip: ['When in doubt, ask for approval. You can loosen it later.', 'إذا ترددت فاطلب الموافقة، ويمكنك تخفيف القواعد لاحقًا.'] },
    { id: 'goals', known: 'Goals & KPIs', questions: GOALS, title: ['Your goals', 'أهدافك'], sub: ['What you want to reach, and the numbers that show it.', 'ما تريد الوصول إليه والأرقام التي توضحه.'], tip: ['A few goals that matter are better than many.', 'أهداف قليلة ومهمة أفضل من أهداف كثيرة.'] },
    { id: 'budget', known: 'Budget & Pacing', questions: BUDGET, optional: true, title: ['Budget', 'الميزانية'], sub: ['Nothing is spent because of these answers.', 'لا يُنفق شيء بسبب هذه الإجابات.'] },
    { id: 'data', known: 'Data Orchestration', questions: DATA, optional: true, title: ['What you already have', 'ما لديك بالفعل'], sub: ['Bring in your customers now, or later from Sales.', 'أدخل عملاءك الآن، أو لاحقًا من قسم المبيعات.'] },
    { id: 'modules', known: 'Modules Selection', questions: SECTIONS, title: ['Where to begin', 'من أين تبدأ'], sub: ['The sections that matter most to you.', 'الأقسام الأهم بالنسبة لك.'], tip: ['Begin with one or two.', 'ابدأ بقسم أو اثنين.'] },
    { id: 'knowledge', optional: true, title: ['Your documents', 'مستنداتك'], sub: ['The AI answers from them instead of guessing.', 'يجيب منها الذكاء الاصطناعي بدلًا من التخمين.'], tip: ['Price lists and common questions help most.', 'قوائم الأسعار والأسئلة الشائعة هي الأكثر فائدة.'] },
    { id: 'launch', title: ['Ready', 'كل شيء جاهز'], sub: ['Here is what was prepared for you.', 'هذا ما تم تجهيزه لك.'] },
];
export const AXES: Record<string, Words> = {
    visual: ['Visuals', 'الشكل'], voice: ['Voice', 'النبرة'], content: ['Content', 'المحتوى'], support: ['Support', 'الدعم'], sales: ['Sales', 'المبيعات'], operations: ['Operations', 'العمليات'], finance: ['Finance', 'المالية'],
    compliance: ['Rules', 'الضوابط'], carousel: ['Carousels', 'المنشورات المتتابعة'],
};
export const questionsOf = (id: Scene['id']): Question[] => SCENES.find((s) => s.id === id)?.questions ?? [];
export const moduleName = (value: string): Words => MODULES.find((m) => m.value === value)?.label ?? [value, value];

/* ── Answers ──────────────────────────────────────────────────────────── */

export function isAnswered(q: Question, value: unknown): boolean {
    if (value === undefined || value === null) return false;
    if (q.type === 'multi_select') return Array.isArray(value) && value.length > 0;
    if (q.type === 'yes_no') return typeof value === 'boolean';
    if (q.type === 'scale') return typeof value === 'number';
    if (q.type === 'color_picker') return Boolean((value as { primary?: string }).primary);
    if (q.type === 'multi_field') {
        const all = Object.values(value as object);
        return all.length > 0 && all.every((v) => (Array.isArray(v) ? v.length > 0 : Boolean(v)));
    }
    return typeof value === 'string' && value.trim() !== '';
}
export const missing = (questions: Question[], answers: Answers): Question[] => questions.filter((q) => q.required && !isAnswered(q, answers[q.id]));
export const only = (questions: Question[], answers: Answers): Answers => Object.fromEntries(questions.filter((q) => answers[q.id] !== undefined).map((q) => [q.id, answers[q.id]]));

type Raw = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const choices = (options?: Raw[]): Choice[] | undefined => options?.map((o) => ({ value: o.value, label: [o.label, o.label_ar ?? o.label], ...(o.hint ? { hint: [o.hint, o.hint_ar ?? o.hint] as const } : {}) }));
/** A choice without choices could never be answered, so it becomes a text. */
export function fromBank(q: Raw): Question {
    const options = choices(q.options);
    const fields = q.fields?.map((f: Raw) => ({ key: f.key, label: [f.label, f.label_ar ?? f.label] as const, type: f.type, placeholder: f.placeholder, options: choices(f.options) }));
    const known = ['single_select', 'multi_select', 'text', 'scale', 'color_picker', 'multi_field'].includes(q.type);
    const empty = (q.type.endsWith('_select') && !options?.length) || (q.type === 'multi_field' && !fields?.length);
    return {
        id: q.id, label: [q.question, q.question_ar ?? q.question], type: known && !empty ? q.type : 'text', required: Boolean(q.required), axis: q.axis, options, fields, max: q.maxSelect, wide: true,
        ...(q.placeholder ? { placeholder: [q.placeholder, q.placeholder_ar ?? q.placeholder] as const } : {}),
        ...(q.type === 'scale' ? { scale: { min: q.scale_min ?? 1, max: q.scale_max ?? 10, left: [q.scale_left ?? '', q.scale_left_ar ?? ''] as const, right: [q.scale_right ?? '', q.scale_right_ar ?? ''] as const } } : {}),
    };
}

/* ── What the AI suggests, in the words of the wizard ─────────────────── */

const GOAL_OF: Record<string, string> = { revenue: 'increase_sales', efficiency: 'streamline_operations', costs: 'streamline_operations', team: 'hire_and_onboard_team', automate: 'automate_support', product: 'grow_social_audience' };
const MODULE_OF: Record<string, string> = { support: 'ai-support-engine' };
const offered = (scene: Scene['id'], id: string, values: string[]): string[] => [...new Set(values)].filter((v) => questionsOf(scene).find((q) => q.id === id)?.options?.some((o) => o.value === v));
export function suggested(scene: 'goals' | 'modules', answer: { suggested_goals?: string[]; suggested_kpis?: string[]; suggested_modules?: string[]; suggested_target_market?: string }): Answers {
    if (scene === 'modules') {
        const modules = offered('modules', 'modules', (answer.suggested_modules ?? []).map((m) => MODULE_OF[m] ?? `ai-${m}`));
        return modules.length ? { modules, priority_module: modules[0] } : {};
    }
    const goals = offered('goals', 'goals', (answer.suggested_goals ?? []).map((g) => GOAL_OF[g] ?? g)).slice(0, 3);
    const kpis = offered('goals', 'kpis', answer.suggested_kpis ?? []);
    return { ...(goals.length ? { goals } : {}), ...(kpis.length ? { kpis } : {}), ...(answer.suggested_target_market ? { ideal_customer: answer.suggested_target_market } : {}) };
}
