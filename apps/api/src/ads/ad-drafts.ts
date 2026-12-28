import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { ApiError } from "../common/http";
import { env } from "../integrations/meta/graph";

interface Brief<T extends z.ZodType> {
  system: string;
  schema: T;
}

/** Turns a plain-language brief into a campaign the user reviews before anything is created. */
export async function draftCampaign<T extends z.ZodType>({ system, schema }: Brief<T>, prompt: string, context: object): Promise<z.infer<T>> {
  const apiKey = env("ANTHROPIC_API_KEY");
  if (!apiKey) throw new ApiError(422, "AI campaign drafting is not configured. Add ANTHROPIC_API_KEY to the server environment.");
  const facts = JSON.stringify(context, null, 2);
  let message;
  try {
    message = await new Anthropic({ apiKey }).messages.parse({
      model: env("ANTHROPIC_MODEL") || "claude-haiku-5-5",
      max_tokens: 16_000,
      system,
      messages: [{ role: "user", content: `Context (facts about this account; use them, don't invent alternatives):\n${facts}\n\nCampaign brief from the user:\n${prompt}` }],
      output_config: { effort: "low", format: zodOutputFormat(schema) },
    });
  } catch (e) {
    if (e instanceof Anthropic.APIError) throw new ApiError(422, `The AI service could not draft this campaign (${e.status ?? "no answer"}). Please try again.`);
    throw new ApiError(422, "The AI returned an unreadable draft. Please try again.");
  }
  if (message.stop_reason === "refusal") throw new ApiError(422, "The AI declined to draft this campaign. Rephrase the brief and try again.");
  if (message.stop_reason !== "end_turn" || !message.parsed_output) throw new ApiError(422, "The AI returned an unreadable draft. Please try again.");
  return message.parsed_output as z.infer<T>;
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
