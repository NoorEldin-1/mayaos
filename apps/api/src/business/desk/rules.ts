import { type Priority, PRIORITIES, type Sentiment } from "../../shared/support";

/** What the AI, or the hub, understood of a message. */
export interface Reading {
  intent: string;
  category: string;
  priority: Priority;
  sentiment: Sentiment;
  confidence: number;
  requires_human: boolean;
  /** Something the customer could be told. */
  reply: string;
  /** The problem in one or two sentences, when it was read with the whole conversation. */
  summary: string;
  ai_failure?: boolean;
}

/* ── Words that count whatever the AI says ────────────────────────────── */

/** Legal and sensitive matters: always the top priority, and always a person. */
const CRITICAL = [
  "lawsuit", "legal action", "take legal", "sue you", "attorney", "lawyer", "court", "gdpr", "data breach", "breach of", "fraud", "chargeback", "regulator", "authorities", "defamation",
  "قانوني", "محامي", "محاماة", "دعوى", "قضائي", "قضية", "محكمة", "شكوى رسمية", "اختراق", "تسريب بيانات", "احتيال", "نصب", "استرداد مبلغ", "الجهات",
];
const HIGH = [
  "urgent", "asap", "immediately", "right now", "outage", "is down", "not working", "doesn't work", "stopped working", "deadline", "losing money", "revenue", "emergency", "very important", "really important", "extremely important", "top priority",
  "عاجل", "ضروري", "حالاً", "فوراً", "بسرعة", "متوقف", "مش شغال", "ما يشتغل", "ما بيشتغل", "معطل", "خسارة", "موعد نهائي", "طارئ", "مستعجل", "مهم جدا", "مهم جداً", "مهم للغاية", "في غاية الأهمية", "أولوية قصوى",
];
const ANGRY = [
  "angry", "furious", "unacceptable", "ridiculous", "fed up", "outrageous", "disgust", "worst service", "terrible service", "pissed", "not acceptable",
  "غاضب", "زعلان", "معصب", "غير مقبول", "مش مقبول", "مو مقبول", "مش معقول", "مو معقول", "زفت", "أسوأ خدمة", "اسوأ خدمة",
];
const NEGATIVE = ["frustrated", "disappointed", "unhappy", "not happy", "annoyed", "upset", "محبط", "مش راضي", "غير راضي", "مو راضي", "متضايق", "مستاء", "منزعج"];
const has = (text: string, words: readonly string[]): boolean => {
  const all = text.toLowerCase();
  return words.some((w) => all.includes(w));
};

const FEELING: Record<Sentiment, number> = { positive: 0, neutral: 1, negative: 2, angry: 3 };
const higher = <T>(a: T, b: T, rank: (v: T) => number): T => (rank(a) >= rank(b) ? a : b);
export const topPriority = (a: Priority, b: Priority): Priority => higher(a, b, (p) => PRIORITIES.indexOf(p));

export const isCritical = (message: string): boolean => has(message, CRITICAL);
/** The priority and the mood only ever rise: a furious customer is never "neutral" because the AI left the field out. */
export function corrected<T extends Pick<Reading, "priority" | "sentiment">>(reading: T, message: string): T {
  const priority = isCritical(message) ? "urgent" : has(message, HIGH) ? "high" : null;
  const sentiment = has(message, ANGRY) ? "angry" : has(message, NEGATIVE) ? "negative" : null;
  return {
    ...reading, priority: priority ? topPriority(reading.priority, priority) : reading.priority,
    sentiment: sentiment ? higher(reading.sentiment, sentiment, (s) => FEELING[s]) : reading.sentiment,
  };
}

/** Other systems, and the AI, say medium and critical. */
export const priorityIn = (value: unknown): Priority | null => {
  const word = String(value ?? "").trim().toLowerCase();
  const ours = ({ medium: "normal", critical: "urgent" } as Record<string, string>)[word] ?? word;
  return (PRIORITIES as readonly string[]).includes(ours) ? (ours as Priority) : null;
};

/* ── What a message is ────────────────────────────────────────────────── */

const TICKET = ["ticket", "تذكرة", "تذكره", "تيكيت", "تيكت", "تكت"];
export const asksForTicket = (message: string): boolean => has(message, TICKET);

const THANKS = ["thank", "thx", "شكر", "تسلم", "يعطيك العافية", "مشكور", "ممنون"];
/** "Thanks, but it is still broken" closes nothing. */
const NOT_SOLVED = ["still", "not ", "n't", "but ", "however", "yet", "again", "لسه", "لسا", "ما زال", "مازال", "لكن", "بس ", "مش ", "لم ", "لا ", "ما "];
export function isThanks(content: string, sentiment: string): boolean {
  if (sentiment === "angry" || sentiment === "negative") return false;
  const text = content.trim();
  if (!has(text, THANKS)) return false;
  return sentiment === "positive" || (text.length <= 80 && !has(` ${text} `, NOT_SOLVED));
}

