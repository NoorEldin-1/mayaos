type Words = [en: string, ar: string];
export interface ConnectorField {
  name: string;
  label: Words;
  placeholder?: string;
  /** Not a secret, so it may be seen while it is typed. */
  open?: true;
}
export interface Connector {
  name: string;
  about: Words;
  fields: ConnectorField[];
  /** Where a person gets what the form asks for. */
  help: string;
  /** Can also be connected by signing in on its own site. */
  login?: true;
}

const token = (placeholder?: string, label: Words = ["Access token", "رمز الوصول"]): ConnectorField[] => [{ name: "api_token", label, placeholder }];
const hook = (placeholder: string): ConnectorField[] => [{ name: "webhook_url", label: ["Webhook address", "رابط Webhook"], placeholder }];

const secret = (name: string, en: string, ar: string, placeholder?: string): ConnectorField => ({ name, label: [en, ar], placeholder });
const open = (name: string, en: string, ar: string, placeholder?: string): ConnectorField => ({ ...secret(name, en, ar, placeholder), open: true });

/** What the inbox, the meetings and the customers work with. Their connections have sections of their own. */
export const SERVICES: Record<string, Connector> = {
  google: { name: "Google", about: ["Your Gmail in the inbox, your calendar and the recordings of Meet", "بريد Gmail في صندوق الوارد، وتقويمك وتسجيلات Meet"], fields: [], help: "", login: true },
  outlook: { name: "Outlook", about: ["Read and answer your email in the inbox", "قراءة بريدك والرد عليه من صندوق الوارد"], fields: [], help: "", login: true },
  sendgrid: { name: "SendGrid", about: ["Send emails from your own address", "إرسال البريد من عنوانك"], fields: [secret("api_key", "API key", "مفتاح API", "SG.…"), open("from_address", "Sender address", "عنوان المُرسِل", "hello@company.com")], help: "https://app.sendgrid.com/settings/api_keys" },
  zoom: { name: "Zoom", about: ["Your meetings, their recordings and their summaries", "اجتماعاتك وتسجيلاتها وملخصاتها"], fields: [], help: "", login: true },
  zoho: { name: "Zoho CRM", about: ["Keeps your customers and leads the same on both sides", "توحيد عملائك والعملاء المحتملين على الجانبين"], fields: [], help: "", login: true },
  telegram: { name: "Telegram", about: ["Answer whoever writes to your bot from the inbox", "الرد من صندوق الوارد على من يراسل البوت"], fields: [secret("bot_token", "Bot token", "رمز البوت", "123456:ABC…")], help: "https://core.telegram.org/bots/tutorial#obtain-your-bot-token" },
  twilio_sms: { name: "Twilio SMS", about: ["Send and receive text messages", "إرسال الرسائل النصية واستقبالها"], fields: [open("account_sid", "Account SID", "معرّف الحساب (Account SID)", "AC…"), secret("auth_token", "Auth token", "رمز المصادقة (Auth Token)"), open("from", "Your number", "رقمك", "+15005550006")], help: "https://console.twilio.com" },
  whatsapp: { name: "WhatsApp Cloud API", about: ["For a number you already run in your own Meta app", "لرقم تديره بالفعل في تطبيق Meta الخاص بك"], fields: [open("phone_number_id", "Phone number ID", "معرّف رقم الهاتف"), secret("access_token", "Permanent access token", "رمز وصول دائم")], help: "https://developers.facebook.com/docs/whatsapp/cloud-api/get-started" },
};
/** Cards of these belong to no network and no channel, so they are only shown with the apps. */
export const SERVED: readonly string[] = ["google", "zoom", "zoho"];

