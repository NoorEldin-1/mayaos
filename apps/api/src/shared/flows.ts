/** The drawing of an automation. The server checks and runs it, the screen draws it. */
export const NODE_TYPES = ["trigger", "action", "router", "filter", "transform", "iterator", "aggregator"] as const;
export type NodeType = (typeof NODE_TYPES)[number];
export const OPERATORS = ["eq", "neq", "gt", "gte", "lt", "lte", "contains", "not_contains", "starts_with", "ends_with", "regex", "exists", "is_empty", "is_not_empty", "in"] as const;
export type Operator = (typeof OPERATORS)[number];
export const GROUP_OPS = ["and", "or", "not"] as const;
export const CHECK_TYPES = ["keyword", "amount_gte", "amount_lte", "days_overdue_gte", "always"] as const;
export const AGGREGATES = ["array", "join", "csv", "merge", "count", "sum", "group_by"] as const;
export const FREQUENCIES = ["hourly", "daily", "weekly", "monthly"] as const;
export const TRIGGER_TYPES = ["manual", "scheduled", "webhook", "event"] as const;
export const LOOP_MAX = 1000;

/** A simple check, one field against a value, or a group of any of them. */
export type FlowCondition =
  | { type: (typeof CHECK_TYPES)[number]; value: unknown }
  | { field: string; operator: Operator; value: unknown }
  | { op: (typeof GROUP_OPS)[number]; rules: FlowCondition[] };

export type FlowNode = {
  key: string;
  type: NodeType;
  tool?: string;
  inputs?: Record<string, unknown>;
  config?: Record<string, unknown>;
  position?: { x: number; y: number };
};
export type FlowEdge = { source: string; target: string; sourceHandle?: string; targetHandle?: string; condition?: FlowCondition };
export type FlowGraph = { nodes: FlowNode[]; edges: FlowEdge[] };

/** What happened to one node of a run. */
export type NodeResult = {
  type?: string;
  tool?: string;
  status: string;
  summary?: string | null;
  reason?: string | null;
  detail?: string | null;
  input?: unknown;
  output?: unknown;
  branches_taken?: string[];
  iterations?: number;
};

/** From the start to the end; what stands in a circle is left out. */
export function inOrder({ nodes, edges }: FlowGraph): string[] {
  const waiting = new Map(nodes.map((n) => [n.key, 0]));
  const next = new Map<string, string[]>();
  for (const { source, target } of edges) {
    if (!waiting.has(source) || !waiting.has(target)) continue;
    next.set(source, [...(next.get(source) ?? []), target]);
    waiting.set(target, waiting.get(target)! + 1);
  }
  const queue = [...waiting].filter(([, n]) => n === 0).map(([k]) => k);
  for (let i = 0; i < queue.length; i++) {
    for (const t of next.get(queue[i]) ?? []) {
      waiting.set(t, waiting.get(t)! - 1);
      if (waiting.get(t) === 0) queue.push(t);
    }
  }
  return queue;
}

/** Columns by how far a node is from the start, rows inside each column. */
export function laidOut(graph: FlowGraph): FlowGraph {
  const depth = new Map(graph.nodes.map((n) => [n.key, 0]));
  for (const key of inOrder(graph)) for (const e of graph.edges) if (e.source === key && depth.has(e.target)) depth.set(e.target, Math.max(depth.get(e.target)!, depth.get(key)! + 1));
  const rows = new Map<number, number>();
  return {
    nodes: graph.nodes.map((n) => {
      const d = depth.get(n.key)!;
      const row = rows.get(d) ?? 0;
      rows.set(d, row + 1);
      return { ...n, position: { x: 40 + d * 260, y: 40 + row * 130 } };
    }),
    edges: graph.edges,
  };
}

