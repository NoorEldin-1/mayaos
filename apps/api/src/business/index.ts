import { ActionRegistry } from "./actions/registry";
import { RunController } from "./actions/run.controller";
import { V1Controller } from "./actions/v1.controller";
import { AgentCatalog } from "./agent/catalog.service";
import { AgentMemory } from "./agent/memory.service";
import { AgentSteps } from "./agent/steps.service";
import { AgentController } from "./agent.controller";
import { AppointmentsService } from "./appointments.service";
import { AutomationsController } from "./automations.controller";
import { AutomationsService } from "./automations.service";
import { AutomationActions } from "./automations/automation.actions";
import { FlowAi } from "./automations/flow-ai.service";
import { Flows } from "./automations/flows.service";
import { AutomationRules } from "./automations/rules.service";
import { FlowRuns } from "./automations/runs.service";
import { AutomationWebhookController } from "./automations/webhook.controller";
import { Toolbox } from "./tools/tools.service";
import { BillingService } from "./billing.service";
import { CatalogActions } from "./catalog/catalog.actions";
import { CatalogController } from "./catalog/catalog.controller";
import { CallsController } from "./calls.controller";
import { CallsService } from "./calls.service";
import { CallAnalysis } from "./calls/analysis.service";
import { CallActions } from "./calls/call.actions";
import { PhoneCalls } from "./calls/phone.service";
import { VoiceWebhookController } from "./calls/voice-webhook.controller";
import { CustomerActions } from "./crm/customer.actions";
import { CustomersService } from "./crm/customers.service";
import { LifecycleService } from "./crm/lifecycle.service";
import { LeadsService } from "./crm/leads.service";
import { OrderDealService } from "./crm/order-deal.service";
import { PartyService } from "./crm/party.service";
import { ProposalsService } from "./crm/proposals.service";
import { SalesActions } from "./crm/sales.actions";
import { ZohoSync } from "./crm/zoho.service";
import { SalesAiService } from "./crm/sales-ai.service";
import { ContractsController } from "./contracts.controller";
import { ConnectorActions } from "./connectors/connector.actions";
import { ContractsService } from "./contracts.service";
import { Events } from "./events";
import { FulfilmentService } from "./orders/fulfilment.service";
import { OrderActions } from "./orders/order.actions";
import { OrdersService } from "./orders/orders.service";
import { ChatContext } from "./chat/chat-context.service";
import { ChatOrders } from "./chat/chat-orders.service";
import { ChatPhotos } from "./chat/photos.service";
import { CatalogGrounding } from "./knowledge/catalog-grounding";
import { CollectionsActions } from "./finance/collections.actions";
import { CollectionsController } from "./finance/collections.controller";
import { CollectionsService } from "./finance/collections.service";
import { InvoiceDelivery } from "./finance/delivery.service";
import { FinanceActions } from "./finance/finance.actions";
import { FinanceAi } from "./finance/finance-ai.service";
import { FinanceService } from "./finance/finance.service";
import { OverdueService } from "./finance/overdue.service";
import { InvoicePaper } from "./finance/paper.service";
import { FinanceController } from "./finance.controller";
import { SupportAssist } from "./desk/assist.service";
import { CsatSurvey } from "./desk/csat.service";
import { SupportActions } from "./desk/desk.actions";
import { SupportDesk } from "./desk/desk.service";
import { SupportSpine } from "./desk/spine.service";
import { TicketTriage } from "./desk/triage.service";
import { SupportWork } from "./desk/work.service";
import { Evaluation, EvaluationController } from "./evaluation.controller";
import { GoogleScoringActions } from "./google/google.actions";
import { GoogleScoring } from "./google/scoring.service";
import { HrController } from "./hr.controller";
import { HubAnalyzer } from "./hub/analyze.service";
import { HubDecisions } from "./hub/decisions.service";
import { HubExecutor } from "./hub/executor.service";
import { Governance } from "./hub/governance";
import { HubActions } from "./hub/hub.actions";
import { OmniActions } from "./hub/omni.actions";
import { OmniService } from "./hub/omni.service";
import { HubReports } from "./hub/reports.service";
import { HubSettingsService } from "./hub/settings.service";
import { GoogleMeet } from "./meetings/google-meet.service";
import { MeetingActions } from "./meetings/meeting.actions";
import { MeetingsController } from "./meetings/meetings.controller";
import { MeetingsService } from "./meetings/meetings.service";
import { PeopleService } from "./hr-more.service";
import { CommandCenter } from "./intel/command.service";
import { IntelActions } from "./intel/intel.actions";
import { IntelController } from "./intel/intel.controller";
import { BusinessReporter } from "./intel/reporter.service";
import { AgentGrounding } from "./knowledge/grounding";
import { KnowledgeController } from "./knowledge/knowledge.controller";
import { KnowledgeService } from "./knowledge/knowledge.service";
import { LegalAdvisor } from "./legal/advisor.service";
import { LegalActions } from "./legal/legal.actions";
import { LegalLibraryController } from "./legal/library.controller";
import { LegalLibrary } from "./legal/library.service";
import { LegalPapers } from "./legal/papers.service";
import { LegalRetriever } from "./legal/retriever.service";
import { LegalSettings } from "./legal/settings.service";
import { LegalController } from "./legal.controller";
import { MonitorService } from "./monitor.service";
import { PromptLibrary } from "./onboarding/library.service";
import { OnboardingController } from "./onboarding/onboarding.controller";
import { OnboardingService } from "./onboarding/onboarding.service";
import { WorkspacePrompts } from "./onboarding/prompts.service";
import { OperationsController } from "./operations.controller";
import { OperationsService } from "./operations.service";
import { EmployeeAccess } from "./people/access.service";
import { HrActions } from "./people/hr.actions";
import { TeamInsights } from "./people/insights.service";
import { LeaveService } from "./people/leaves.service";
import { ReferralsService } from "./people/referrals.service";
import { TeamReporter } from "./people/reporter.service";
import { RosterService } from "./people/roster.service";
import { TeamTasks } from "./people/tasks.service";
import { PeopleController } from "./people.controller";
import { ProjectsController } from "./projects.controller";
import { PublicController } from "./public.controller";
import { PurchasingController } from "./purchasing.controller";
import { QuotesService } from "./quotes.service";
import { RecordsController } from "./records.controller";
import { RecordsService } from "./records.service";
import { RemindersService } from "./reminders.service";
import { ReputationAdviser } from "./reputation/adviser.service";
import { ReputationAlerts } from "./reputation/alerts.service";
import { ReputationReporter } from "./reputation/reporter.service";
import { ReputationActions } from "./reputation/reputation.actions";
import { ReputationSources } from "./reputation/sources.service";
import { ReputationController } from "./reputation.controller";
import { RimCompetitors } from "./rim/competitors.service";
import { RimDashboard } from "./rim/dashboard.service";
import { RimExecutor } from "./rim/executor.service";
import { RimGovernance } from "./rim/governance.service";
import { RimLearning } from "./rim/learning.service";
import { RimMind } from "./rim/mind.service";
import { RimActions } from "./rim/rim.actions";
import { RimController } from "./rim/rim.controller";
import { RimRounds } from "./rim/rounds.service";
import { RimSettings } from "./rim/settings.service";
import { RimShield } from "./rim/shield.service";
import { RimSword } from "./rim/sword.service";
import { ReputationService } from "./reputation.service";
import { SalesController } from "./sales.controller";
import { SharedLinksController } from "./shared-links.controller";
import { SiteService } from "./site.service";
import { StockController } from "./stock.controller";
import { SupportController } from "./support.controller";
import { SupportService } from "./support.service";
import { CalendarController } from "./time/calendar.controller";
import { CalendarDashboard } from "./time/dashboard.service";
import { CalendarEvents } from "./time/events.service";
import { TimePlanner } from "./time/planner.service";
import { CalendarReminders } from "./time/reminders.service";
import { CalendarReview } from "./time/review.service";
import { TimeSettingsStore } from "./time/settings.service";
import { CalendarSync } from "./time/sync.service";
import { TimeActions } from "./time/time.actions";
import { TimeTracking } from "./time/tracking.service";
import { TimeController } from "./time.controller";
import { UsageMeter } from "./usage.service";
import { WarehouseAutopilot } from "./warehouse/autopilot.service";
import { PurchasingService } from "./warehouse/purchasing.service";
import { ShipmentsService } from "./warehouse/shipments.service";
import { WarehouseActions } from "./warehouse/warehouse.actions";
import { WarehouseAi } from "./warehouse/warehouse-ai.service";
import { SiteAccess } from "./website/access.service";
import { SiteBuilder } from "./website/builder.service";
import { SiteDomains } from "./website/domains.service";
import { HostingController } from "./website/hosting.controller";
import { HostingerClient } from "./website/hostinger.service";
import { SitePublisher } from "./website/publish.service";
import { SitesController } from "./website/sites.controller";
import { SiteVisitorsController } from "./website/visitors.controller";
import { WebsiteActions } from "./website/website.actions";
import { WebsiteController } from "./website.controller";

