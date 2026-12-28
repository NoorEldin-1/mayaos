import type { IntegrationsService } from "./integrations.service";
import { FacebookPageInsightsProvider, FacebookProvider } from "./meta/facebook.provider";
import { InstagramPageInsightsProvider, InstagramProvider } from "./meta/instagram.provider";
import type { Provider } from "./provider";

export const createProviders = (store: IntegrationsService): Provider[] => [
  new FacebookProvider(store),
  new InstagramProvider(store),
  new FacebookPageInsightsProvider(store),
  new InstagramPageInsightsProvider(store),
];
