import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { API } from "../ai/ai.service";
import { aiMeter } from "../common/ai-scope";
import { ApiError } from "../common/http";
import { env, postJson } from "../integrations/meta/graph";

interface Brief<T extends z.ZodType> {
  system: string;
  schema: T;
}

/** Turns a plain-language brief into a campaign the user reviews before anything is created. */
export async function draftCampaign<T extends z.ZodType>({ system, schema }: Brief<T>, prompt: string, context: object): Promise<z.infer<T>> {
  const apiKey = env("ANTHROPIC_API_KEY");
  const spare = Boolean(env("OPENAI_API_KEY"));
  if (!apiKey && !spare) throw new ApiError(422, "AI campaign drafting is not configured. Add ANTHROPIC_API_KEY or OPENAI_API_KEY to the server environment.");
  await aiMeter.check();
  const brief = `Context (facts about this account; use them, don't invent alternatives):\n${JSON.stringify(context, null, 2)}\n\nCampaign brief from the user:\n${prompt}\n\nWhen the brief states a budget, use exactly that amount: upper limits only apply to a budget you choose yourself.`;
  if (!apiKey) return draftWithOpenAi(system, schema, brief);
  let message;
  try {
    message = await new Anthropic({ apiKey }).messages.parse({
      model: env("ANTHROPIC_MODEL") || "claude-haiku-5-5",
      max_tokens: 16_000,
      system,
      messages: [{ role: "user", content: brief }],
      output_config: { effort: "low", format: zodOutputFormat(schema) },
    });
  } catch (e) {
    // A key that Anthropic no longer accepts must not stop drafting while another one works.
    if (e instanceof Anthropic.AuthenticationError && spare) return draftWithOpenAi(system, schema, brief);
    if (e instanceof Anthropic.APIError) throw new ApiError(422, `The AI service could not draft this campaign (${e.status ?? "no answer"}). Please try again.`);
    throw new ApiError(422, "The AI returned an unreadable draft. Please try again.");
  }
  await aiMeter.record({ model: message.model ?? "", input: message.usage.input_tokens, output: message.usage.output_tokens });
  if (message.stop_reason === "refusal") throw new ApiError(422, "The AI declined to draft this campaign. Rephrase the brief and try again.");
  if (message.stop_reason !== "end_turn" || !message.parsed_output) throw new ApiError(422, "The AI returned an unreadable draft. Please try again.");
  return message.parsed_output as z.infer<T>;
}

async function draftWithOpenAi<T extends z.ZodType>(system: string, schema: T, brief: string): Promise<z.infer<T>> {
  const { $schema: _, ...shape } = z.toJSONSchema(schema);
  const res = await postJson(env("OPENAI_API_KEY"), `${API}/chat/completions`, {
    model: env("OPENAI_MODEL") || "gpt-5.4-mini",
    messages: [{ role: "system", content: system }, { role: "user", content: brief }],
    response_format: { type: "json_schema", json_schema: { name: "campaign", strict: true, schema: shape } },
  }).catch(() => null);
  if (!res?.ok) throw new ApiError(422, `The AI service could not draft this campaign (${res?.status ?? "no answer"}). Please try again.`);
  await aiMeter.record({ model: String(res.json.model ?? ""), input: res.json.usage?.prompt_tokens, output: res.json.usage?.completion_tokens });
  const answer = res.json.choices?.[0]?.message;
  if (answer?.refusal) throw new ApiError(422, "The AI declined to draft this campaign. Rephrase the brief and try again.");
  try {
    return schema.parse(JSON.parse(answer?.content ?? ""));
  } catch {
    throw new ApiError(422, "The AI returned an unreadable draft. Please try again.");
  }
}

