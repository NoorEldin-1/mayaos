import { createHash, createHmac } from "crypto";
import { cut } from "../common/http";
import { ZOHO_ACCOUNTS, ZOHO_API } from "../shared/connectors";
import type { IntegrationsService } from "./integrations.service";
import { bearer, call, callbackUrl, expiry, getAs, type GraphResponse, type Json, requireApp } from "./meta/graph";
import { askTokens, GOOGLE, keysOf, MICROSOFT, microsoftUrl, renewed, type TokenSource, ZOOM } from "./oauth-token";
import { type AccountData, type Authorization, type Connection, Provider, type PublishResult } from "./provider";

const MINUTE = 60_000;
interface App {
  identifier: string;
  source: TokenSource;
  authorize: string | (() => string);
  params?: Record<string, string>;
  /** The service wants a proof that whoever finishes the sign-in started it. */
  pkce?: true;
  /** Whose account this is. Also the cheapest question that tells whether the sign-in still works. */
  me?(token: string, settings: Json): Promise<GraphResponse>;
  who(me: Json, token: Json): { id?: unknown; name?: unknown; username?: unknown; picture?: unknown };
  /** What later requests need besides the token. */
  keep?(token: Json, params: Record<string, string>): Json | Promise<Json>;
}
const own = (name: string, key: string, url: TokenSource["url"], more: Partial<TokenSource> = {}): TokenSource => ({ name, url, id: [`${key}_CLIENT_ID`], secret: [`${key}_CLIENT_SECRET`], ...more });

/** Derived from the state, so nothing secret has to be kept while the person is on the other site. */
const verifierOf = (state: string) => createHmac("sha256", process.env.APP_KEY ?? "").update(`app-pkce:${state}`).digest("base64url");
/** Only addresses of the company itself: the token goes there. */
const home = (address: unknown, allowed: RegExp, usual: string): string => {
  try {
    const url = new URL(String(address));
    if (url.protocol === "https:" && allowed.test(url.hostname)) return url.origin;
  } catch {
    // Not an address.
  }
  return usual;
};
export const zohoHome = (settings: Json): string => home(settings.api_domain, ZOHO_API, "https://www.zohoapis.com");
const zohoAccounts = (address: unknown): string => home(address, ZOHO_ACCOUNTS, "https://accounts.zoho.com");
const pipedriveHome = (settings: Json): string => home(settings.api_domain, /(^|\.)pipedrive\.com$/, "https://api.pipedrive.com");
/** Slack answers 200 to a token it does not know. */
const slackMe = async (token: string): Promise<GraphResponse> => {
  const res = await getAs(token, "https://slack.com/api/auth.test");
  return res.ok && res.json.ok === false ? { ...res, ok: false, status: 400 } : res;
};
const slackIn = "chat:write,chat:write.public";

