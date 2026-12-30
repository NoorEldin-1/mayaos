import { Inject, Module, OnModuleDestroy } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { AdsManagerService } from "./ads/ads-manager.service";
import { GoogleAdsController } from "./ads/google-ads.controller";
import { LinkedInAdsController } from "./ads/linkedin-ads.controller";
import { AdsController, MetaAdsManagerController } from "./ads/meta-ads.controller";
import { AdCampaignActions, AdCampaignsController } from "./ads/campaigns/campaigns.actions";
import { AdCampaigns } from "./ads/campaigns/campaigns.service";
import { AdCare } from "./ads/campaigns/care.service";
import { AdWriter } from "./ads/campaigns/writer.service";
import { MetaAdsService } from "./ads/meta-ads.service";
import { TikTokAdsController } from "./ads/tiktok-ads.controller";
import { TwitterAdsController } from "./ads/x-ads.controller";
import { BillingController } from "./billing/billing.controller";
import { PaymentWebhooksController } from "./billing/payment-webhooks.controller";
import { AiController } from "./ai/ai.controller";
import { AiService } from "./ai/ai.service";
import { QuotaService } from "./ai/quota.service";
import { AiRegistry } from "./ai/registry.service";
import { AiSpine } from "./ai/spine.service";
import { StrategyController } from "./ai/strategy.controller";
import { StrategyService } from "./ai/strategy.service";
import { AuthController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { AuthGuard } from "./auth/context";
import { SessionService } from "./auth/session.service";
import { businessControllers, businessProviders } from "./business";
import { createDb, Db } from "./common/db";
import { ErrorFilter } from "./common/http";
import { Cache } from "./common/redis";
import { HealthController } from "./health.controller";
import { PageInsightsController } from "./insights/page-insights.controller";
import { PageInsightsService } from "./insights/page-insights.service";
import { UpkeepService } from "./insights/upkeep.service";
import { MailService } from "./mail/mail.service";
import { WorkspaceMail } from "./mail/workspace-mail.service";
import { ChannelSender } from "./messaging/sender.service";
import { MailSettingsController } from "./workspace/mail-settings.controller";
import { MediaController } from "./media/media.controller";
import { MediaService } from "./media/media.service";
import { AnalyticsController } from "./posts/analytics.controller";
import { ConnectService } from "./integrations/connect.service";
import { ConnectorsController } from "./integrations/connectors.controller";
import { Connectors } from "./integrations/connectors.service";
import { ChannelKeys } from "./integrations/channel-keys.service";
import { ConnectionHealth } from "./integrations/health.service";
import { MetaDeletionController } from "./integrations/meta/deletion.controller";
import { IntegrationsController } from "./integrations/integrations.controller";
import { MetaGrantCheck } from "./integrations/meta/grant-check";
import { createProviders } from "./integrations/providers";
import { IntegrationsService } from "./integrations/integrations.service";
import { PROVIDERS, Registry } from "./integrations/registry";
import { SecurityController } from "./auth/security.controller";
import { SignInService } from "./auth/sign-in.service";
import { SocialController } from "./auth/social.controller";
import { TwoFactorService } from "./auth/two-factor.service";
import { ChannelWebhooksController } from "./messaging/channel-webhooks.controller";
import { Engagement } from "./messaging/engagement.service";
import { InboxRepair } from "./messaging/identity.service";
import { InboundService } from "./messaging/inbound.service";
import { InboxController } from "./messaging/inbox.controller";
import { Mailboxes } from "./messaging/mailbox.service";
import { ConversationFacts } from "./messaging/facts.service";
import { OutboundService } from "./messaging/outbound.service";
import { MetaWebhookController } from "./messaging/meta-webhook.controller";
import { WhatsAppController } from "./messaging/whatsapp.controller";
import { PostsController } from "./posts/posts.controller";
import { PublishQueue } from "./posts/publish.queue";
import { Publisher } from "./posts/publisher.service";
import { licensingControllers, licensingProviders } from "./licensing";
import { platformControllers, platformProviders } from "./platform";
import { AdminController } from "./workspace/admin.controller";
import { NotificationController, NotificationService } from "./workspace/notifications";
import { ProfileController } from "./workspace/profile.controller";
import { SettingsController } from "./workspace/settings.controller";
import { SeatsService } from "./workspace/seats.service";
import { TeamController } from "./workspace/team.controller";
import { TokensController } from "./workspace/tokens.controller";
import { WebhooksController } from "./workspace/webhooks.controller";
import { EngagementActions } from "./marketing/engagement/engagement.actions";
import { PageDesk } from "./marketing/engagement/page.service";
import { ReplyWriter } from "./marketing/engagement/replies.service";
import { PostScores } from "./marketing/engagement/scores.service";
import { PostStats } from "./marketing/engagement/stats.service";

@Module({
  controllers: [
    HealthController,
    AuthController,
    SocialController,
    SecurityController,
    TeamController,
    SettingsController,
    MailSettingsController,
    ProfileController,
    NotificationController,
    TokensController,
    WebhooksController,
    AdminController,
    MediaController,
    PostsController,
    AnalyticsController,
    IntegrationsController,
    ConnectorsController,
    MetaDeletionController,
    PageInsightsController,
    WhatsAppController,
    InboxController,
    MetaWebhookController,
    ChannelWebhooksController,
    AiController,
    StrategyController,
    TwitterAdsController,
    AdsController,
    MetaAdsManagerController,
    TikTokAdsController,
    LinkedInAdsController,
    GoogleAdsController,
    BillingController,
    PaymentWebhooksController,
    ...businessControllers,
    ...licensingControllers, ...platformControllers,
    AdCampaignsController,
  ],
  providers: [
    { provide: Db, useFactory: createDb },
    Cache,
    MailService,
    WorkspaceMail,
    ChannelSender,
    SessionService,
    AuthService,
    TwoFactorService,
    SignInService,
    NotificationService,
    SeatsService,
    MediaService,
    IntegrationsService,
    { provide: PROVIDERS, useFactory: createProviders, inject: [IntegrationsService, Db, Cache] },
    Registry,
    MetaGrantCheck,
    ConnectService,
    ChannelKeys,
    Connectors,
    ConnectionHealth,
    AdsManagerService,
    MetaAdsService,
    PageInsightsService,
    UpkeepService,
    Engagement,
    InboundService,
    Mailboxes,
    InboxRepair,
    OutboundService,
    ConversationFacts,
    AiService,
    AiRegistry,
    QuotaService,
    AiSpine,
    StrategyService,
    PublishQueue,
    Publisher,
    ...businessProviders,
    ...licensingProviders, ...platformProviders,
    AdWriter,
    AdCampaigns,
    AdCare,
    AdCampaignActions,
    PostScores,
    PageDesk,
    PostStats,
    ReplyWriter,
    EngagementActions,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
})
export class AppModule implements OnModuleDestroy {
  constructor(@Inject(Db) private readonly db: Db) {}

  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
  }
}
