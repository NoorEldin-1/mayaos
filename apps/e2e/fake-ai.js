// Stands in for the AI service in tests: answers at once, costs nothing, and says the same thing every time.
const { createServer } = require("node:http");

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const parse = (text) => { try { return JSON.parse(text); } catch { return {}; } };

/** [words of the instructions, answer made from the data] */
const ANSWERS = [
  // The telephone: the next sentence, and afterwards what the call was about.
  ["This is a live phone call", (_d, raw) => (/deliver/i.test(raw) ? "Yes, we deliver every morning." : "أهلًا، كيف أساعدك؟")],
  ["Analyze this voice call transcript", () => ({ summary: "The caller asked about delivery on Friday.", sentiment: "mixed", intent: "delivery", category: "Delivery", criticality: "important", tags: ["friday"], action_items: [{ title: "Tell them the Friday hours", description: "Call before noon" }], module_routing: "ticketing" })],
  // One sentence of these holds a number that nobody counted.
  ["Given these numbers of the whole business", (d) => ({ summary: `Open deals are worth ${d.snapshot.sales.pipeline_value ?? 0}. Next month brings 987654.`, insights: ["The deals are the main thing"], recommendations: ["Call the open deal"] })],
  ["Write a business report", () => ({ executive_summary: "A quiet start.", highlights: ["The first deal is there"], risks: ["One deal carries everything"], recommendations: ["Find a second one"] })],
  ["You are the adviser of this business", (_d, _raw, system) => `The open deals are worth ${/"pipeline_value":(\d+)/.exec(system)?.[1]}.`],
  // One step that exists and one that the AI made up.
  // The legal library: what a question is about, an answer from the articles that were given, and a document beside them.
  ["You sort legal questions", (_d, raw) => ({ category: /stole|سرق/.test(raw) ? "criminal" : "safe", confidence: 0.95, topics: [], language: /[\u0600-\u06ff]/.test(raw) ? "ar" : "en" })],
  ["You are a careful legal information assistant", (_d, _raw, system) => {
    const [, id, text] = /\[chunk_id:([^\]]+)\][^\n]*\n([^\n]+)/.exec(system) ?? [];
    return { answer: `The library says: ${text}`, needs_lawyer: false, citations: [{ chunk_id: id, quoted_text: text }, { chunk_id: "made-up", quoted_text: "An article nobody wrote" }] };
  }],
  ["You check a business document", (_d, _raw, system) => {
    const id = /\[chunk_id:([^\]]+)\]/.exec(system)?.[1];
    return { document_summary: "A contract with a supplier.", overall_assessment: "needs_review", concerns_flagged: [{ clause_reference: "Clause 1", concern_type: "conflict_with_law", description: "It may end without notice.", severity: "high", suggested_action: "Add the notice." }, { concern_type: "ambiguous", description: "It does not say which goods.", severity: "low" }], suggested_edits: [{ clause: "Clause 1", current_text: "without notice", suggested_text: "with a written notice", reasoning: "Kinder to both" }], citations: id ? [{ chunk_id: id, quoted_text: "" }] : [] };
  }],
  ["You cut a legal document", (_d, raw) => ({ document_summary: "A short law.", chunks: raw.split(/\n{2,}/).map((t, i) => ({ article_number: `Article ${i + 1}`, original_text: t })) })],
  ["Suggest official government sources", () => ({ results: [{ title: "Bureau of laws", url: "https://laws.example.gov/labour", snippet: "All laws in one place", domain_score: "official", confidence: 0.8 }] })],
  // A site: its outline, then its words, then one change to them.
  ["You plan websites", (d, _raw, system) => (/ in Arabic/.test(system)
    ? { name: "محمصة النيل", tagline: "قهوة طازجة للمكاتب", brand: { primary: "#115e59", accent: "#b45309", font: "Cairo" }, tone: "ودود وبسيط", pages: [{ title: "الرئيسية", slug: "home", nav_label: "الرئيسية", purpose: "يعرف الزائر ما نقدمه", sections: [{ type: "hero", summary: "ترحيب" }, { type: "faq", summary: "أسئلة عن التوصيل" }, { type: "contact", summary: "نموذج تواصل" }] }] }
    : { name: "Nile Roasters", tagline: "Fresh coffee for offices", brand: { primary: "#115e59", accent: "#b45309", font: "Manrope" }, tone: "warm and plain", pages: [{ title: "Home", slug: "home", nav_label: "Home", purpose: "Says what we do", sections: [{ type: "hero", summary: `Opens with ${d.description.slice(0, 40)}` }, { type: "features", summary: "What we roast" }, { type: "faq", summary: "Delivery questions" }, { type: "contact", summary: "A form to write to us" }] }] })],
  ["You are an expert website designer", (d, _raw, system) => {
    const ar = / in Arabic/.test(system);
    const full = {
      hero: { type: "hero", variant: "split", heading: ar ? "قهوة طازجة لمكتبك" : "Fresh coffee for your office", subheading: ar ? "نحمصها كل صباح" : "Roasted every morning", cta: { label: ar ? "اطلب الآن" : "Order now", href: "#contact" }, image_prompt: "Coffee beans on a wooden table" },
      features: { type: "features", heading: "What we roast", items: [{ icon: "star", title: "House beans", body: "Dark and round" }, { icon: "truck", title: "Delivery", body: "Before nine" }] },
      faq: { type: "faq", heading: ar ? "أسئلة" : "Questions", items: [{ question: ar ? "هل توصلون؟" : "Do you deliver?", answer: ar ? "نعم كل صباح" : "Every morning" }] },
      contact: { type: "contact", heading: ar ? "راسلنا" : "Write to us", cta: { label: ar ? "إرسال" : "Send it" } },
    };
    const wanted = d.starter?.pages?.[0]?.sections?.map((s) => s.type).filter((t) => full[t]) ?? Object.keys(full);
    return { name: ar ? "محمصة النيل" : "Nile Roasters", brand: { primary: "#115e59", accent: "#b45309", font: ar ? "Cairo" : "Manrope" }, pages: [{ title: ar ? "الرئيسية" : "Home", slug: "home", nav_label: ar ? "الرئيسية" : "Home", sections: wanted.map((t) => full[t]) }] };
  }],
  ["You edit websites", (d) => ({ name: d.name, brand: d.brand, pages: d.pages.map((p, i) => (i ? p : { ...p, sections: p.sections.map((s) => (s.type === "hero" ? { ...s, heading: /title (.+)/.exec(d.instruction)?.[1] ?? "Sharper words" } : s)) })), note: "I changed the title." })],
  ["You design automations for a business platform", () => ({ graph: { nodes: [{ key: "trigger", type: "trigger" }, { key: "tell", type: "action", tool: "step.notify", inputs: { text: "New task: {{trigger.task_title}}" } }, { key: "pay", type: "action", tool: "bank.transfer", inputs: {} }], edges: [{ source: "trigger", target: "tell" }, { source: "tell", target: "pay" }] } })],
  ["You configure ONE step of an automation", (_d, raw) => ({ inputs: { task_title: `Call about: ${raw}`, task_priority: "high", made_up: "x" } })],
  ["Given a weekly content theme", (_d, raw) => ({ topics: [1, 2, 3].map((n) => `${/Theme: (.*)/.exec(raw)?.[1]}, day ${n}`) })],
  ["TASK: suggest_reply", () => ({ reply_suggestion: "It is ten pounds. Come and see us!", detected_lead: true, lead_intent_signals: ["Asked the price"], sentiment_assessment: "positive", follow_up_action: "route_to_sales" })],
  ["TASK: build_campaign", (_d, raw) => ({ name: `Campaign for ${/Product\/Topic: (.*)/.exec(raw)?.[1]}`, ads: ["pain_point", "social_proof", "urgency"].map((angle, i) => ({ headline: `Ad idea ${i + 1}`, primary_text: `Reason ${i + 1} to try ${/Product\/Topic: (.*)/.exec(raw)?.[1]}`, description: "Fresh today", cta: "SHOP_NOW", angle, image_prompt: "A warm cup" })) })],
  ["TASK: generate_carousel", (_d, raw) => ({ caption: `Swipe through ${/Topic: (.*)/.exec(raw)?.[1]}`, hashtags: ["swipe"], slides: ["Hook", "Value", "Order today"].map((title, i) => ({ slide_number: i + 1, title, key_message: `Message ${i + 1}`, image_prompt: `Scene ${i + 1}` })) })],
  ["TASK: generate_content_plan", (_d, raw) => ({ posts: Array.from({ length: Number(/plan of (\d+) posts/.exec(raw)?.[1] ?? 1) }, (_, i) => ({ post_index: i + 1, sub_topic: `Planned idea ${i + 1}`, pillar: ["Beans", "Baristas", "Guests"][i % 3], format: "single_image", hook_angle: "insight" })) })],
  ["TASK: generate_plan ---", () => ({ ideas: [{ title: "Outlined idea", hook: "Look", post_type: "image" }] })],
  ["BRAND CONSTRAINTS", (_d, raw) => { const topic = /TOPIC: (.*)/.exec(raw)?.[1]; return { caption: `Good news: ${topic}`, hashtags: ["fresh", "beans"], cta: "Order now", variation2: `Did you hear? ${topic}`, variation3: `Only this week: ${topic}` }; }],
  ["Rank the free slots for this work", () => ({ ranked: [{ index: 1, focus_score: 0.9, matches_pattern: true, reasoning: "Quiet and early" }, { index: 0, focus_score: 0.6, matches_pattern: false, reasoning: "Also free" }] })],
  ["For each planned block write one sentence", (d) => ({ reasonings: Object.fromEntries(d.blocks.map((b) => [b.temp_id, "Keeps the week balanced"])) })],
  ["For each issue propose ONE concrete change", () => ({ proposals: [] })],
  ["Write a look back of 100 to 150 words", () => ({ qualitative_summary: "Most of the week went to meetings.", recommendations: ["Keep a morning free", "Shorten the calls", "Take a break at noon"] })],
  ["explain why these are the next best tasks", () => "The most urgent one comes first."],
  ["Build a realistic plan with times for a workday", (d) => ({ blocks: d.slice(0, 2).map((t, i) => ({ task: t.title, hours: 1.5, start: `${String(9 + 2 * i).padStart(2, "0")}:00` })), total_hours: 3, notes: "Leave an hour for surprises" })],
  ["Break this project into 3 to 10 smaller tasks", () => ({ subtasks: [{ title: "Choose the furniture", estimate_hours: 4, notes: "Two suppliers" }, { title: "Paint the walls", estimate_hours: 8, notes: "" }, { title: "Hang the sign", estimate_hours: 2, notes: "" }], total_estimate_hours: 14 })],
  ["You help with time and planning", (_d, raw) => `Start small. You asked: ${raw}`],
  ["Given the hours each person wrote down against their capacity", (d) => ({ assessment: `${d.employees.length} people wrote hours down.`, over_utilized: [], under_utilized: d.employees.map((e) => e.employee), recommendations: ["Give them the next job"] })],
  ["Given the numbers of the team", (d) => ({ summary: "The team is steady.", insights: [`${d.headcount} people work here`], recommendations: ["Plan the shifts"] })],
  ["Given the active tasks of each employee", () => ({ assessment: "The work is shared well.", overloaded: [], underloaded: [], recommendations: ["Keep it so"] })],
  ["Suggest which tasks to give to whom", (d) => ({ suggestions: d.unassigned.map((t) => ({ task: t.title, from: "", to: d.workload.employees.at(-1)?.name ?? "", reason: "Has the least to do" })) })],
  ["Summarize this discussion or review", () => ({ summary: "The shop opens at nine.", key_points: ["Nine o'clock"], action_items: ["Tell the team"], sentiment: "positive" })],
  ["Extract action items and decisions", () => ({ summary: "They agreed on a day.", tasks: [{ title: "Book the courier", priority: "high" }], decisions: ["Deliver on Sunday"] })],
  ["Extract the actionable tasks", () => ({ tasks: [{ title: "Book the courier", priority: "high" }] })],
  ["Write a SHORT summary of the meeting", () => "They deliver on Sunday."],
  ["You analyse the money of this business", (d) => ({ insights: [`${d.late.length} invoices are late`], recommendations: ["Call the late ones"], revenue_forecast: "Steady", kpis: {} })],
  ["Draft an invoice from the brief", (_d, raw) => ({ invoice_text: "For the work below", line_items: [{ description: /Brief: (.*)/.exec(raw)?.[1], quantity: 2, unit_price: 150 }], smart_notes: "Thank you" })],
  ["Write a concise summary of the finances", (d) => `The customers still owe ${d.kpis.outstanding}.`],
  ["Score the risk that this debtor", () => ({ risk_score: 75, risk_factors: { payment_history: "Paid late twice" }, recommended_action: "Offer a plan", predicted_days_to_pay: 25 })],
  ["payment reminder to this customer", (d) => ({ subject: "Your invoice", message: `Hello ${d.customer}, please settle invoice ${d.invoice}.`, follow_up_days: 3 })],
  ["Suggest a discount that settles", () => ({ discount_pct: 10, rationale: "They answer quickly" })],
  ["what kind of person should follow this case", () => ({ reason: "Knows the customer", confidence: 0.8 })],
  ["Analyse these debts", (d) => ({ summary: `${d.open_cases} open debts`, predicted_recovery_30d: 100, predicted_recovery_60d: 200, predicted_recovery_90d: 300, recommendations: ["Start with the largest"] })],
  ["Classify the message of a debtor", () => ({ intent: "promise", promise_date: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10), promise_amount: 250, sentiment: "positive" })],
  ["Recommend how to collect this debt", () => ({ strategy: "payment_plan", reason: "They can pay in parts", confidence: 0.7, suggested_next: "Offer three parts" })],
  ["You analyse the supply of a warehouse", (d) => ({ summary: `Looked at ${d.dashboard.total_skus} items`, predictions: [{ sku: d.low_stock[0]?.sku ?? "NONE", predicted_demand: 60, confidence: 0.8 }], recommendations: ["Order before the holiday"] })],
  ["You look for what is wrong in a warehouse", () => ({ risk_score: 35, summary: "One thing looks odd", anomalies: [{ type: "loss", description: "Two pieces are missing", severity: "low" }], recommendations: [] })],
  ["You are an expert in the space of a warehouse", () => ({ overall_efficiency: 70, summary: "There is room", suggestions: ["Use the upper shelf"], recommendations: [] })],
  ["You buy for a warehouse", (d) => ({ summary: "Buy soon", reorder_list: d.low_stock.map((i) => ({ sku: i.sku, quantity: 30, reason: "Runs low" })), total_estimated_cost: 1500, recommendations: [] })],
  ["You answer questions about the warehouse of this business", (_d, raw) => `You have ${/"total_stock":(\d+)/.exec(raw)?.[1]} pieces.`],
  ["You decide where goods lie in a warehouse", (d) => ({ assignments: d.items.flatMap((i) => { const bin = d.bins.find((b) => b.warehouse === i.warehouse); return bin ? [{ sku: i.sku, bin_code: bin.bin_code }] : []; }) })],
  ["You manage this warehouse", () => ({ health_score: 80, summary: "Mostly fine", critical_issues: [], recommendations: [], actions: [{ type: "alert", confidence: 0.9, reason: "Count the cold room", sku: "" }, { type: "reorder", confidence: 0.95, reason: "Buy more beans", sku: "BN1" }] })],
  ["You manage a warehouse and write what the team must know", (d) => ({ health_score: 75, summary: `${d.dashboard.total_stock} pieces this morning`, highlights: ["Sales are steady"], action_items: ["Call the supplier"], risks: [] })],
  ["Score this sales lead", (_d, raw) => ({ score: /Source: referral/.test(raw) ? 85 : 45, reasoning: "Came with a clear need", next_steps: ["Call them today"] })],
  ["Write one sales outreach message", (_d, raw) => ({ subject: "A quick hello", message: `Hello ${/Customer: (.*?) Product:/.exec(raw)?.[1]}, shall we talk?` })],
  ["Write a note of one or two sentences for the team", () => "They care about the price. Stress what is included."],
  ["Draft a sales proposal", (_d, raw) => ({ proposal_text: `Our offer for ${/Product: (.*?) Needs:/s.exec(raw)?.[1]}`, price_suggestion: 900, line_items: [{ description: "Weekly beans", quantity: 10, unit_price: 90 }] })],
  ["Score how likely it is to win this deal", () => ({ win_probability: 0.72, confidence: 0.8, recommended_action: "Send the proposal this week", risk_factors: ["No date yet"], score_breakdown: [], reasoning: "Active" })],
  ["Read these numbers of a sales pipeline", (d) => ({ summary: `You have ${d.open_deals} open deals`, insights: ["Hot leads wait"], recommendations: ["Call the hot leads first"] })],
  ["You coach a salesperson", (d) => ({ next_step: `Call about ${d.deal.title}`, why: `The deal is at ${d.deal.stage}`, message: `Hello ${d.contact?.name ?? "there"}, shall we talk tomorrow?` })],
  ["Write a job description", (d) => `We are looking for a ${d.title}. Notes: ${d.notes ?? "none"}`],
  ["compare a CV with a job", (d) => ({ score: 82, summary: `Fits ${d.job.title}`, strengths: ["Five years in shops"], gaps: ["No stock experience"], questions: ["How do you handle a long queue?"] })],
  ["You draft business documents", (d) => `1. Parties: ${d.first_party} and ${d.second_party ?? "[second party]"}.\n2. Terms: ${d.terms}\n3. Start: [start date]`],
  ["You review a contract", (d, raw) => ({ summary: `Read ${raw.length} letters`, risks: [{ level: "high", clause: "1.", problem: "No end date", suggestion: "Ask for an end date" }, { level: "low", clause: "", problem: "No contact person", suggestion: "" }], missing: ["Termination"], dates: ["Renewal in a year"] })],
  ["Score how this customer feels", (d) => (/thank/i.test(d.message) ? { score: 8, signals: [] } : { score: 2, signals: ["cancel_intent", "refund_demand"] })],
  ["win them back", () => ({ offer_type: "gift", message_body: "We are sorry about this. A gift worth 900 EGP waits for you. Please give us another chance." })],
  ["complaints about another business", () => ({ type: "outage", severity: 8, summary: "Orders do not arrive.", confidence: 0.8 })],
  ["have trouble", (d, raw, system) => ({ recommended_action: "switch_campaign", ad_copy_variants: ["Leave Brew Bros today", "Coffee that arrives, every morning"], targeting_keywords: ["coffee delivery"], estimated_budget: { min: 200, max: 400 } })],
  ["what customers praise", () => ({ gaps: [{ name: "Live tracking", category: "ui", market_desirability: 0.9, competitor_prevalence: 0.9, strategic_fit: 0.9, mentions_count: 3, competitors_with_feature: ["Brew Bros"], suggested_action: "build", reasoning: "People like to know where their order is." }] })],
  ["likely compete with this one", () => ({ candidates: [{ name: "Bean House", domain: "beanhouse.example", competition_type: "direct", relevance_score: 0.9, size_match: "similar" }, { name: "Far Away Tea", relevance_score: 0.2 }] })],
  ["promises with what its customers", () => ({ gap_keywords: ["late", "cold"], suggested_actions: ["deliver_faster"] })],
  ["score the reputation of the business", () => ({ reputation_score: 71, trust_score: 74, satisfaction_score: 66, communication_score: 58, crisis_risk: "medium", summary: "People like the coffee and wait too long. Sales grew by 912 percent.", top_strengths: ["The coffee"], top_weaknesses: ["The waiting"] })],
  ["Assess these signals for a reputation crisis", () => ({ crises: [{ type: "response_delay", severity: "high", title: "Nobody answers the late deliveries", description: "Several people wait.", confidence: 0.9 }, { type: "quality_drop", severity: "low", title: "Maybe the cups", description: "", confidence: 0.2 }], overall_risk: "medium", summary: "Look at the waiting first." })],
  ["Give 5 to 8 recommendations", () => ({ recommendations: [{ category: "Support", priority: "high", title: "Answer within 24 hours", description: "Start with the late deliveries.", expected_impact: "Fewer angry people", effort: "low" }], executive_summary: "Speed comes first." })],
  ["reputation report about the last 30 days", () => ({ summary: "A month of waiting.", highlights: ["The coffee is liked"], risks: ["Slow answers"], recommendations: ["Answer faster"] })],
  ["A visitor answered a question", (_d, raw) => `MayaOS can help here. You chose: ${/chose: "([^"]*)"/.exec(raw)?.[1]}.`],
  ["A visitor answered some questions", (_d, raw) => `Our AI agents can keep an eye on this. It saves 73 percent. ${raw.includes("Answering customers") ? "We remember that customers write a lot." : ""}`],
  ["expert in being found on Google", (d) => ({ tasks: [{ category: "reviews", priority: "high", title: "Ask ten customers for a review", description: `The reviews part is at ${d.reviews}.`, impact_estimate: "+5 to +10", effort: "quick_win" }, { category: "gbp", priority: "low", title: "Add photos of the shop", description: "People look at photos first.", impact_estimate: "+2", effort: "moderate" }] })],
  ["Write a public reply", (d) => `Thank you ${d.author ?? "friend"}, we read every word.`],
  ["You turn an answered support ticket into a help article", (d) => ({ title: `About: ${d.subject}`, body: d.messages.filter((m) => m.from === "team").map((m) => m.text).join(" ") })],
  ["You triage an inbound customer support message", (_d, raw) => { const angry = /ruined|furious/i.test(raw); return { detected_intent: angry ? "complaint" : "question", category: "Delivery", priority: angry ? "high" : "medium", sentiment: angry ? "angry" : "neutral", ai_confidence: 0.95, requires_human: false, suggested_reply: "Your order is on its way." }; }],
  ["Summarize this support ticket", (d) => ({ summary: `They wrote about ${d.subject}`, sentiment: "neutral", attempted: ["Asked the courier"], suggested_action: "Call them today" })],
  ["The message of the customer is not clear", () => "Which order do you mean?"],
  ["Customers keep asking this question", (d) => ({ title: d.question, draft: "We answer it here: [answer]." })],
  ["next reply of a support agent", (d) => `Hello ${d.ticket.customer ?? "there"}, about "${d.ticket.subject}": ${d.articles[0]?.body ?? "a colleague will check"}`],
  ["You read customer feedback", (d) => ({ summary: `${d.length} opinions read`, actions: [{ title: "Deliver on time", why: "Several people waited" }] })],
  ["Classify customer texts", (d) => ({ items: d.map((x) => ({ i: x.i, sentiment: /late|cold|rude|متأخر/i.test(x.text) ? "negative" : /best|love|great|ممتاز/i.test(x.text) ? "positive" : "neutral", topic: /deliver|late|متأخر/i.test(x.text) ? "delivery" : "coffee" })) })],
  ["You answer the phone", phone],
  ["Summarize a phone call", (d) => { const all = d.conversation.filter((t) => t.from === "caller").map((t) => t.text).join(" "); return { summary: `Caller said: ${all.slice(0, 120)}`, wants: /broken|مكسور/i.test(all) ? "help" : "buy", answered: true, clear: true, next: false, ...(/deliver/i.test(all) ? { sentiment: "positive", criticality: "important", category: "Delivery", intent: "delivery", tags: ["friday"], action_items: [{ title: "Tell them the Friday hours" }], module_routing: "ticketing" } : {}), missing: /book/i.test(all) ? "Do you open on Friday?" : null }; }],
  ["Read a web page and classify", (d) => ({ business: `A site named ${d.title}`, category: "Example", audience: "Everyone", improvements: ["Add a phone number", "Write a description"] })],
  ["one-page website", (d) => ({ title: `${d.business.name} page`, tagline: "Fresh every week", cta: "Ask us", sections: [{ heading: "What we do", body: d.brief, items: ["Beans", "Training"] }, { heading: "Where we are", body: "Downtown", items: [] }] })],
  ["posts for a Google Business Profile", (d) => ({ posts: [1, 2, 3].map((n) => `Post ${n} from ${d.business}. Visit us today.`) })],
  ["Write the daily brief", (d) => `- Late tasks: ${d.waiting.find((w) => w.what === "tasks_late")?.count ?? 0}\n- Appointments: ${d.appointments.length}`],
  ["You write a marketing email", (d) => ({ subject: `News: ${d.brief}`.slice(0, 60), preview: "Read it in a minute", body: `Hello {{name}},\n\n${d.brief}\n\n[Have a look](https://example.com/offer)` })],
  ["You write the summary of a marketing report", (d) => `You published ${d.totals.posts} posts and got ${d.totals.engagement} engagements.`],
  ["next reply of a team member", (d) => `Hello ${d.customer}, sorry about that. We are checking it now.`],
  ["help a team understand a conversation", (d) => ({ sentiment: /late/i.test(d.messages.at(-1).text) ? "negative" : "neutral", summary: `${d.customer} wrote ${d.messages.length} messages`, wants: "The delivery", next_step: "Call the driver", reply: "The driver is on the way.", labels: [] })],
  ["You answer customers of a business in a chat", (d) => { const text = d.messages.at(-1).text; const buys = buyer(text, d) ?? wish(text, d); if (buys) return buys; const found = d.articles.find((a) => text.toLowerCase().includes(a.title.toLowerCase())); const known = found?.body ?? d.documents?.[0]; return known ? { reply: known, handover: false, reason: "" } : { reply: "", handover: true, reason: "Not in the articles" }; }],
  ["Classify the contact into ONE tag", (_d, raw) => ({ tag: /my order|late/i.test(raw) ? "existing_customer" : "new_lead", confidence: 0.8, reasoning: "Read from the message" })],
  ["You advise businesses that set up MayaOS", () => ({ suggested_goals: ["revenue", "efficiency"], suggested_kpis: ["response_time"], suggested_modules: ["marketing", "support"], suggested_brand_voice: "Friendly", suggested_target_market: "Offices that drink good coffee", tip: "Start small" })],
  ["You help people fill in one step of a setup", (_d, raw) => ({ hint: `Hint for ${/Step: (.+)/.exec(raw)[1]}`, examples: ["A first example"] })],
  ["You improve the text of one field in the setup", (_d, raw) => `Improved: ${/Current text: (.+)/.exec(raw)[1]}`],
  ["You adapt a questionnaire to one business", (_d, raw) => ({ questions: parse(raw.split("Questions to reword:\n")[1]).map((q) => ({ id: q.id, question: q.id === "voi_01" ? "One word for how Nile sounds?" : q.question })) })],
  ["Produce the identity, the voice", () => ({ brand_tagline: "Beans with a name", brand_voice_block: "Speak warmly and briefly.", domain_context: "Specialty coffee for offices", languages: ["English"], safe_language_allowed: ["Roasted this week"] })],
  ["for the AI that talks to customers", () => ({ system_marketing: "Marketing of Nile.", system_support: "Support of Nile.", system_sales: "Sales of Nile." })],
  ["for the AI that works inside the team", () => ({ system_hr: "People of Nile.", system_finance: "Finance of Nile.", system_operations: "Operations of Nile." })],
  ["You are a content strategist. Produce", () => ({ content_pillars: [{ id: "craft", name: "The Craft", weight: 1 }] })],
  ["You are a creative director", () => ({ visual_styles: [{ id: "m", name: "Morning", best_for_pillars: ["The Craft"] }], cta_library: [{ id: "t", text: "Taste it", pillar: "The Craft" }] })],
  ["You are an architect of carousels", () => ({ narrative_arc: { slide_count: 5 } })],
  ["You are an art director", () => ({ image_base_style: "Warm light", image_negative_prompt: "logos", caption_templates: { instagram: { template: "x" } } })],
  ["You are a specialist in brand compliance", () => ({ content_formats: [{ id: "a", platforms: ["instagram"] }] })],
  ["You are a social media content expert", (_d, raw) => ({ posts: [`Written: ${raw}`] })],
  ["You write short texts for a business", (d) => `Written for you: ${d.task}`],
];