const APPS: App[] = [
  {
    // One sign-in for the mailbox, the calendar and the recordings of Meet. Google gives a lasting sign-in only with these two words.
    identifier: "google", source: GOOGLE, authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    params: {
      scope: ["openid", "email", "profile", "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/calendar.events.readonly", "https://www.googleapis.com/auth/drive.meet.readonly"].join(" "),
      access_type: "offline", prompt: "consent",
    },
    me: (token) => getAs(token, "https://openidconnect.googleapis.com/v1/userinfo"),
    who: (me) => ({ id: me.email, name: me.email, username: me.email, picture: me.picture }),
    keep: (token) => ({ scope: String(token.scope ?? "") }),
  },
  {
    identifier: "outlook", source: MICROSOFT, authorize: () => microsoftUrl("authorize"),
    params: { scope: "openid email offline_access User.Read Mail.Send Mail.Read", prompt: "select_account" },
    me: (token) => getAs(token, "https://graph.microsoft.com/v1.0/me"),
    who: (me) => ({ id: me.mail || me.userPrincipalName, name: me.displayName, username: me.mail || me.userPrincipalName }),
  },
  {
    // What it may read is set in the Zoom app itself, not here.
    identifier: "zoom", source: ZOOM, authorize: "https://zoom.us/oauth/authorize",
    me: (token) => getAs(token, "https://api.zoom.us/v2/users/me"),
    // The messages of Zoom name the account, not the person.
    who: (me) => ({ id: me.account_id, name: me.display_name || [me.first_name, me.last_name].filter(Boolean).join(" ") || me.email, username: me.email, picture: me.pic_url }),
  },
  {
    // The keys of a customer live in one country, and only the servers there know them.
    identifier: "zoho", source: own("Zoho", "ZOHO", (s) => `${zohoAccounts(s.accounts_server)}/oauth/v2/token`), authorize: "https://accounts.zoho.com/oauth/v2/auth",
    params: { scope: "ZohoCRM.modules.ALL,ZohoCRM.users.READ,AaaServer.profile.READ", access_type: "offline", prompt: "consent" },
    me: (token, s) => call(`${zohoHome(s)}/crm/v6/users?type=CurrentUser`, { headers: { Authorization: `Zoho-oauthtoken ${token}` } }),
    who: (me) => { const user = (me.users?.[0] ?? {}) as Json; return { id: user.id, name: user.full_name, username: user.email }; },
    // From here on, what changes in our file goes to Zoho too.
    keep: (token, params) => ({ api_domain: zohoHome(token), accounts_server: zohoAccounts(params["accounts-server"]), sync_from: new Date().toISOString() }),
  },
  {
    identifier: "slack", source: own("Slack", "SLACK", "https://slack.com/api/oauth.v2.access"), authorize: "https://slack.com/oauth/v2/authorize", params: { scope: slackIn },
    me: slackMe, who: (_, token) => ({ id: token.team?.id, name: token.team?.name }),
  },
  {
    // The person picks one channel, and Discord answers with an address for it.
    identifier: "discord", source: own("Discord", "DISCORD", "https://discord.com/api/oauth2/token"), authorize: "https://discord.com/oauth2/authorize", params: { scope: "webhook.incoming" },
    who: (_, token) => ({ id: token.webhook?.id, name: token.webhook?.name }), keep: (token) => ({ webhook_url: token.webhook?.url }),
  },
  {
    identifier: "teams", source: own("Microsoft Teams", "TEAMS", () => microsoftUrl("token"), { id: ["TEAMS_CLIENT_ID", "MICROSOFT_CLIENT_ID"], secret: ["TEAMS_CLIENT_SECRET", "MICROSOFT_CLIENT_SECRET"] }), authorize: () => microsoftUrl("authorize"),
    params: { scope: "offline_access ChannelMessage.Send Team.ReadBasic.All Channel.ReadBasic.All User.Read", prompt: "select_account" },
    me: (token) => getAs(token, "https://graph.microsoft.com/v1.0/me"), who: (me) => ({ id: me.id, name: me.displayName, username: me.mail || me.userPrincipalName }),
  },
  {
    identifier: "airtable", source: own("Airtable", "AIRTABLE", "https://airtable.com/oauth2/v1/token", { basic: true }), authorize: "https://airtable.com/oauth2/v1/authorize", pkce: true,
    params: { scope: "data.records:read data.records:write schema.bases:read" },
    me: (token) => getAs(token, "https://api.airtable.com/v0/meta/whoami"), who: (me) => ({ id: me.id, name: me.email, username: me.email }),
  },
  {
    identifier: "notion", source: own("Notion", "NOTION", "https://api.notion.com/v1/oauth/token", { basic: true, json: true }), authorize: "https://api.notion.com/v1/oauth/authorize", params: { owner: "user" },
    me: (token) => call("https://api.notion.com/v1/users/me", { headers: { ...bearer(token), "Notion-Version": "2022-06-28" } }), who: (_, token) => ({ id: token.workspace_id, name: token.workspace_name }),
  },
  {
    identifier: "github", source: own("GitHub", "GITHUB", "https://github.com/login/oauth/access_token"), authorize: "https://github.com/login/oauth/authorize", params: { scope: "repo" },
    me: (token) => call("https://api.github.com/user", { headers: { ...bearer(token), "User-Agent": "MayaOS-Automations" } }), who: (me) => ({ id: me.id, name: me.login, username: me.login, picture: me.avatar_url }),
  },
  {
    identifier: "asana", source: own("Asana", "ASANA", "https://app.asana.com/-/oauth_token"), authorize: "https://app.asana.com/-/oauth_authorize", params: { scope: "default" },
    me: (token) => getAs(token, "https://app.asana.com/api/1.0/users/me"), who: (me) => ({ id: me.data?.gid, name: me.data?.name, username: me.data?.email }),
  },
  {
    identifier: "hubspot", source: own("HubSpot", "HUBSPOT", "https://api.hubapi.com/oauth/v1/token"), authorize: "https://app.hubspot.com/oauth/authorize", params: { scope: "oauth crm.objects.contacts.read crm.objects.contacts.write" },
    me: (token) => getAs(token, "https://api.hubapi.com/account-info/v3/details"), who: (me) => ({ id: me.portalId, name: me.uiDomain }),
  },
  {
    identifier: "pipedrive", source: own("Pipedrive", "PIPEDRIVE", "https://oauth.pipedrive.com/oauth/token", { basic: true }), authorize: "https://oauth.pipedrive.com/oauth/authorize",
    me: (token, s) => getAs(token, `${pipedriveHome(s)}/api/v1/users/me`), who: (me) => ({ id: me.data?.company_id, name: me.data?.company_name, username: me.data?.email }),
    keep: (token) => ({ api_domain: pipedriveHome(token) }),
  },
  {
    identifier: "stripe", source: own("Stripe", "STRIPE_CONNECT", "https://connect.stripe.com/oauth/token"), authorize: "https://connect.stripe.com/oauth/authorize", params: { scope: "read_write" },
    me: (token) => getAs(token, "https://api.stripe.com/v1/account"), who: (me, token) => ({ id: token.stripe_user_id, name: me.business_profile?.name || me.settings?.dashboard?.display_name || me.email }),
  },
  {
    // The token alone does not say which of its servers to call.
    identifier: "mailchimp", source: own("Mailchimp", "MAILCHIMP", "https://login.mailchimp.com/oauth2/token"), authorize: "https://login.mailchimp.com/oauth2/authorize",
    me: (token, s) => getAs(token, `https://${s.dc}.api.mailchimp.com/3.0/`), who: (me) => ({ id: me.account_id, name: me.account_name }),
    keep: async (token) => {
      const { json } = await call("https://login.mailchimp.com/oauth2/metadata", { headers: { Authorization: `OAuth ${token.access_token}` } }, 15_000);
      if (!/^[a-z]{2,}\d+$/.test(String(json.dc ?? ""))) throw new Error("Mailchimp did not say where this account lives. Try again.");
      return { dc: json.dc };
    },
  },
];

