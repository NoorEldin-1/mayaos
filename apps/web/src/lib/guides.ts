import type { Option, Words } from '@/modules/kit';

export interface Guide {
    slug: string;
    group: string;
    title: Words;
    about: Words;
    parts: readonly { title: Words; lines: readonly Words[]; code?: string }[];
}

export const GROUPS: readonly Option[] = [
    ['start', ['Getting started', 'البداية']], ['sections', ['Sections', 'الأقسام']], ['connect', ['Integrations', 'التكاملات']], ['api', ['API', 'الواجهة البرمجية']], ['security', ['Security', 'الأمان']],
];

/** Every line describes something the program does today. {base} and {origin} become the address the reader is on. */
export const GUIDES: readonly Guide[] = [
    {
        slug: 'getting-started', group: 'start', title: ['Quickstart', 'البداية السريعة'], about: ['From a new account to the first answered customer.', 'من حساب جديد إلى أول رد على عميل.'],
        parts: [
            { title: ['Create the workspace', 'أنشئ مساحة العمل'], lines: [['Sign up with your email, then answer the questions about your business. They fill in the brand voice and the knowledge the AI works from.', 'سجّل ببريدك ثم أجب عن الأسئلة الخاصة بنشاطك. تملأ إجاباتك صوت العلامة والمعرفة التي يعتمد عليها الذكاء الاصطناعي.'], ['You can skip a question and come back to it later.', 'يمكنك تخطي أي سؤال والعودة إليه لاحقًا.']] },
            { title: ['Connect a channel', 'اربط قناة'], lines: [['Open Integrations and choose the channel. You approve the access on the page of the network itself.', 'افتح التكاملات واختر القناة. توافق على الصلاحيات من صفحة الشبكة نفسها.'], ['New messages appear in the Inbox a moment after they are sent.', 'تظهر الرسائل الجديدة في صندوق الرسائل بعد إرسالها بلحظات.']] },
            { title: ['Add what you sell', 'أضف ما تبيعه'], lines: [['Add products and services by hand, or import them from a CSV file. The AI quotes prices only from this list.', 'أضف المنتجات والخدمات يدويًا أو استوردها من ملف CSV. لا يذكر الذكاء الاصطناعي سعرًا إلا من هذه القائمة.']] },
            { title: ['Invite your team', 'ادعُ فريقك'], lines: [['Open Settings, then Team, and send an invitation with a role.', 'افتح الإعدادات ثم الفريق وأرسل دعوة مع تحديد الدور.']] },
        ],
    },
    {
        slug: 'workspaces', group: 'start', title: ['Workspaces and roles', 'مساحات العمل والأدوار'], about: ['Who sees what, and how to work for more than one business.', 'من يرى ماذا، وكيف تعمل لأكثر من نشاط.'],
        parts: [
            { title: ['One workspace for each business', 'مساحة لكل نشاط'], lines: [['Customers, messages, money and settings belong to one workspace and are never shown in another.', 'العملاء والرسائل والأموال والإعدادات تخص مساحة واحدة ولا تظهر في غيرها.'], ['Somebody in several workspaces changes between them from the menu at the top.', 'من يعمل في أكثر من مساحة ينتقل بينها من القائمة العلوية.']] },
            { title: ['Four roles', 'أربعة أدوار'], lines: [['An agent works with customers and daily records.', 'الموظف يتعامل مع العملاء والسجلات اليومية.'], ['A manager also approves leave and follows the team.', 'المدير المباشر يعتمد الإجازات أيضًا ويتابع الفريق.'], ['An admin reaches money, settings, channels and people.', 'المسؤول يصل إلى الأموال والإعدادات والقنوات والأشخاص.'], ['The owner has everything, and nobody can remove them.', 'المالك له كل شيء ولا يمكن لأحد إزالته.']] },
            { title: ['Closed sections', 'الأقسام المغلقة'], lines: [['A section can be outside your plan or switched off for the workspace. Its page then says why, and nothing in it is deleted.', 'قد يكون القسم خارج باقتك أو مغلقًا للمساحة. عندها توضح صفحته السبب، ولا يُحذف منه شيء.']] },
        ],
    },
    {
        slug: 'modules-omnichannel', group: 'sections', title: ['Inbox', 'صندوق الرسائل'], about: ['All conversations in one place, with an agent that helps.', 'كل المحادثات في مكان واحد مع وكيل يساعدك.'],
        parts: [
            { title: ['Answering', 'الرد'], lines: [['Choose a conversation, write, and send. The answer goes out through the channel the customer used.', 'اختر محادثة واكتب ثم أرسل. يخرج الرد من القناة نفسها التي استخدمها العميل.'], ['Meta allows a free answer only within 24 hours of the last message of the customer. After that WhatsApp needs an approved template.', 'تسمح Meta بالرد الحر خلال 24 ساعة فقط من آخر رسالة للعميل. بعدها يحتاج واتساب إلى قالب معتمد.']] },
            { title: ['The AI agent', 'الوكيل الذكي'], lines: [['It is off until an admin switches it on, and it can be stopped in a single conversation.', 'يكون متوقفًا حتى يشغله مسؤول، ويمكن إيقافه في محادثة واحدة.'], ['When it is not sure, the conversation waits for a person.', 'عندما لا يكون متأكدًا تنتظر المحادثة موظفًا.']] },
        ],
    },
    {
        slug: 'modules-sales', group: 'sections', title: ['Sales CRM', 'المبيعات وإدارة العملاء'], about: ['Leads, deals, quotes and the customer behind them.', 'العملاء المحتملون والصفقات والعروض والعميل نفسه.'],
        parts: [
            { title: ['From lead to deal', 'من عميل محتمل إلى صفقة'], lines: [['Add a lead or import a file, then turn it into a deal when it is serious.', 'أضف عميلًا محتملًا أو استورد ملفًا، ثم حوّله إلى صفقة عندما يصبح جادًا.'], ['Every deal has a stage, a value and a next step.', 'لكل صفقة مرحلة وقيمة وخطوة تالية.']] },
            { title: ['Quotes', 'عروض الأسعار'], lines: [['Send a quote as a link. The customer accepts it there, and it can become an invoice.', 'أرسل العرض كرابط. يوافق عليه العميل هناك ويمكن أن يصبح فاتورة.']] },
        ],
    },
    {
        slug: 'modules-products', group: 'sections', title: ['Products, stock and orders', 'المنتجات والمخزون والطلبات'], about: ['One list that the shop, the stock and the agent share.', 'قائمة واحدة يستخدمها المتجر والمخزون والوكيل.'],
        parts: [
            { title: ['Stock', 'المخزون'], lines: [['Every movement is written down: received, sold, moved between warehouses or corrected.', 'تُسجَّل كل حركة: استلام أو بيع أو نقل بين المخازن أو تصحيح.'], ['Set the lowest quantity to be told before an item runs out.', 'حدد أقل كمية ليصلك تنبيه قبل نفاد الصنف.']] },
            { title: ['Orders', 'الطلبات'], lines: [['An order holds its goods when it is confirmed, and gives them back when it is cancelled.', 'يحجز الطلب بضاعته عند تأكيده ويعيدها عند إلغائه.']] },
        ],
    },
    {
        slug: 'modules-finance', group: 'sections', title: ['Finance', 'المالية'], about: ['Invoices, payments, expenses and reminders.', 'الفواتير والمدفوعات والمصروفات والتذكيرات.'],
        parts: [
            { title: ['Invoices', 'الفواتير'], lines: [['An invoice gets its number when it is issued, and is then corrected with a credit note and not by deleting it.', 'تأخذ الفاتورة رقمها عند إصدارها، وتُصحَّح بعدها بإشعار دائن وليس بالحذف.'], ['Write down each payment to see what is still owed.', 'سجّل كل دفعة لتعرف المتبقي.']] },
            { title: ['Who sees it', 'من يراها'], lines: [['Only admins of the workspace reach the money.', 'مسؤولو المساحة فقط يصلون إلى الأموال.']] },
        ],
    },
    {
        slug: 'modules-automations', group: 'sections', title: ['Automations', 'الأتمتة'], about: ['Draw what should happen, and try it before it runs.', 'ارسم ما يجب أن يحدث وجرّبه قبل تشغيله.'],
        parts: [
            { title: ['Start, conditions, steps', 'بداية وشروط وخطوات'], lines: [['Choose what starts it, for example a new message, a date or another system. Then add conditions and steps.', 'اختر ما يبدؤها، مثل رسالة جديدة أو موعد أو نظام آخر. ثم أضف الشروط والخطوات.'], ['A trial run shows every step without sending anything.', 'يعرض التشغيل التجريبي كل خطوة دون إرسال أي شيء.']] },
            { title: ['Afterwards', 'بعد التشغيل'], lines: [['Every run keeps what each step did, and a failed one says why.', 'يحتفظ كل تشغيل بما فعلته كل خطوة، ويوضح الفاشل سببه.']] },
        ],
    },
    {
        slug: 'integrations-slack', group: 'connect', title: ['Connecting Slack', 'ربط Slack'], about: ['Send messages of your automations to a channel of your team.', 'أرسل رسائل الأتمتة إلى قناة فريقك.'],
        parts: [
            { title: ['Connect', 'الربط'], lines: [['In Slack, create an incoming webhook for the channel and copy its address.', 'أنشئ في Slack رابط Incoming Webhook للقناة وانسخ عنوانه.'], ['Open Integrations, then Apps, choose Slack and paste the address. It is kept encrypted.', 'افتح التكاملات ثم التطبيقات واختر Slack والصق العنوان. يُحفظ العنوان مشفرًا.']] },
            { title: ['Use it', 'الاستخدام'], lines: [['Add the Slack step to an automation and write the message.', 'أضف خطوة Slack إلى أتمتة واكتب الرسالة.']] },
        ],
    },
    {
        slug: 'api-authentication', group: 'api', title: ['API keys', 'مفاتيح الواجهة البرمجية'], about: ['Let another program in, with only what it needs.', 'اسمح لبرنامج آخر بالدخول بما يحتاجه فقط.'],
        parts: [
            { title: ['Make a key', 'أنشئ مفتاحًا'], lines: [['Open Settings, then API tokens. Admins only. The key is shown once, so keep it in a safe place.', 'افتح الإعدادات ثم رموز API، وهي للمسؤولين فقط. يظهر المفتاح مرة واحدة فاحفظه في مكان آمن.'], ['A key opens one workspace and does what its owner may do there, never more.', 'يفتح المفتاح مساحة واحدة ويفعل ما يُسمح به لصاحبه فيها، وليس أكثر.'], ['Give it a last day and a limit for each minute when you can.', 'حدد له تاريخ انتهاء وحدًا لكل دقيقة كلما أمكن.']] },
            { title: ['Send it', 'أرسله'], lines: [['Every request carries the key in the Authorization header.', 'يحمل كل طلب المفتاح في ترويسة Authorization.']], code: 'curl {base}/me \\\n  -H "Authorization: Bearer YOUR_KEY" \\\n  -H "Accept: application/json"' },
        ],
    },
    {
        slug: 'api-actions', group: 'api', title: ['Running actions', 'تشغيل العمليات'], about: ['One address for each section, with the actions written in the reference.', 'عنوان واحد لكل قسم، والعمليات مكتوبة في المرجع.'],
        parts: [
            { title: ['Find what is open', 'اعرف المتاح'], lines: [['GET /engines lists the sections of this workspace and their actions.', 'يعرض GET /engines أقسام هذه المساحة وعملياتها.']] },
            { title: ['Run one', 'شغّل عملية'], lines: [['Send the name of the action and its input. The answer is the same one the screens get.', 'أرسل اسم العملية ومدخلاتها. الرد هو نفسه الذي تستخدمه الشاشات.']], code: 'curl -X POST {base}/sales/run \\\n  -H "Authorization: Bearer YOUR_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"action": "list_customers", "input": {"q": "mona"}}\'' },
            { title: ['Reading and writing', 'القراءة والكتابة'], lines: [['A key with "read" runs only the actions marked as reading. "write" runs all of them.', 'المفتاح بصلاحية read يشغّل عمليات القراءة فقط، وصلاحية write تشغّلها كلها.'], ['Every refusal has a reason_code, for example MODULE_DISABLED or INSUFFICIENT_ABILITY.', 'يحمل كل رفض رمز سبب reason_code، مثل MODULE_DISABLED أو INSUFFICIENT_ABILITY.']] },
        ],
    },
    {
        slug: 'api-webhooks', group: 'api', title: ['Webhooks', 'Webhooks'], about: ['Start an automation from another system.', 'ابدأ أتمتة من نظام آخر.'],
        parts: [
            { title: ['Get the address', 'احصل على العنوان'], lines: [['Create an automation that starts when another system calls, and copy its address. Whoever knows the address can start it, so keep it secret.', 'أنشئ أتمتة تبدأ عندما يتصل نظام آخر وانسخ عنوانها. من يعرف العنوان يستطيع تشغيلها، فاجعله سريًا.'], ['Ask for a signature to accept only requests signed with your secret.', 'اطلب التوقيع لقبول الطلبات الموقعة بمفتاحك السري فقط.']] },
            { title: ['Call it', 'اتصل به'], lines: [['Send JSON. Its fields can be used in every step. An address takes 600 calls in an hour.', 'أرسل JSON. يمكن استخدام حقوله في كل خطوة. يقبل العنوان 600 اتصال في الساعة.']], code: 'curl -X POST {origin}/api/webhooks/automation/YOUR_ADDRESS \\\n  -H "Content-Type: application/json" \\\n  -H "X-Signature-256: sha256=HMAC_OF_THE_BODY" \\\n  -d \'{"order": 1042, "name": "Mona"}\'' },
        ],
    },
    {
        slug: 'api-rate-limits', group: 'api', title: ['Rate limits', 'حدود الطلبات'], about: ['How much a workspace may ask for in a minute.', 'كم طلبًا يمكن للمساحة إرساله في الدقيقة.'],
        parts: [
            { title: ['The limit', 'الحد'], lines: [['All keys of a workspace share 120 requests in a minute. A key can have a lower limit of its own.', 'تتشارك مفاتيح المساحة 120 طلبًا في الدقيقة، ويمكن أن يكون للمفتاح حد أقل خاص به.'], ['Above it the answer is 429, and the Retry-After header says how many seconds to wait.', 'بعده يكون الرد 429 وتحدد ترويسة Retry-After عدد ثواني الانتظار.']] },
            { title: ['AI', 'الذكاء الاصطناعي'], lines: [['Actions that use AI also count against the AI allowance of your plan.', 'العمليات التي تستخدم الذكاء الاصطناعي تُحسب أيضًا من رصيد باقتك.']] },
        ],
    },
    {
        slug: 'security-sign-in', group: 'security', title: ['Protecting your account', 'حماية حسابك'], about: ['Two-step sign-in, devices and passwords.', 'الدخول بخطوتين والأجهزة وكلمات المرور.'],
        parts: [
            { title: ['Two steps', 'خطوتان'], lines: [['Open Profile, then Security, and add an authenticator app. Keep the recovery codes away from your phone.', 'افتح الملف الشخصي ثم الأمان وأضف تطبيق المصادقة. احفظ رموز الاسترداد بعيدًا عن هاتفك.']] },
            { title: ['Devices', 'الأجهزة'], lines: [['The same page lists where you are signed in. Sign out what you do not know, and change the password.', 'تعرض الصفحة نفسها أماكن تسجيل دخولك. سجّل خروج ما لا تعرفه وغيّر كلمة المرور.']] },
        ],
    },
    {
        slug: 'security-audit-logs', group: 'security', title: ['Activity log', 'سجل النشاط'], about: ['Who changed what in your workspace.', 'من غيّر ماذا في مساحتك.'],
        parts: [
            { title: ['What is written', 'ما يُسجَّل'], lines: [['Changes to records are kept with the person and the time, also when the agent or a key made them.', 'تُحفظ التغييرات على السجلات مع الشخص والوقت، حتى لو نفذها الوكيل أو مفتاح.']] },
            { title: ['Where to look', 'أين تجده'], lines: [['Open Operations Hub. You see only what your role may see.', 'افتح مركز العمليات. ترى فقط ما يسمح به دورك.']] },
        ],
    },
];