const GREETINGS = [
  "hi", "hello", "hey", "hola", "good morning", "good evening", "good afternoon", "thanks", "thank you", "ok", "okay", "any update", "any news", "are you there", "still waiting", "what happened", "whats up", "what s up",
  "مرحبا", "مرحباً", "السلام عليكم", "سلام", "اهلا", "أهلا", "أهلاً", "اهلاً", "هلا", "هاي", "صباح الخير", "مساء الخير", "شكرا", "شكراً", "تمام",
  "شو صار", "لك شو صار", "شو مشي", "وين صرت", "وين صرتوا", "في جديد", "فيه جديد", "يلا", "خلصني", "اي", "ايه", "نعم",
];
/** "Hiii", "hello there?", "ok": it says nothing about a problem. */
export function onlyGreets(message: string): boolean {
  const text = message.trim();
  if (text.length < 8) return true;
  if (text.split(/\s+/).length > 4) return false;
  const plain = text.toLowerCase().replace(/(\p{L})\1{2,}/gu, "$1").replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();
  return GREETINGS.some((g) => plain === g || plain.startsWith(`${g} `));
}
/** What a new ticket is about: the newest message that says something. */
export const problemIn = (latest: string, before: readonly string[]): string => (onlyGreets(latest) ? (before.map((m) => m.trim()).find((m) => m && !onlyGreets(m)) ?? latest.trim()) : latest.trim());

const EASTERN = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN = "۰۱۲۳۴۵۶۷۸۹";
/** Only a number from 1 to 5, in any digits, with a dot or an emoji after it at most. */
export function scoreIn(message: string | null | undefined): number | null {
  const text = (message ?? "").trim().replace(/[٠-٩]/g, (d) => String(EASTERN.indexOf(d))).replace(/[۰-۹]/g, (d) => String(PERSIAN.indexOf(d))).replace(/(?:[\s.!?,،؟\uFE0F]|\p{Extended_Pictographic})+$/u, "");
  return /^[1-5]$/.test(text) ? Number(text) : null;
}

/* ── How soon ─────────────────────────────────────────────────────────── */

const BY_SENTIMENT: Record<string, number> = { angry: 20, negative: 15, neutral: 10, positive: 5 };
const BY_PRIORITY: Record<string, number> = { urgent: 25, high: 20, normal: 10, low: 5 };
export interface Factors { sentiment: number; priority: number; repeat_contact: number; sla_risk: number }
export const factorsOf = (sentiment: string | null, priority: string, tickets: number, sla_risk = 0): Factors => ({
  sentiment: BY_SENTIMENT[sentiment ?? "neutral"] ?? 10, priority: BY_PRIORITY[priority] ?? 10, repeat_contact: Math.min(5, tickets) * 3, sla_risk,
});
export const scoreOf = (f: Factors): number => Math.min(100, f.sentiment + f.priority + f.repeat_contact + f.sla_risk);

export function advice(band: string, sentiment: string | null, priority: string): string {
  if (band === "critical" || priority === "urgent") return "Escalate to a senior agent now";
  if (sentiment === "angry") return "Reply promptly with an apology and a fix";
  return band === "high" ? "Prioritise — respond within the SLA window" : "Handle in normal queue order";
}

/* ── A draft of the AI ────────────────────────────────────────────────── */

/** A line for the colleague, not for the customer. "Note: your order ships Monday" is for the customer. */
const NOTE =
  /^(?:مسودة|للمراجعة|لا ترسل|ملاحظ(?:ة|ات)\s*(?:للوكيل|للموظف|للفريق|داخلية|للمراجع)|تنبيه\s*(?:للوكيل|للموظف|للفريق)|draft\b.*\b(?:review|approv|send)|for (?:the )?(?:agent|reviewer|team)'?s? review|for review|do not send|don't send|(?:internal|agent|reviewer|staff|team) note|note (?:to|for) (?:the )?(?:agent|reviewer|staff|team|support))/iu;