/** An app the workspace signs in to. Everything that differs between them is in the list above. */
export class AppProvider extends Provider {
  readonly identifier: string;
  readonly name: string;
  readonly service = true;

  constructor(private readonly store: IntegrationsService, private readonly app: App) {
    super();
    this.identifier = app.identifier;
    this.name = app.source.name;
  }

  ready(): boolean {
    const { id, secret } = keysOf(this.app.source);
    return Boolean(id && secret);
  }

  redirectUrl(state: string): string {
    const { id } = requireApp(keysOf(this.app.source), this.name);
    const proof: Record<string, string> = this.app.pkce ? { code_challenge: createHash("sha256").update(verifierOf(state)).digest("base64url"), code_challenge_method: "S256" } : {};
    const params = { client_id: id, redirect_uri: callbackUrl(this.identifier), response_type: "code", state, ...this.app.params, ...proof };
    return `${typeof this.app.authorize === "string" ? this.app.authorize : this.app.authorize()}?${new URLSearchParams(params)}`;
  }

  async handleCallback(params: Record<string, string>): Promise<Authorization> {
    const proof: Record<string, string> = this.app.pkce ? { code_verifier: verifierOf(params.state) } : {};
    const token = await askTokens(this.app.source, { grant_type: "authorization_code", code: params.code, redirect_uri: callbackUrl(this.identifier), ...proof }, { accounts_server: params["accounts-server"] });
    const settings: Json = { login: "oauth", connected_at: new Date().toISOString(), ...(await this.app.keep?.(token, params)) };
    const me = await this.app.me?.(String(token.access_token), settings).catch(() => null);
    const { id, name, username, picture } = this.app.who(me?.ok ? me.json : {}, token);
    if (!id) throw new Error(`${this.name} did not say whose account this is. Try again and allow everything it asks for.`);
    return {
      name: cut(String(name || username || this.name), 200), username: username ? cut(String(username), 200) : null, profile_picture: typeof picture === "string" ? picture : null, provider_identifier: cut(String(id), 200),
      access_token: String(token.access_token), token_expiration: expiry(token.expires_in),
      // Without an end there is nothing to renew.
      refresh_token: token.expires_in && token.refresh_token ? String(token.refresh_token) : null, additional_settings: settings,
    };
  }

  refreshToken(card: Connection): Promise<Connection> {
    return renewed(this.store, card, this.app.source, 40 * MINUTE);
  }

  /** Null when this app has no such question. */
  async ping(card: Connection): Promise<GraphResponse | null> {
    const settings = (card.additional_settings ?? {}) as Json;
    if (this.identifier === "discord") return call(String(settings.webhook_url), {}, 20_000);
    return this.app.me ? this.app.me(card.access_token ?? "", settings) : null;
  }

  async publish(): Promise<PublishResult> {
    throw new Error(`${this.name} does not publish posts.`);
  }
}

/** The sign-in of Google opens the mailbox too. It gets a card of its own, because the inbox works with cards. */
class GoogleProvider extends AppProvider {
  async afterConnect(account: AccountData, card: Connection): Promise<void> {
    const scope = String((account.additional_settings as Json | undefined)?.scope ?? "");
    // Google lets people leave out a part.
    if (!scope.includes("gmail")) return;
    await this.mailbox(card.organization_id, { ...account, additional_settings: { login: "oauth", from: "google" } });
  }

  constructor(store: IntegrationsService, app: App, private readonly mailbox: (organizationId: string, account: AccountData) => Promise<unknown>) {
    super(store, app);
  }
}

export function appProviders(store: IntegrationsService): AppProvider[] {
  const google = APPS.find((a) => a.identifier === "google")!;
  return [
    ...APPS.map((app) => (app === google ? new GoogleProvider(store, app, (org, account) => store.land(org, "gmail", account)) : new AppProvider(store, app))),
    new AppProvider(store, { ...google, identifier: "gmail", source: { ...GOOGLE, name: "Gmail" }, me: (token) => getAs(token, "https://gmail.googleapis.com/gmail/v1/users/me/profile") }),
  ];
}