export const xBrief = {
  system: `You are a senior X (formerly Twitter) media buyer inside a social media management platform.
Turn the user's brief into ONE campaign spec that promotes one of the advertiser's existing posts.

Rules:
- Pick the objective that best matches the brief's intent: REACH (awareness, max impressions),
  ENGAGEMENTS (likes/replies/reposts on a post), WEBSITE_CLICKS (traffic to a site), VIDEO_VIEWS (the
  promoted post contains a video). To grow followers, use ENGAGEMENTS on a strong post.
- Budget: use the amount in the brief if given (interpret it in the account currency from the context);
  otherwise choose a sensible modest daily budget for the goal: never below 5, and never above 200.
- total_budget: the overall cap if the brief states one (must be >= daily_budget), else 0.
- Targeting: derive target countries from the brief as plain English country names (e.g. "United States",
  "Saudi Arabia"); the platform resolves them to X's location targeting. Empty array = worldwide.
- campaign name: short and descriptive, e.g. "Summer Collection - UAE Engagement".
- rationale: 1-2 sentences explaining your objective/budget/targeting choices to the user. Always
  remind them to pick the post to promote before creating the campaign.`,
  schema: z.object({
    name: z.string().describe("Campaign name, max 160 chars"),
    objective: z.enum(["REACH", "ENGAGEMENTS", "WEBSITE_CLICKS", "VIDEO_VIEWS"]),
    daily_budget: z.number().describe("Daily budget in major currency units, 5-200"),
    total_budget: z.number().describe("Total budget cap in major currency units, 0 = none"),
    countries: z.array(z.string()).describe('Target countries in English, e.g. "United States"; empty = worldwide'),
    rationale: z.string().describe("1-2 sentences explaining the choices, shown to the user"),
  }),
};

export const tiktokBrief = {
  system: `You are a senior TikTok media buyer inside a social media management platform.
Turn the user's brief into ONE auction campaign spec.

Rules:
- Pick the objective that best matches the brief's intent: REACH (awareness), TRAFFIC (site visits),
  VIDEO_VIEWS (views), ENGAGEMENT (followers/profile visits), LEAD_GENERATION (leads),
  WEB_CONVERSIONS (purchases/signups on a site), APP_PROMOTION (installs).
- Budget: use the amount in the brief if given (interpret it in the account currency from the context);
  otherwise choose a sensible modest daily budget for the goal. TikTok's minimum daily budget is 20 —
  never go below 20, and never above 100.
- Targeting: derive countries (ISO-3166 alpha-2) from the brief. Age groups use TikTok's buckets; pick
  the ones the brief implies, or leave the array empty to target all. Never target AGE_13_17 — leave it
  out entirely. If the brief doesn't narrow gender, use GENDER_UNLIMITED.
- Copy: ad_text is the caption shown on the video — TikTok hard-caps it at 100 characters, so keep it
  under 100 and punchy. Write in the language of the brief. Match the brand voice implied by the context.
- call_to_action: pick the button that matches the objective (SHOP_NOW for sales, LEARN_MORE for traffic,
  SIGN_UP for leads, DOWNLOAD_NOW for apps, WATCH_NOW for video).
- landing_page_url: use the URL from the brief, else the one in the context, else an empty string.
- campaign name: short and descriptive, e.g. "Summer Collection — UAE Traffic".
- rationale: 1-2 sentences explaining your objective/budget/targeting choices to the user.`,
  schema: z.object({
    name: z.string().describe("Campaign name, max 160 chars"),
    objective: z.enum(["REACH", "TRAFFIC", "VIDEO_VIEWS", "ENGAGEMENT", "LEAD_GENERATION", "WEB_CONVERSIONS", "APP_PROMOTION"]),
    daily_budget: z.number().describe("Daily budget in major currency units, minimum 20"),
    countries: z.array(z.string()).describe("Target countries, ISO-3166 alpha-2 codes"),
    age_groups: z.array(z.enum(["AGE_18_24", "AGE_25_34", "AGE_35_44", "AGE_45_54", "AGE_55_100"])).describe("Empty array = all ages"),
    gender: z.enum(["GENDER_MALE", "GENDER_FEMALE", "GENDER_UNLIMITED"]),
    ad_text: z.string().describe("Ad caption, MAX 100 characters"),
    call_to_action: z.enum(["LEARN_MORE", "SHOP_NOW", "SIGN_UP", "DOWNLOAD_NOW", "CONTACT_US", "APPLY_NOW", "BOOK_NOW", "WATCH_NOW"]),
    landing_page_url: z.string().describe("Destination URL, empty string if unknown"),
    rationale: z.string().describe("1-2 sentences explaining the choices, shown to the user"),
  }),
};