/** A customer who orders in the chat. What it costs and the number of the order are never said here. */
function buyer(text, d) {
  const wants = /^I want to buy (\d+) (.+)$/.exec(text);
  const version = /^yes, place it/i.test(text) && /version (\d+)/.exec(d.order_draft ?? "")?.[1];
  const action = wants ? { type: "order_upsert", parameters: { items: [{ name: wants[2], qty: Number(wants[1]) }], customer: { name: "Buyer Basma", address: "5 Nile St, Cairo" } } } : version ? { type: "order_confirm", parameters: { version: Number(version) } } : null;
  return action && { classification: "Order", criticality_score: 0.1, confidence: 0.95, reply: "One moment.", handover: false, reason: "", suggested_actions: [action] };
}

/** Somebody who may become a customer, which a person has to approve, and somebody who is very angry. */
function wish(text, d) {
  const say = (more) => ({ criticality_score: 0.2, confidence: 0.95, reply: "", handover: false, reason: "", ...more });
  if (/^I am interested in/i.test(text)) return say({ classification: "Buying", tag: "new_lead", criticality_score: 0.85, reply: "A colleague calls you today.", suggested_actions: [{ type: "create_lead", parameters: { name: d.customer, notes: text } }] });
  if (/ruined|furious/i.test(text)) return say({ classification: "Complaint", tag: "existing_customer", suggested_actions: [{ type: "route_to_support", parameters: { summary: text, category: "Delivery", intent: "complaint", sentiment: "angry", priority: "high" } }] });
  return null;
}

