import { GoogleAdsProvider } from "../ads/google-ads.provider";
import { LinkedInAdsProvider } from "../ads/linkedin-ads.provider";
import { MetaAdsProvider } from "../ads/meta-ads.provider";
import { TikTokAdsProvider } from "../ads/tiktok-ads.provider";
import { TwitterAdsProvider } from "../ads/x-ads.provider";
import type { Db } from "../common/db";
import type { Cache } from "../common/redis";
import type { IntegrationsService } from "./integrations.service";
import { PinterestProvider, RedditProvider } from "./basic-auth.providers";
import { BlueskyProvider } from "./bluesky.provider";
import { LinkedInPageInsightsProvider } from "./linkedin-page.provider";
import { LinkedInProvider } from "./linkedin.provider";
import { FacebookPageInsightsProvider, FacebookProvider } from "./meta/facebook.provider";
import { InstagramPageInsightsProvider, InstagramProvider } from "./meta/instagram.provider";
import { InstagramDmProvider } from "../messaging/instagram-dm.provider";
import { MessengerProvider } from "../messaging/messenger.provider";
import { WhatsAppProvider } from "../messaging/whatsapp.provider";
import { appProviders } from "./apps.providers";
import type { Provider } from "./provider";
import { ThreadsPageInsightsProvider, ThreadsProvider } from "./threads.provider";
import { TikTokPageInsightsProvider, TikTokProvider } from "./tiktok.provider";
import { TwitterPageInsightsProvider, TwitterProvider } from "./twitter.provider";
import { YouTubePageInsightsProvider, YouTubeProvider } from "./youtube.provider";

export const createProviders = (store: IntegrationsService, db: Db, cache: Cache): Provider[] => [
  new TwitterProvider(store, cache),
  new FacebookProvider(store),
  new InstagramProvider(store),
  new LinkedInProvider(store),
  new YouTubeProvider(store),
  new TikTokProvider(store, db),
  new PinterestProvider(store),
  new RedditProvider(store),
  new ThreadsProvider(store),
  new BlueskyProvider(store),
  new FacebookPageInsightsProvider(store),
  new InstagramPageInsightsProvider(store),
  new ThreadsPageInsightsProvider(store),
  new YouTubePageInsightsProvider(store),
  new LinkedInPageInsightsProvider(store, cache),
  new TikTokPageInsightsProvider(store, db),
  new TwitterPageInsightsProvider(store, cache),
  new MessengerProvider(store, db),
  new InstagramDmProvider(store, db),
  new WhatsAppProvider(db),
  new MetaAdsProvider(store),
  new TwitterAdsProvider(store, cache),
  new TikTokAdsProvider(cache),
  new LinkedInAdsProvider(store),
  new GoogleAdsProvider(store),
  ...appProviders(store),
];