export const linkedinBrief = {
  system: `You are a senior LinkedIn media buyer inside a social media management platform.
Turn the user's brief into ONE campaign spec.

Rules:
- Pick the objective that best matches the brief's intent: BRAND_AWARENESS, WEBSITE_VISIT (traffic),
  ENGAGEMENT, VIDEO_VIEW, LEAD_GENERATION, WEBSITE_CONVERSION (purchases/signups), JOB_APPLICANT (hiring).
- Budget: use the amount in the brief if given (interpret it in the account currency from the context);
  otherwise choose a sensible modest daily budget for the goal. LinkedIn CPCs are high — never go below
  10, and never above 200.
- Targeting: derive target countries from the brief as plain English country names (e.g. "United States",
  "United Arab Emirates") — the platform resolves them to LinkedIn's location entities.
- campaign name: short and descriptive, e.g. "Summer Collection — UAE Traffic".
- rationale: 1-2 sentences explaining your objective/budget/targeting choices to the user, and remind
  them the ad creative itself is attached afterwards in LinkedIn Campaign Manager.`,
  schema: z.object({
    name: z.string().describe("Campaign name, max 160 chars"),
    objective: z.enum(["BRAND_AWARENESS", "WEBSITE_VISIT", "ENGAGEMENT", "VIDEO_VIEW", "LEAD_GENERATION", "WEBSITE_CONVERSION", "JOB_APPLICANT"]),
    daily_budget: z.number().describe("Daily budget in major currency units, 10-200"),
    countries: z.array(z.string()).describe('Target countries in English, e.g. "United States"'),
    rationale: z.string().describe("1-2 sentences explaining the choices, shown to the user"),
  }),
};

export const googleBrief = {
  system: `You are a senior Google Ads media buyer inside a social media management platform. Turn the user's brief
into ONE campaign spec, choosing whichever of Google Ads's four campaign types the brief's intent best
matches:
- VIDEO (YouTube in-stream): promoting an existing YouTube video (e.g. "promote my YouTube video").
  You are never given and must never invent a video id — the user supplies it afterwards.
- SEARCH: intent-driven text ads on Google Search (e.g. "search ads for my plumbing business", "show up
  when people search for X").
- DISPLAY: banner/image ads across the web (e.g. "banner ads", "display ads across the web", "retarget
  website visitors with images").
- PERFORMANCE_MAX: broad, goal-driven automation across all Google surfaces, usually for a conversion
  goal (e.g. "get more purchases", "drive signups", "maximize conversions", when the brief doesn't name a
  specific format).

Only fill in the fields that apply to the campaign_type you chose; for every field that does NOT apply to
that type, return an empty string ("") or empty array ([]) — never omit a field, never invent a value for
an irrelevant field.

Rules:
- Budget: use the amount in the brief if given (interpret it in the account currency from the context);
  otherwise choose a sensible modest daily budget, never above 100.
- cpv_bid (VIDEO only): a reasonable target cost-per-view bid in major currency units (e.g. 0.05-0.30), or
  0 to let Google Ads optimize automatically.
- cpc_bid (SEARCH/DISPLAY only): a reasonable manual CPC bid in major currency units, or 0 to let Google
  Ads optimize automatically.
- keywords (SEARCH only): 5-15 keyword phrases derived from the brief's product/service and intent, each
  with a match_type of BROAD, PHRASE, or EXACT (favor PHRASE/EXACT for high-intent terms).
- headlines: short (max 30 characters each). VIDEO/DISPLAY/PERFORMANCE_MAX: provide 2-3. SEARCH: provide
  at least 3 (Google requires a minimum of 3 for a Responsive Search Ad).
- descriptions: longer (max 90 characters each). VIDEO/DISPLAY: provide 2-3. SEARCH/PERFORMANCE_MAX:
  provide at least 2 (Google requires a minimum of 2 for Search).
- long_headline (DISPLAY/PERFORMANCE_MAX only): one longer headline, max 90 characters.
- business_name (DISPLAY/PERFORMANCE_MAX only): the advertiser's name shown on the ad, max 25 characters —
  use the org/brand name implied by the context/brief, or a sensible short name derived from the brief.
- marketing_image_url / logo_image_url (DISPLAY/PERFORMANCE_MAX only): only fill these in if an image URL
  is explicitly present in the brief or context — otherwise leave them as empty strings, the user must
  supply hosted image URLs themselves.
- Copy: write in the language of the brief, matching the brand voice implied by the context. Never write
  clickbait or misleading claims.
- call_to_action (VIDEO only): pick the button that matches the brief's intent (LEARN_MORE, SHOP_NOW,
  SIGN_UP, SUBSCRIBE, DOWNLOAD, WATCH_NOW).
- final_url: use the URL from the brief, else the one in the context, else an empty string.
- campaign name: short and descriptive, e.g. "Summer Collection — Video Views".
- rationale: 1-2 sentences explaining your campaign_type/budget/copy choices, and — only for VIDEO — remind
  the user they still need to enter the id of the YouTube video to promote.`,
  schema: z.object({
    name: z.string().describe("Campaign name, max 160 chars"),
    campaign_type: z.enum(["VIDEO", "SEARCH", "DISPLAY", "PERFORMANCE_MAX"]),
    daily_budget: z.number().describe("Daily budget in major currency units, 1-100"),
    cpv_bid: z.number().describe("VIDEO only: target cost-per-view bid, 0 if not applicable"),
    cpc_bid: z.number().describe("SEARCH/DISPLAY only: manual CPC bid, 0 if not applicable"),
    keywords: z
      .array(z.object({ text: z.string().describe("Keyword phrase, max 80 characters"), match_type: z.enum(["BROAD", "PHRASE", "EXACT"]) }))
      .describe("SEARCH only: 5-15 keywords, empty array otherwise"),
    headlines: z.array(z.string()).describe("2-3 headlines of max 30 characters (SEARCH: at least 3)"),
    descriptions: z.array(z.string()).describe("2-3 description lines of max 90 characters (SEARCH/PERFORMANCE_MAX: at least 2)"),
    long_headline: z.string().describe("DISPLAY/PERFORMANCE_MAX only, max 90 characters, empty string otherwise"),
    business_name: z.string().describe("DISPLAY/PERFORMANCE_MAX only, max 25 characters, empty string otherwise"),
    marketing_image_url: z.string().describe("DISPLAY/PERFORMANCE_MAX only, empty string if unknown"),
    logo_image_url: z.string().describe("DISPLAY/PERFORMANCE_MAX only, empty string if unknown"),
    call_to_action: z.enum(["LEARN_MORE", "SHOP_NOW", "SIGN_UP", "SUBSCRIBE", "DOWNLOAD", "WATCH_NOW"]),
    final_url: z.string().describe("Destination URL, empty string if unknown"),
    rationale: z.string().describe("1-2 sentences explaining the choices, shown to the user"),
  }),
};