export const businessControllers = [
  RunController, V1Controller, IntelController,
  RecordsController, CatalogController, SalesController, PurchasingController, StockController, FinanceController, CollectionsController, HrController, PeopleController, TimeController, CalendarController, ProjectsController, LegalController, ContractsController, LegalLibraryController, SupportController, CallsController, VoiceWebhookController,
  WebsiteController, SitesController, HostingController, SiteVisitorsController, PublicController, EvaluationController, SharedLinksController, ReputationController, RimController, AutomationsController, AutomationWebhookController, AgentController, OperationsController, MeetingsController, KnowledgeController, OnboardingController,
];
export const businessProviders = [
  ActionRegistry,
  PartyService, LifecycleService, CustomersService, CustomerActions, OrderDealService, LeadsService, SalesAiService, ProposalsService, SalesActions, CatalogActions, OrdersService, FulfilmentService, OrderActions,
  InvoiceDelivery, InvoicePaper, OverdueService, FinanceService, FinanceAi, FinanceActions, CollectionsService, CollectionsActions,
  WarehouseAutopilot, PurchasingService, ShipmentsService, WarehouseAi, WarehouseActions,
  SupportDesk, TicketTriage, SupportAssist, SupportSpine, CsatSurvey, SupportWork, SupportActions,
  CatalogGrounding, ChatOrders, ChatPhotos, ChatContext,
  OmniService, OmniActions, Governance, HubExecutor, HubAnalyzer, HubDecisions, HubSettingsService, HubReports, HubActions, MeetingsService, MeetingActions, GoogleMeet,
  EmployeeAccess, RosterService, TeamTasks, LeaveService, TeamReporter, TeamInsights, ReferralsService, HrActions,
  TimeSettingsStore, CalendarEvents, CalendarSync, TimePlanner, CalendarReview, CalendarReminders, CalendarDashboard, TimeTracking, TimeActions,
  BusinessReporter, IntelActions, CommandCenter,
  LegalSettings, LegalRetriever, LegalAdvisor, LegalPapers, LegalLibrary, LegalActions,
  ReputationReporter, ReputationAlerts, ReputationSources, ReputationAdviser, ReputationActions, RimSettings, RimLearning, RimGovernance, RimMind, RimShield, RimSword, RimCompetitors, RimExecutor, RimDashboard, RimRounds, RimActions,
  GoogleScoring, GoogleScoringActions, Evaluation,
  SiteAccess, SiteBuilder, SitePublisher, SiteDomains, HostingerClient, WebsiteActions,
  ConnectorActions, ZohoSync, AgentMemory, AgentCatalog, AgentSteps,
  UsageMeter, Events, RecordsService, BillingService, QuotesService, PeopleService, ContractsService, SupportService, AppointmentsService, CallsService, CallAnalysis, CallActions, PhoneCalls, SiteService, MonitorService, ReputationService, AutomationsService, Toolbox, FlowRuns, Flows, FlowAi, AutomationRules, AutomationActions, OperationsService, RemindersService, KnowledgeService, AgentGrounding, WorkspacePrompts, PromptLibrary, OnboardingService,
];
