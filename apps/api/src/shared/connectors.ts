type Words = [en: string, ar: string];
export interface ConnectorField {
  name: string;
  label: Words;
  placeholder?: string;
}
export interface Connector {
  name: string;
  about: Words;
  fields: ConnectorField[];
  /** Where a person gets what the form asks for. */
  help: string;
}

const token = (placeholder?: string, label: Words = ["Access token", "رمز الوصول"]): ConnectorField[] => [{ name: "api_token", label, placeholder }];
const hook = (placeholder: string): ConnectorField[] => [{ name: "webhook_url", label: ["Webhook address", "رابط Webhook"], placeholder }];

/** Apps of other companies that the automations and the agent work with. The names of the fields are those of the reference. */
export const CONNECTORS: Record<string, Connector> = {
  slack: { name: "Slack", about: ["Post messages to a channel", "نشر رسائل في قناة"], fields: hook("https://hooks.slack.com/services/…"), help: "https://api.slack.com/messaging/webhooks" },
  discord: { name: "Discord", about: ["Post messages to a channel", "نشر رسائل في قناة"], fields: hook("https://discord.com/api/webhooks/…"), help: "https://support.discord.com/hc/en-us/articles/228383668" },
  teams: { name: "Microsoft Teams", about: ["Post messages to a channel", "نشر رسائل في قناة"], fields: hook("https://…webhook.office.com/…"), help: "https://learn.microsoft.com/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook" },
  airtable: { name: "Airtable", about: ["Create and read records", "إضافة السجلات وقراءتها"], fields: token("pat…"), help: "https://airtable.com/create/tokens" },
  notion: { name: "Notion", about: ["Create pages in a database", "إنشاء صفحات في قاعدة بيانات"], fields: token("ntn_…"), help: "https://www.notion.so/profile/integrations" },
  github: { name: "GitHub", about: ["Open issues in a repository", "فتح مشكلات في مستودع"], fields: token("github_pat_…"), help: "https://github.com/settings/personal-access-tokens" },
  trello: { name: "Trello", about: ["Create cards on a board", "إنشاء بطاقات في لوحة"], fields: [{ name: "api_key", label: ["API key", "مفتاح API"] }, { name: "token", label: ["Token", "الرمز"] }], help: "https://trello.com/power-ups/admin" },
  asana: { name: "Asana", about: ["Create tasks in a project", "إنشاء مهام في مشروع"], fields: token(), help: "https://app.asana.com/0/my-apps" },
  hubspot: { name: "HubSpot", about: ["Create, update and find contacts", "إضافة جهات الاتصال وتحديثها والبحث عنها"], fields: token("pat-…"), help: "https://developers.hubspot.com/docs/api/private-apps" },
  pipedrive: { name: "Pipedrive", about: ["Create and find persons", "إضافة الأشخاص والبحث عنهم"], fields: token(undefined, ["API token", "رمز API"]), help: "https://app.pipedrive.com/settings/api" },
  stripe: { name: "Stripe", about: ["Create and look up customers. It never takes a payment.", "إضافة العملاء والبحث عنهم، ولا يحصّل أي دفعة."], fields: [{ name: "secret_key", label: ["Secret key (a restricted key is best)", "المفتاح السري (يُفضّل مفتاح محدود الصلاحيات)"], placeholder: "rk_live_…" }], help: "https://dashboard.stripe.com/apikeys" },
  mailchimp: { name: "Mailchimp", about: ["Add and update subscribers", "إضافة المشتركين وتحديثهم"], fields: [{ name: "api_key", label: ["API key, with its ending", "مفتاح API كاملًا بنهايته"], placeholder: "…-us21" }], help: "https://admin.mailchimp.com/account/api/" },
};
export const CONNECTED: readonly string[] = Object.keys(CONNECTORS);

/** Given on a step instead of the connection. Kept encrypted, and never shown again. */
export const STEP_SECRETS: readonly string[] = ["token", "api_key", "webhook_url"];
export const HIDDEN = "••••••";
