import { createHmac } from "crypto";
import { safeEqual } from "../../common/crypto";
import { escapeHtml } from "../../mail/templates";

export interface Turn {
  from: "caller" | "agent";
  text: string;
}
export type Tongue = "ar" | "en";

/** How the telephone company speaks and listens. */
const LOCALE = { ar: { voice: "Polly.Zeina", language: "ar-EG" }, en: { voice: "Polly.Joanna", language: "en-US" } } as const;

/** Sentences that need no model, so there is always something to say. */
export const LINES = {
  en: {
    greeting: (business: string) => `Hello, you've reached ${business}. How can I help you today?`,
    recorded: "This call is recorded.",
    again: "Sorry, I didn't catch that. Could you say it again?",
    silent: "I didn't catch that. Goodbye.",
    trouble: "I'm sorry, I'm having trouble right now — let me have someone follow up with you.",
    noted: "Thank you, I have written that down and someone will follow up with you.",
    bye: "Thank you for calling. Goodbye.",
    busy: "All lines are busy. Please try again later. Goodbye.",
    over: "This call has ended. Goodbye.",
  },
  ar: {
    greeting: (business: string) => `أهلًا بك في ${business}. كيف أقدر أساعدك؟`,
    recorded: "هذه المكالمة مسجلة.",
    again: "عذرًا، لم أسمعك جيدًا. هل يمكنك أن تعيد ما قلته؟",
    silent: "لم أسمعك جيدًا. مع السلامة.",
    trouble: "عذرًا، أواجه مشكلة الآن، وسيتواصل معك أحد أفراد الفريق.",
    noted: "شكرًا لك، سجلت ما قلته وسيتواصل معك أحد أفراد الفريق.",
    bye: "شكرًا لاتصالك. مع السلامة.",
    busy: "كل الخطوط مشغولة. حاول مرة أخرى لاحقًا. مع السلامة.",
    over: "انتهت هذه المكالمة. مع السلامة.",
  },
} as const;

const GOODBYE = [
  "goodbye", "good bye", "bye bye", "that's all", "that is all", "nothing else", "no thank you bye", "have a good day",
  "مع السلامه", "مع السلامة", "إلى اللقاء", "الى اللقاء", "باي باي", "ده كل حاجه", "ده كل حاجة", "هذا كل شيء", "سلام عليكم مع السلامة",
];
export const isGoodbye = (speech: string): boolean => {
  const said = speech.toLowerCase().replace(/[’‘]/g, "'");
  return GOODBYE.some((phrase) => said.includes(phrase));
};

const doc = (inner: string): string => `<?xml version="1.0" encoding="UTF-8"?>\n<Response>${inner}</Response>`;
export const NOTHING = '<?xml version="1.0" encoding="UTF-8"?><Response/>';

/** Says a line, then listens and sends what was heard to `action`. Silence is sent too, so the call never hangs. */
export function gather(action: string, say: string, tongue: Tongue = "en"): string {
  const { voice, language } = LOCALE[tongue];
  return doc(
    `<Gather input="speech" action="${escapeHtml(action)}" method="POST" speechTimeout="auto" language="${language}" actionOnEmptyResult="true"><Say voice="${voice}">${escapeHtml(say)}</Say></Gather>` +
      `<Say voice="${voice}">${escapeHtml(LINES[tongue].silent)}</Say><Hangup/>`,
  );
}
export const sayAndHangup = (say: string, tongue: Tongue = "en"): string => doc(`<Say voice="${LOCALE[tongue].voice}">${escapeHtml(say)}</Say><Hangup/>`);
export const reject = (say = "This number is not configured. Goodbye."): string => sayAndHangup(say);

/** Twilio signs the whole address with every field behind it, in the order of their names. */
export const signatureOf = (url: string, params: Record<string, string>, token: string): string =>
  createHmac("sha1", token).update(url + Object.keys(params).sort().map((k) => k + params[k]).join("")).digest("base64");
export const signedBy = (url: string, params: Record<string, string>, given: string, token: string): boolean => Boolean(given && token) && safeEqual(signatureOf(url, params, token), given);

export const ACTIVE = ["initiated", "ringing", "in-progress"];
export const ENDED = ["completed", "busy", "no-answer", "failed", "canceled"];
/** "+20 100 111" and "0020100111" are one number. Null when it is not one. */
export function numberOf(value: string): string | null {
  const digits = value.replace(/\D/g, "").replace(/^00/, "");
  return digits.length >= 7 && digits.length <= 15 ? `+${digits}` : null;
}