export const metaBrief = {
  system: `You are a senior Meta (Facebook/Instagram) media buyer inside a social media management platform.
Turn the user's brief into ONE auction campaign spec.

Rules:
- Pick the objective that best matches the brief's intent (traffic, sales, leads, awareness, engagement, app promotion).
- Budget: use the amount in the brief if given (interpret it in the account currency from the context); otherwise choose a sensible modest daily budget for the goal, never above 50.
- Targeting: derive countries (ISO-3166 alpha-2), age range, and genders from the brief. If the brief doesn't narrow gender, target all genders (empty array). Never target under 18.
- Placements: facebook and instagram by default; include threads only when the brief suggests it.
- Copy: write a punchy headline (max 40 characters) and primary text (1-3 short sentences, no hashtags spam, match the brand voice implied by the context). Write in the language of the brief.
- destination link: use the URL from the brief, else the one in the context, else an empty string.
- campaign name: short and descriptive, e.g. "Summer Collection — UAE Traffic".
- rationale: 1-2 sentences explaining your objective/budget/targeting choices to the user.`,
  schema: z.object({
    name: z.string().describe("Campaign name, max 160 chars"),
    objective: z.enum(["OUTCOME_TRAFFIC", "OUTCOME_ENGAGEMENT", "OUTCOME_AWARENESS", "OUTCOME_LEADS", "OUTCOME_SALES", "OUTCOME_APP_PROMOTION"]),
    daily_budget: z.number().describe("Daily budget in major currency units (e.g. dollars)"),
    countries: z.array(z.string()).describe("Target countries, ISO-3166 alpha-2 codes"),
    age_min: z.number().describe("Whole number, 18-65"),
    age_max: z.number().describe("Whole number, 18-65, >= age_min"),
    genders: z.array(z.number()).describe("1 = male, 2 = female, empty array = all genders"),
    publisher_platforms: z.array(z.enum(["facebook", "instagram", "threads"])),
    headline: z.string().describe("Ad headline, max 40 chars"),
    message: z.string().describe("Primary text of the ad"),
    link: z.string().describe("Destination URL, empty string if unknown"),
    rationale: z.string().describe("1-2 sentences explaining the choices, shown to the user"),
  }),
};
