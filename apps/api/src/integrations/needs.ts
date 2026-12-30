import { env } from "./meta/graph";

/** What each network needs from the administrator of the platform, by its names in the environment. Any one of a list will do. */
const app = (id: string[], secret: string[]) => [id, secret];
const meta = (key: string, ...more: string[]) => app([`${key}_APP_ID`, ...more.map((m) => `${m}_APP_ID`), "FACEBOOK_APP_ID"], [`${key}_APP_SECRET`, ...more.map((m) => `${m}_APP_SECRET`), "FACEBOOK_APP_SECRET"]);
const client = (key: string, ...more: string[]) => app([key, ...more].map((k) => `${k}_CLIENT_ID`), [key, ...more].map((k) => `${k}_CLIENT_SECRET`));

export const NEEDS: Record<string, string[][]> = {
  twitter: client("TWITTER"), twitter_page_insights: client("TWITTER_PAGE_INSIGHTS"), twitter_ads: client("TWITTER_ADS"),
  facebook: app(["FACEBOOK_APP_ID"], ["FACEBOOK_APP_SECRET"]), facebook_page_insights: meta("FACEBOOK_PAGE_INSIGHTS"), instagram: meta("INSTAGRAM"), instagram_page_insights: meta("INSTAGRAM"),
  messenger: meta("MESSENGER"), instagram_dm: meta("INSTAGRAM_DM", "INSTAGRAM"), whatsapp: [...meta("WHATSAPP"), ["WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID"]], meta_ads: meta("META_ADS"),
  threads: app(["THREADS_APP_ID"], ["THREADS_APP_SECRET"]), threads_page_insights: app(["THREADS_APP_ID"], ["THREADS_APP_SECRET"]),
  linkedin: client("LINKEDIN"), linkedin_page_insights: client("LINKEDIN_PAGE"), linkedin_ads: client("LINKEDIN_ADS", "LINKEDIN"),
  youtube: client("YOUTUBE", "GOOGLE"), youtube_page_insights: client("YOUTUBE", "GOOGLE"), google_ads: client("GOOGLE_ADS", "GOOGLE"),
  tiktok: app(["TIKTOK_CLIENT_KEY"], ["TIKTOK_CLIENT_SECRET"]), tiktok_page_insights: app(["TIKTOK_PAGE_INSIGHTS_CLIENT_KEY"], ["TIKTOK_PAGE_INSIGHTS_CLIENT_SECRET"]), tiktok_ads: app(["TIKTOK_ADS_APP_ID"], ["TIKTOK_ADS_SECRET"]),
  pinterest: app(["PINTEREST_APP_ID"], ["PINTEREST_APP_SECRET"]), reddit: client("REDDIT"),
};
export const isReady = (identifier: string): boolean => !Object.hasOwn(NEEDS, identifier) || NEEDS[identifier].every((names) => Boolean(env(...names)));
