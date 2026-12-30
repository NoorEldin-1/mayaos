import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { AiService } from "../ai/ai.service";
import { ApiError, cut } from "../common/http";
import { safeFetch } from "../common/ssrf";
import { FACTS, LANGUAGE } from "./support";

export interface Check {
  key: string;
  group: "seo" | "local";
  ok: boolean;
  weight: number;
  value?: string;
}
export interface Audit {
  url: string;
  score: number;
  seo_score: number;
  local_score: number;
  checks: Check[];
  profile: z.infer<typeof profile> | null;
}

const profile = z.object({ business: z.string().catch(""), category: z.string().catch(""), audience: z.string().catch(""), improvements: z.array(z.string()).catch([]) });
export const pageContent = z.object({
  tagline: z.string().max(500).catch(""),
  cta: z.string().max(100).catch(""),
  description: z.string().max(300).catch(""),
  sections: z.array(z.object({ heading: z.string().min(1).max(255), body: z.string().max(3000).catch(""), items: z.array(z.string().max(500)).max(20).catch([]) })).max(20),
  faq: z.array(z.object({ q: z.string().min(1).max(300), a: z.string().min(1).max(2000) })).max(20).catch([]),
});

const SOCIAL = /https?:\/\/(?:www\.)?(facebook|instagram|x|twitter|tiktok|linkedin|youtube)\.com\/[\w.@-]+/i;

/** Reads a public page and checks what search engines look at. Every check is a plain fact about the page. */
@Injectable()
export class SiteService {
  constructor(private readonly ai: AiService) {}

  /** The score of a page that has to work: one that answers with an error counts as down. */
  async score(url: string): Promise<Audit> {
    const audit = await this.audit(url, "en", false);
    const failed = audit.checks.find((c) => c.key === "answers");
    if (failed) throw new ApiError(422, `The website answered with an error (${failed.value}).`);
    return audit;
  }