/** What a workspace can wait for, with the fields that each brings along. */
export const FLOW_EVENTS: { key: string; label: [string, string]; module: string; fields: string[] }[] = [
  { key: "lead.created", label: ["New lead", "عميل محتمل جديد"], module: "sales", fields: ["id", "name", "email", "phone", "lead_number", "source", "status"] },
  { key: "deal.won", label: ["Deal won", "صفقة مكسوبة"], module: "sales", fields: ["id", "title", "amount", "stage", "customer"] },
  { key: "deal.lost", label: ["Deal lost", "صفقة خاسرة"], module: "sales", fields: ["id", "title", "amount", "stage", "customer", "text"] },
  { key: "customer.converted", label: ["Somebody became a customer", "شخص أصبح عميلًا"], module: "sales", fields: ["id", "name", "email", "phone", "total_spend"] },
  { key: "order.confirmed", label: ["Order confirmed", "طلب مؤكد"], module: "products", fields: ["id", "order_number", "total", "currency", "customer"] },
  { key: "order.paid", label: ["Order paid", "طلب مدفوع"], module: "products", fields: ["id", "order_number", "total", "currency", "customer"] },
  { key: "stock.low", label: ["Stock is low", "مخزون منخفض"], module: "products", fields: ["product_id", "name", "amount"] },
  { key: "conversation.created", label: ["New conversation", "محادثة جديدة"], module: "operations-hub", fields: ["id", "channel", "contact_name", "contact_id"] },
  { key: "message.received", label: ["Message received", "رسالة واردة"], module: "operations-hub", fields: ["conversation_id", "channel", "content", "contact_name"] },
  { key: "task.created", label: ["Task created", "مهمة جديدة"], module: "operations-hub", fields: ["id", "task_title", "status", "due_date"] },
  { key: "ticket.created", label: ["Ticket opened", "تذكرة جديدة"], module: "support", fields: ["id", "ticket_number", "summary", "category", "priority", "status", "customer_name"] },
  { key: "ticket.solved", label: ["Ticket solved", "تذكرة محلولة"], module: "support", fields: ["id", "ticket_number", "summary", "category", "priority", "status", "customer_name"] },
  { key: "invoice.sent", label: ["Invoice sent", "فاتورة مرسلة"], module: "finance", fields: ["id", "invoice_number", "total", "currency", "customer"] },
  { key: "invoice.overdue", label: ["Invoice overdue", "فاتورة متأخرة"], module: "finance", fields: ["id", "invoice_number", "amount", "days_overdue", "customer"] },
  { key: "invoice.paid", label: ["Invoice paid", "فاتورة مدفوعة"], module: "finance", fields: ["id", "invoice_number", "total", "currency", "customer"] },
  { key: "contract.ending", label: ["Contract ends soon", "عقد ينتهي قريبًا"], module: "legal", fields: ["document_id", "name", "title"] },
  { key: "review.negative", label: ["Negative review", "تقييم سلبي"], module: "reputation", fields: ["review_id", "name", "text", "title"] },
  { key: "appointment.booked", label: ["Appointment booked", "موعد محجوز"], module: "time", fields: ["name", "title", "email", "phone", "text"] },
  { key: "site.down", label: ["A website is down", "موقع متوقف"], module: "website", fields: ["monitor_id", "name", "title", "text"] },
];

export type FlowTemplate = { key: string; name: [string, string]; description: [string, string]; trigger_type: "manual" | "scheduled" | "event"; trigger_config?: Record<string, unknown>; graph: FlowGraph };
const start = (y = 60, config?: Record<string, unknown>): FlowNode => ({ key: "trigger", type: "trigger", ...(config ? { config } : {}), position: { x: 40, y } });
const act = (key: string, tool: string, inputs: Record<string, unknown>, x: number, y = 60): FlowNode => ({ key, type: "action", tool, inputs, position: { x, y } });

/** Ready drawings to open, change and save. */
export const FLOW_TEMPLATES: FlowTemplate[] = [
  {
    key: "daily_ai_post", name: ["A post every day", "منشور كل يوم"], description: ["The AI writes a post and makes a picture for it, kept as a draft.", "الذكاء الاصطناعي يكتب منشورًا ويصمم له صورة، ويُحفظ كمسودة."], trigger_type: "scheduled", trigger_config: { frequency: "daily" },
    graph: {
      nodes: [start(), act("text", "marketing.generate_content", { topic: "daily promotion for our business", platform: "instagram" }, 300), act("img", "marketing.generate_image", { topic: "daily promotion for our business", platform: "instagram", post_id: "{{nodes.text.post_id}}" }, 560)],
      edges: [{ source: "trigger", target: "text" }, { source: "text", target: "img" }],
    },
  },
  {
    key: "lead_followup", name: ["Follow up a lead", "متابعة عميل محتمل"], description: ["Makes an important task to call the new lead.", "ينشئ مهمة مهمة للتواصل مع العميل المحتمل الجديد."], trigger_type: "manual",
    graph: { nodes: [start(), act("task", "ops.create_task", { task_title: "Follow up with the new lead", task_priority: "high" }, 300)], edges: [{ source: "trigger", target: "task" }] },
  },
  {
    key: "welcome_whatsapp", name: ["Welcome on WhatsApp", "ترحيب على واتساب"], description: ["Sends an approved WhatsApp template to a number.", "يرسل قالب واتساب معتمدًا إلى رقم."], trigger_type: "manual",
    graph: { nodes: [start(), act("wa", "omni.send_whatsapp", { to: "", template: "hello_world", language: "en_US" }, 300)], edges: [{ source: "trigger", target: "wa" }] },
  },
  {
    key: "email_notification", name: ["Send an email", "إرسال بريد"], description: ["Sends one email to an address.", "يرسل رسالة بريد واحدة إلى عنوان."], trigger_type: "manual",
    graph: { nodes: [start(), act("mail", "omni.send_email", { to: "", subject: "Update from our team", body: "Hello, here is an update..." }, 300)], edges: [{ source: "trigger", target: "mail" }] },
  },
  {
    key: "lead_task_and_email", name: ["A task and an email together", "مهمة وبريد معًا"], description: ["Two branches at once: a task for the team and an email.", "فرعان في وقت واحد: مهمة للفريق ورسالة بريد."], trigger_type: "manual",
    graph: {
      nodes: [
        start(120), { key: "r1", type: "router", config: { branches: [{ id: "b1", label: "Task" }, { id: "b2", label: "Email" }] }, position: { x: 300, y: 120 } },
        act("task", "ops.create_task", { task_title: "Review the new lead", task_priority: "normal" }, 560, 40), act("mail", "omni.send_email", { to: "", subject: "New lead received", body: "A new lead just came in." }, 560, 200),
      ],
      edges: [{ source: "trigger", target: "r1" }, { source: "r1", target: "task", sourceHandle: "b1" }, { source: "r1", target: "mail", sourceHandle: "b2" }],
    },
  },
];
