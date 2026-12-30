/**
 * What other programs may ask for with a key, by section. Setting up providers, secrets and the upkeep of the system are left out on purpose.
 * `reads` are the only ones a key with "read" may run: an action is never thought to be harmless because of its name.
 */
const OPEN: Record<string, { engine: string; reads: string; writes: string }> = {
  warehouse: {
    engine: "Warehouse",
    reads: "get_dashboard get_analytics warehouse_list warehouse_structure inventory_list shipment_list purchase_orders_list",
    writes: "warehouse_upsert zone_upsert bin_upsert inventory_upsert inventory_update bulk_import stock_transfer shipment_upsert shipment_status purchase_order_action ai_analysis ai_chat smart_bin_assign",
  },
  finance: {
    engine: "Finance",
    reads: "get_revenue_report get_financial_kpis forecast_cashflow",
    writes: "create_invoice send_invoice record_payment cancel_invoice mark_overdue create_payment_plan create_recurring_invoice issue_credit_note record_expense send_reminder analyze_finances",
  },
  sales: {
    engine: "Sales",
    reads: "list_customers get_customer_detail",
    writes: "qualify_lead generate_message suggest_reply generate_proposal save_and_send convert_proposal_to_invoice auto_score_deal generate_insights",
  },
  collections: {
    engine: "Collections",
    reads: "",
    writes: "risk_score generate_reminder propose_settlement create_collection_plan route_assignment analyze_portfolio detect_payment_intent recommend_strategy record_promise_to_pay prioritize_worklist",
  },
  support: {
    engine: "SupportEngine",
    reads: "check_sla predict_sla_risk",
    writes: "create_ticket_direct send_reply resolve_session process_follow_up detect_duplicate triage_score suggest_agent_reply summarize_for_handoff",
  },
  hr: {
    engine: "Hr",
    reads: "list_leaves",
    writes: "analyze_workload generate_insights optimize_tasks summarize_discussion request_leave decide_leave",
  },
  time: {
    engine: "Time",
    reads: "get_stats list_events get_dashboard",
    writes: "log_time analyze_workload suggest_tasks generate_daily_plan breakdown_project chat connect_calendar create_event update_event delete_event suggest_free_slots suggest_time_blocks apply_reschedule_proposal reject_reschedule_proposal",
  },
  marketing: {
    engine: "Marketing",
    reads: "get_stats",
    writes: "generate_content generate_image generate_carousel generate_batch build_campaign suggest_reply publish_post schedule_post sync_insights publish_campaign pause_campaign delete_campaign",
  },
  reputation: {
    engine: "Reputation",
    reads: "dashboard_overview get_timeline get_alerts get_mentions list_competitors get_rim_dashboard",
    writes: "calculate_score detect_crises generate_recommendations analyze_sentiment update_alert generate_response generate_report add_competitor remove_competitor competitor_auto_discovery detect_semantic_drift trigger_recovery hunt_competitor_vulnerability analyze_feature_gap monitor_pricing predict_strike track_outcome update_learning",
  },
  "google-scoring": {
    engine: "GoogleScoring",
    reads: "get_dashboard get_history get_tasks",
    writes: "setup_profile update_gbp_checklist calculate_score run_audit update_task generate_tasks",
  },
  legal: {
    engine: "Legal",
    reads: "list_conversations get_conversation get_taxonomy list_documents",
    writes: "chat review_document analyze_contract",
  },
  "business-intel": {
    engine: "BusinessIntel",
    reads: "",
    writes: "generate_insights generate_report ask_assistant",
  },
  "call-center": {
    engine: "CallCenter",
    reads: "get_dashboard list_calls get_call get_agent_config",
    writes: "ingest_call save_agent_config analyze_call",
  },
  automations: {
    engine: "Automations",
    reads: "list_rules get_rule get_dashboard get_activity_log",
    writes: "create_rule update_rule toggle_rule delete_rule execute_automation",
  },
  usage: {
    engine: "Usage",
    reads: "summary by_function daily_trend",
    writes: "",
  },
};

export interface OpenEngine {
  engine: string;
  reads: string[];
  actions: string[];
}

const words = (list: string): string[] => list.split(" ").filter(Boolean);

export const SURFACE: Record<string, OpenEngine> = Object.fromEntries(Object.entries(OPEN).map(([slug, e]) => [slug, { engine: e.engine, reads: words(e.reads), actions: [...words(e.reads), ...words(e.writes)] }]));