/** Meta, for the page and the number of the workspace "trip": takes what is sent and has numbers for every post. */
let given = 0;
function graph(method, path) {
  if (method === "POST") return path.endsWith("/messages") ? { messages: [{ id: `wamid.out${++given}` }] } : { id: `trippage_${++given}` };
  if (path.endsWith("/insights")) return { data: [{ name: "post_total_media_view_unique", values: [{ value: 200 }] }, { name: "post_reactions_by_type_total", values: [{ value: { like: 20 } }] }] };
  return /trippage_\d+$/.test(path) ? { id: "trippage_1", shares: { count: 2 }, comments: { summary: { total_count: 1 } }, likes: { summary: { total_count: 20 } } } : { data: [] };
}

function phone(d) {
  const text = d.conversation.at(-1).text;
  const number = /\+?\d[\d ]{7,}\d/.exec(text)?.[0].replace(/ /g, "") ?? null;
  const name = /(?:my name is|اسمي) (\S+)/i.exec(text)?.[1] ?? null;
  const product = d.products.find((p) => text.toLowerCase().includes(p.name.toLowerCase()));
  if (/book/i.test(text) && d.free_times) return { reply: "Your appointment is booked.", action: "continue", name, phone: number, email: null, book: `${d.free_times[1].date} ${d.free_times[1].times[3]}` };
  if (/person|موظف/i.test(text)) return { reply: "I will pass you to a person.", action: "transfer", name, phone: number, email: null };
  if (/bye|مع السلامة/i.test(text)) return { reply: "Goodbye, thank you.", action: "end", name, phone: number, email: null };
  return { reply: product ? `${product.name} costs ${product.price}.` : number ? `Thank you ${name}, we will call ${number}.` : "What is your name and number?", action: "continue", name, phone: number, email: null };
}

