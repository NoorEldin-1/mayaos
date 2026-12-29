import { EmailController, EmailLinksController } from "../marketing/email.controller";
import { EmailCampaigns } from "../marketing/email.service";
import { CampaignLinkController, MarketingController } from "../marketing/marketing.controller";
import { MarketingNumbers } from "../marketing/numbers.service";
import { ReportsService } from "../marketing/reports.service";
import { InboxAiController } from "../messaging/inbox-ai.controller";
import { InboxAi } from "../messaging/inbox-ai.service";
import { PlatformController } from "./platform.controller";
import { PlatformService } from "./platform.service";
import { PublicPlatformController } from "./public-platform.controller";
import { StatusService } from "./status.service";

export const platformControllers = [MarketingController, EmailController, EmailLinksController, CampaignLinkController, InboxAiController, PlatformController, PublicPlatformController];
export const platformProviders = [PlatformService, StatusService, MarketingNumbers, ReportsService, EmailCampaigns, InboxAi];