const RULE = /^\s*(?:[-*_]{3,}|[—–]{2,})\s*$/u;
const isNote = (line: string): boolean => NOTE.test(line.replace(/^[\s*_#>\-–—:]+|[\s*_:]+$/gu, "").trim());
const isEdge = (line: string): boolean => isNote(line) || RULE.test(line) || !line.trim();

/** The channel of the customer would show the marks as they are. */
const unmarked = (text: string): string =>
  text.replace(/\*\*(.+?)\*\*/gsu, "$1").replace(/(?<![\p{L}\p{N}_])__(.+?)__(?![\p{L}\p{N}_])/gsu, "$1").replace(/(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/gu, "$1")
    .replace(/(?<![\p{L}\p{N}_])_(?!\s)([^_\n]+?)(?<!\s)_(?![\p{L}\p{N}_])/gu, "$1").replace(/^#{1,6}\s+/gmu, "");

/** Takes what the AI wrote for the colleague out of what it wrote for the customer. Only at the edges, where such notes stand. */
export function splitDraft(raw: string | null): { reply: string; note: string } {
  const text = (raw ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  let reply = text;
  const notes: string[] = [];
  if (text.startsWith("{")) {
    try {
      const said = JSON.parse(text) as Record<string, unknown>;
      if ("reply" in said) {
        reply = typeof said.reply === "string" ? said.reply : "";
        const note = said.agent_note ?? said.note;
        if (typeof note === "string" && note.trim()) notes.push(note.trim());
      }
    } catch {
      // Not the form that was asked for: all of it is the reply.
    }
  }
  const lines = unmarked(reply).split(/\r\n|\r|\n/);
  // The note and the message may stand on one line.
  const beside = isNote(lines[0]) && /\s(?:-{3,}|\*{3,}|_{3,})\s/u.exec(lines[0]);
  if (beside) {
    notes.push(lines[0].slice(0, beside.index).trim());
    lines[0] = lines[0].slice(beside.index + beside[0].length).trim();
  }
  while (lines.length && isEdge(lines[0])) {
    const line = lines.shift()!;
    if (isNote(line)) notes.push(line.trim());
  }
  const last: string[] = [];
  while (lines.length && isEdge(lines.at(-1)!)) {
    const line = lines.pop()!;
    if (isNote(line)) last.unshift(line.trim());
  }
  return { reply: lines.join("\n").trim(), note: [...notes, ...last].join("\n").trim() };
}

/* ── What the customer reads ──────────────────────────────────────────── */

export type Line = "opened" | "thanks" | "escalated" | "reopened" | "raised" | "appended";
/** Fixed sentences with the real number of the ticket: the AI never says what was done with it. */
const LINES: Record<Line, readonly [en: string, ar: string]> = {
  opened: ["Thanks for reaching out 🙏 We've opened support ticket {n} — our team will get back to you shortly.", "شكراً لتواصلك 🙏 فتحنا لك تذكرة دعم رقم {n}، وفريقنا هيرد عليك في أقرب وقت."],
  thanks: ["Glad it's sorted 🙏 We've closed your ticket {n}. If anything comes up again, just reply and we'll reopen it.", "يسعدنا إن الموضوع اتحل 🙏 قفلنا تذكرتك رقم {n}. لو احتجت أي شيء تاني ابعتلنا وهنفتحها من جديد."],
  escalated: ["We're sorry for the trouble 🙏 We've escalated your ticket {n} to a senior team member, who will be in touch shortly.", "نعتذر عن الإزعاج 🙏 صعّدنا تذكرتك رقم {n} لأحد كبار الفريق، وهيتواصل معك في أقرب وقت."],
  reopened: ["We've received your message and reopened your ticket {n} — our team will get back to you shortly.", "استلمنا رسالتك وفتحنا تذكرتك رقم {n} من جديد، وفريقنا هيتواصل معك في أقرب وقت."],
  raised: ["We've marked your ticket {n} as urgent and alerted the team — they will get back to you as soon as possible.", "تم تحديث تذكرتك رقم {n} كطلب عاجل وأبلغنا الفريق، وهيتواصلوا معك في أقرب وقت."],
  appended: ["We've added your message to your open ticket {n} — our team will get back to you shortly.", "استلمنا رسالتك وأضفناها لتذكرتك رقم {n} (لسه مفتوحة)، وفريقنا هيتواصل معك في أقرب وقت."],
};
export const lineFor = (kind: Line, number: number, arabic: boolean): string => LINES[kind][arabic ? 1 : 0].replace("{n}", `#${number}`);
export const surveyLine = (number: number | null, arabic: boolean): string =>
  arabic
    ? `كيف كانت تجربتك معنا؟ 🙏 من فضلك ردّ برقم من 1 (سيّئ) إلى 5 (ممتاز) لتقييم الدعم الذي حصلت عليه${number ? ` على التذكرة رقم #${number}` : ""}.`
    : `How did we do? 🙏 Please reply with a number from 1 (bad) to 5 (great) to rate the support you received${number ? ` on ticket #${number}` : ""}.`;
export const ratedLine = (low: boolean, arabic: boolean): string =>
  arabic
    ? `شكراً لتقييمك 🙏${low ? " نأسف لأن التجربة لم تكن على المستوى — سيتواصل معك أحد كبار الفريق قريباً." : ""}`
    : `Thank you for your feedback 🙏${low ? " We are sorry it fell short — a senior team member will follow up with you shortly." : ""}`;