  async audit(input: string, language: string, withAi = true): Promise<Audit> {
    const wanted = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    const started = Date.now();
    const page = await safeFetch(wanted, { headers: { "User-Agent": "Mozilla/5.0 (compatible; MayaOS-SiteCheck/1.0)", Accept: "text/html" } }, 5 * 1024 * 1024).catch((e: Error) => {
      if (e instanceof ApiError) throw e;
      throw new ApiError(422, "The website did not answer. Check the address.", { reason_code: "FETCH_FAILED" });
    });
    const elapsed = Date.now() - started;
    const html = page.body.toString("utf8");
    const origin = new URL(page.url).origin;
    const exists = async (path: string, test: RegExp) => safeFetch(origin + path, {}, 2 * 1024 * 1024).then((r) => r.status === 200 && test.test(r.body.toString("utf8").slice(0, 5000)), () => false);
    const [robots, sitemap] = await Promise.all([exists("/robots.txt", /user-agent/i), exists("/sitemap.xml", /<(urlset|sitemapindex)/i)]);

    const text = plain(html);
    const title = plain(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
    const description = meta(html, "description");
    const images = html.match(/<img\b[^>]*>/gi) ?? [];
    const withoutAlt = images.filter((i) => !/\balt\s*=/i.test(i)).length;
    const h1 = (html.match(/<h1\b/gi) ?? []).length;
    const schema = /application\/ld\+json/i.test(html);
    const check = (group: Check["group"], key: string, ok: boolean, weight: number, value?: string | number): Check => ({ group, key, ok, weight, ...(value === undefined ? {} : { value: String(value) }) });
    const checks = [
      // Only there when it is wrong: a page that answers with an error still says something about the site.
      ...(page.status >= 400 ? [check("seo", "answers", false, 40, page.status)] : []),
      check("seo", "https", page.url.startsWith("https:"), 12),
      check("seo", "title", title.length >= 10 && title.length <= 65, 14, cut(title, 120)),
      check("seo", "description", description.length >= 50 && description.length <= 170, 12, cut(description, 200)),
      check("seo", "h1", h1 === 1, 8, h1),
      check("seo", "mobile", /<meta[^>]+name=["']?viewport/i.test(html), 12),
      check("seo", "indexable", !/<meta[^>]+name=["']?robots["']?[^>]+noindex/i.test(html), 14),
      check("seo", "speed", elapsed < 1500, 8, `${(elapsed / 1000).toFixed(1)}s`),
      check("seo", "sharing", Boolean(meta(html, "og:title") && meta(html, "og:image")), 5),
      check("seo", "alt", withoutAlt === 0, 5, images.length ? `${images.length - withoutAlt}/${images.length}` : undefined),
      check("seo", "content", text.length >= 800, 4, text.length),
      check("seo", "robots", robots, 3),
      check("seo", "sitemap", sitemap, 3),
      check("local", "phone", /href=["']tel:/i.test(html) || /(?:\+|00)\d[\d\s()-]{7,}\d/.test(text), 25),
      check("local", "address", /<address\b|streetAddress/i.test(html) || /\b(street|st\.|road|avenue|floor|building)\b|شارع|طريق|مبنى|الدور|حي /i.test(text), 20),
      check("local", "map", /google\.[a-z.]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google/i.test(html), 15),
      check("local", "schema", schema && /"@type"\s*:\s*(\[[^\]]*)?"(LocalBusiness|Organization|Store|Restaurant|[A-Za-z]*Business|MedicalClinic|Dentist|Hotel)"/i.test(html), 20),
      check("local", "social", SOCIAL.test(html), 10),
      check("local", "contact", /href=["'][^"']*(contact|تواصل|اتصل|wa\.me|mailto:)/i.test(html), 10),
    ];
    const seo_score = score(checks, "seo");
    const local_score = score(checks, "local");
    return { url: page.url, score: Math.round(seo_score * 0.7 + local_score * 0.3), seo_score, local_score, checks, profile: withAi ? await this.profile(title, description, text, checks, language) : null };
  }

  /** The checks stand on their own, so a missing or failing AI only leaves this part out. */
  private async profile(title: string, description: string, text: string, checks: Check[], language: string): Promise<Audit["profile"]> {
    if (!this.ai.isEnabled() || text.length < 50) return null;
    try {
      return profile.parse(
        await this.ai.json(
          `Read a web page and classify the business behind it, then list up to 6 concrete improvements to the page, most useful first. ${FACTS} Write in ${LANGUAGE[language]}. Respond ONLY as JSON: {"business":"what they do, one sentence","category":"","audience":"","improvements":[""]}`,
          JSON.stringify({ title, description, text: cut(text, 5000), failed_checks: checks.filter((c) => !c.ok).map((c) => c.key) }),
        ),
      );
    } catch {
      return null;
    }
  }

  async write(business: object, brief: string, language: string) {
    const answer = await this.ai.json(
      `Write the text of a one-page website for a business. 3 to 5 sections, and up to 4 questions customers ask whose answers are in the facts given (none if there are none). Never add testimonials, numbers, awards or prices that were not given. ${FACTS} Write in ${LANGUAGE[language]}. Respond ONLY as JSON: {"title":"","tagline":"","cta":"button text","description":"50 to 160 letters for search engines","sections":[{"heading":"","body":"","items":[""]}],"faq":[{"q":"","a":""}]}`,
      JSON.stringify({ business, brief }),
    );
    const content = pageContent.safeParse(answer);
    if (!content.success || !content.data.sections.length) throw new ApiError(502, "The AI answer could not be read. Please try again.");
    return { title: cut(String(answer.title || ""), 255), content: { ...content.data, form: true } };
  }
}

const score = (checks: Check[], group: Check["group"]): number => {
  const rows = checks.filter((c) => c.group === group);
  return Math.round((rows.filter((c) => c.ok).reduce((s, c) => s + c.weight, 0) / rows.reduce((s, c) => s + c.weight, 0)) * 100);
};

const plain = (html: string): string =>
  html.replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** Attributes come in any order. */
function meta(html: string, name: string): string {
  const tag = (html.match(/<meta\b[^>]*>/gi) ?? []).find((t) => new RegExp(`(name|property)=["']?${name}["'\\s/>]`, "i").test(t));
  return plain(/content=(?:"([^"]*)"|'([^']*)')/i.exec(tag ?? "")?.slice(1).find(Boolean) ?? "");
}
