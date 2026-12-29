import { AgentController } from "./agent.controller";
import { AutomationsController } from "./automations.controller";
import { AutomationsService } from "./automations.service";
import { BillingService } from "./billing.service";
import { CallsService } from "./calls.service";
import { Events } from "./events";
import { FinanceController } from "./finance.controller";
import { HrController } from "./hr.controller";
import { LegalController } from "./legal.controller";
import { OperationsController } from "./operations.controller";
import { OperationsService } from "./operations.service";
import { PublicController } from "./public.controller";
import { PurchasingController } from "./purchasing.controller";
import { QuotesService } from "./quotes.service";
import { RecordsController } from "./records.controller";
import { RecordsService } from "./records.service";
import { RemindersService } from "./reminders.service";
import { ReputationController } from "./reputation.controller";
import { ReputationService } from "./reputation.service";
import { SalesController } from "./sales.controller";
import { SharedLinksController } from "./shared-links.controller";
import { SiteService } from "./site.service";
import { StockController } from "./stock.controller";
import { SupportController } from "./support.controller";
import { SupportService } from "./support.service";
import { TimeController } from "./time.controller";
import { UsageMeter } from "./usage.service";
import { WebsiteController } from "./website.controller";

export const businessControllers = [
  RecordsController, SalesController, PurchasingController, StockController, FinanceController, HrController, TimeController, LegalController, SupportController,
  WebsiteController, PublicController, SharedLinksController, ReputationController, AutomationsController, AgentController, OperationsController,
];
export const businessProviders = [
  UsageMeter, Events, RecordsService, BillingService, QuotesService, SupportService, CallsService, SiteService, ReputationService, AutomationsService, OperationsService, RemindersService,
];