/** Looks things up with the tools first, the way the real model is told to. */
function agent(messages) {
  const at = messages.findLastIndex((m) => m.role === "user");
  const asked = messages[at].content;
  const results = messages.slice(at + 1).filter((m) => m.role === "tool").map((m) => parse(m.content));
  const call = (name, args) => ({ role: "assistant", content: null, tool_calls: [{ id: `call_${results.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
  const say = (content) => ({ role: "assistant", content });
  const use = (tool, input) => call("use_tool", { tool, input });
  const [first, last] = [results[0], results.at(-1)];
  if (last?.error) return say(`I could not do that: ${last.error}`);
  const propose = (args) => (last?.status ? say("Please confirm this change.") : call("propose_action", args));
  let m;
  if ((m = /add a task to (.+)/i.exec(asked))) return propose({ action: "create", resource: "tasks", data: { title: m[1], priority: "high" } });
  if ((m = /add an expense of (\d+) for (\w+)/i.exec(asked))) return propose({ action: "create", resource: "expenses", data: { spent_on: new Date().toISOString().slice(0, 10), category: m[2], amount: Number(m[1]) } });
  if ((m = /mark the task (.+) as done/i.exec(asked))) return first ? propose({ action: "update", resource: "tasks", id: first.rows[0].id, data: { status: "done" } }) : call("find_records", { resource: "tasks", query: m[1] });
  if ((m = /draft post about (.+)/i.exec(asked))) return propose({ action: "draft_post", resource: "", data: { content: `A post about ${m[1]}` } });
  if ((m = /how many (\w+)/i.exec(asked))) return first ? say(`You have ${first.total} ${m[1]}.`) : call("find_records", { resource: m[1] });
  if ((m = /remember that (.+)/i.exec(asked))) return last?.status ? say("I will keep that in mind.") : use("memory.remember", { fact: m[1] });
  if ((m = /add a lead named (\w+) and remind me to (.+)/i.exec(asked))) return last?.status ? say("Two steps, have a look.") : { role: "assistant", content: null, tool_calls: [use("sales.create_lead", { name: m[1], phone: "+201055500011" }), use("ops.create_task", { task_title: m[2] })].map((x, i) => ({ ...x.tool_calls[0], id: `call_${i}` })) };
  if ((m = /start the week with (\w+)/i.exec(asked))) {
    if (last?.status) return say("Three steps, have a look.");
    const number = String([...m[1]].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 100_000, 7)).padStart(5, "0");
    const steps = [use("sales.create_lead", { name: m[1], phone: `+2010666${number}` }), use("ops.create_task", { task_title: `Call ${m[1]}` }), use("support.create_ticket", { customer_name: m[1], subject: `Welcome ${m[1]}`, message_content: "A first look together" })];
    return { role: "assistant", content: null, tool_calls: steps.map((x, i) => ({ ...x.tool_calls[0], id: `call_${i}` })) };
  }
  if ((m = /delete the lead (\w+)/i.exec(asked))) return last?.status ? say("Shall I delete it?") : first ? use("sales.delete_lead", { lead_id: first.customers[0].customer_id }) : use("sales.find_customer", { q: m[1] });
  if (/which record is open/i.test(asked)) return say(`Open now: ${/"name":"([^"]+)"/.exec(/CURRENT PAGE.*/.exec(messages[0].content)?.[0] ?? "")?.[1] ?? "nothing"}`);
  if (/take me to finance/i.test(asked)) return last?.status ? say("Here it is.") : use("client.navigate", { path: "/finance" });
  if (/sales report/i.test(asked)) return first ? say(`Open deals: ${first.open.count}`) : call("report", { name: "sales" });
  if (/attention/i.test(asked)) return first ? say(`Waiting for you: ${first.attention.map((a) => `${a.key} ${a.count}`).join(", ") || "nothing"}.`) : call("overview", {});
  return say(`You said: ${asked}`);
}

/** Texts that share words get vectors that look alike, which is all a search needs. */
function vector(text) {
  const v = Array(64).fill(0);
  for (const word of String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) v[[...word].reduce((h, c) => (h * 31 + c.codePointAt(0)) % 64, 7)] += 1;
  return v;
}

createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c)).on("end", () => {
    const send = (status, json) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(json));
    if (req.url.startsWith("/graph/")) return send(200, graph(req.method, req.url.split("?")[0]));
    const { model, messages = [], tools, stream } = parse(body);
    // The word that makes the service fail, to see how the screens take it.
    if (body.includes("AI-BREAKS")) return send(500, { error: { message: "The model is overloaded" } });
    if (req.url.includes("/embeddings")) return send(200, { model, data: [parse(body).input].flat().map((text, index) => ({ index, embedding: vector(text) })), usage: { prompt_tokens: 10 } });
    if (req.url.includes("/audio/transcriptions")) return send(200, { text: "We agreed to deliver the order on Sunday." });
    if (req.url.includes("/audio/speech")) return res.writeHead(200, { "Content-Type": "audio/mpeg" }).end(Buffer.from("ID3 sound"));
    if (req.url.includes("/images")) return send(200, { data: [{ b64_json: PNG }], usage: { input_tokens: 10, output_tokens: 100 } });
    const [system, user] = [messages[0]?.content ?? "", messages.at(-1)?.content ?? ""];
    const answer = ANSWERS.find(([words]) => system.includes(words));
    const content = tools ? null : answer ? answer[1](parse(user), user, system) : "OK";
    const message = tools ? agent(messages) : { role: "assistant", content: typeof content === "string" ? content : JSON.stringify(content) };
    if (tools && stream) {
      const event = (json) => `data: ${JSON.stringify({ model, ...json })}\n\n`;
      // In pieces, the way the real one writes.
      const pieces = message.content ? message.content.match(/[\s\S]{1,12}/g).map((content) => ({ content })) : message.tool_calls.map((c, index) => ({ tool_calls: [{ index, ...c }] }));
      return res.writeHead(200, { "Content-Type": "text/event-stream" }).end(`${pieces.map((delta) => event({ choices: [{ delta }] })).join("")}${event({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 500 } })}data: [DONE]\n\n`);
    }
    send(200, { model, choices: [{ message }], usage: { prompt_tokens: 1000, completion_tokens: 500 } });
  });
}).listen(4010);
