import type { Db } from "../common/db";
import type { Cache } from "../common/redis";
import type { IntegrationsService } from "./integrations.service";
import { FacebookPageInsightsProvider, FacebookProvider } from "./meta/facebook.provider";
import { InstagramPageInsightsProvider, InstagramProvider } from "./meta/instagram.provider";
import type { Provider } from "./provider";
import { ThreadsPageInsightsProvider, ThreadsProvider } from "./threads.provider";
import { TikTokPageInsightsProvider, TikTokProvider } from "./tiktok.provider";
import { TwitterPageInsightsProvider, TwitterProvider } from "./twitter.provider";

export const createProviders = (store: IntegrationsService, db: Db, cache: Cache): Provider[] => [
  new TwitterProvider(store, cache),
  new FacebookProvider(store),
  new InstagramProvider(store),
  new ThreadsProvider(store),
  new TikTokProvider(store, db),
  new FacebookPageInsightsProvider(store),
  new InstagramPageInsightsProvider(store),
  new ThreadsPageInsightsProvider(store),
  new TikTokPageInsightsProvider(store, db),
  new TwitterPageInsightsProvider(store, cache),
];
