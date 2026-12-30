/** Which section an address of the API belongs to. What is not here is shared by all of them, or belongs to the account. */
const OF_PATH: [RegExp, string][] = [
  [/^sales(\/|$)/, "sales"], [/^catalog(\/|$)/, "products"], [/^stock(\/|$)/, "warehouse"], [/^finance(\/|$)/, "finance"], [/^collections(\/|$)/, "collections"], [/^hr(\/|$)/, "hr"], [/^time(\/|$)/, "time"],
  [/^legal(\/|$)/, "legal"], [/^support(\/|$)/, "support"], [/^calls(\/|$)/, "call-center"], [/^website(\/|$)/, "website"], [/^reputation(\/|$)/, "reputation"], [/^google(\/|$)/, "google-scoring"],
  [/^automations(\/|$)/, "automations"], [/^agent(\/|$)/, "agent"], [/^(marketing|strategy|ads|(ads|meta-ads|tiktok-ads|linkedin-ads|twitter-ads|google-ads)-manager)(\/|$)/, "marketing"],
  [/^usage(\/(?!mine)|$)/, "usage"], [/^business-intel(\/|$)/, "business-intel"], [/^(operations|inbox)(\/|$)/, "operations-hub"],
];
/** The lists every section shares stay readable, because others choose from them; what a closed section owns cannot be written. */
const OF_RECORD: Record<string, string> = {
  deals: "sales", activities: "sales", quotes: "finance", invoices: "finance", recurring: "finance", tax_rates: "finance", budgets: "finance", expenses: "finance", tickets: "support", macros: "support", calls: "call-center",
  appointments: "call-center", shifts: "hr", referrals: "hr", jobs: "hr", candidates: "hr", papers: "hr", appraisals: "hr", warehouses: "warehouse", suppliers: "warehouse", purchases: "warehouse", documents: "legal", templates: "legal",
  obligations: "legal", campaigns: "marketing", emails: "marketing", optouts: "marketing", reports: "marketing", competitors: "reputation", reviews: "reputation", pages: "website",
};

export function sectionOf(path: string, writes: boolean): string | null {
  const rest = path.replace(/^\/api\//, "");
  if (rest === path) return null;
  const record = /^records\/(\w+)/.exec(rest)?.[1];
  if (record) return writes && Object.hasOwn(OF_RECORD, record) ? OF_RECORD[record] : null;
  const section = OF_PATH.find(([pattern]) => pattern.test(rest))?.[1] ?? null;
  // Its page is on every screen, and asks first whether the agent is open.
  return section === "agent" && !writes ? null : section;
}