/** Apps of other companies that the automations and the agent work with. The names of the fields are those of the reference. */
export const CONNECTORS: Record<string, Connector> = {
  slack: { name: "Slack", about: ["Post messages to a channel", "نشر رسائل في قناة"], fields: hook("https://hooks.slack.com/services/…"), help: "https://api.slack.com/messaging/webhooks", login: true },
  discord: { name: "Discord", about: ["Post messages to a channel", "نشر رسائل في قناة"], fields: hook("https://discord.com/api/webhooks/…"), help: "https://support.discord.com/hc/en-us/articles/228383668", login: true },
  teams: { name: "Microsoft Teams", about: ["Post messages to a channel", "نشر رسائل في قناة"], fields: hook("https://…webhook.office.com/…"), help: "https://learn.microsoft.com/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook", login: true },
  airtable: { name: "Airtable", about: ["Create and read records", "إضافة السجلات وقراءتها"], fields: token("pat…"), help: "https://airtable.com/create/tokens", login: true },
  notion: { name: "Notion", about: ["Create pages in a database", "إنشاء صفحات في قاعدة بيانات"], fields: token("ntn_…"), help: "https://www.notion.so/profile/integrations", login: true },
  github: { name: "GitHub", about: ["Open issues in a repository", "فتح مشكلات في مستودع"], fields: token("github_pat_…"), help: "https://github.com/settings/personal-access-tokens", login: true },
  trello: { name: "Trello", about: ["Create cards on a board", "إنشاء بطاقات في لوحة"], fields: [{ name: "api_key", label: ["API key", "مفتاح API"] }, { name: "token", label: ["Token", "الرمز"] }], help: "https://trello.com/power-ups/admin" },
  asana: { name: "Asana", about: ["Create tasks in a project", "إنشاء مهام في مشروع"], fields: token(), help: "https://app.asana.com/0/my-apps", login: true },
  hubspot: { name: "HubSpot", about: ["Create, update and find contacts", "إضافة جهات الاتصال وتحديثها والبحث عنها"], fields: token("pat-…"), help: "https://developers.hubspot.com/docs/api/private-apps", login: true },
  pipedrive: { name: "Pipedrive", about: ["Create and find persons", "إضافة الأشخاص والبحث عنهم"], fields: token(undefined, ["API token", "رمز API"]), help: "https://app.pipedrive.com/settings/api", login: true },
  stripe: { name: "Stripe", about: ["Create and look up customers. It never takes a payment.", "إضافة العملاء والبحث عنهم، ولا يحصّل أي دفعة."], fields: [{ name: "secret_key", label: ["Secret key (a restricted key is best)", "المفتاح السري (يُفضّل مفتاح محدود الصلاحيات)"], placeholder: "rk_live_…" }], help: "https://dashboard.stripe.com/apikeys", login: true },
  mailchimp: { name: "Mailchimp", about: ["Add and update subscribers", "إضافة المشتركين وتحديثهم"], fields: [{ name: "api_key", label: ["API key, with its ending", "مفتاح API كاملًا بنهايته"], placeholder: "…-us21" }], help: "https://admin.mailchimp.com/account/api/", login: true },
};
/** Only servers of Zoho itself get a token of a customer. */
export const ZOHO_API = /(^|\.)zohoapis\.(com|eu|in|jp|ca|sa|uk|com\.au|com\.cn)$/;
export const ZOHO_ACCOUNTS = /^accounts\.zoho(cloud)?\.(com|eu|in|jp|ca|sa|uk|com\.au|com\.cn)$/;

export const APP_GROUPS: { label: Words; apps: string[] }[] = [
  { label: ["Email and meetings", "البريد والاجتماعات"], apps: ["google", "outlook", "sendgrid", "zoom"] },
  { label: ["Messages to customers", "رسائل العملاء"], apps: ["telegram", "twilio_sms", "whatsapp"] },
  { label: ["Customers and sales", "العملاء والمبيعات"], apps: ["zoho", "hubspot", "pipedrive"] },
  { label: ["Team chat", "محادثات الفريق"], apps: ["slack", "discord", "teams"] },
  { label: ["Data and projects", "البيانات والمشروعات"], apps: ["airtable", "notion", "github", "trello", "asana"] },
  { label: ["Payments and marketing", "المدفوعات والتسويق"], apps: ["stripe", "mailchimp"] },
];

export const CONNECTED: readonly string[] = Object.keys(CONNECTORS);

/** Given on a step instead of the connection. Kept encrypted, and never shown again. */
export const STEP_SECRETS: readonly string[] = ["token", "api_key", "webhook_url"];
export const HIDDEN = "••••••";
