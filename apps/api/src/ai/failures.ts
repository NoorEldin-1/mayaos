import { ApiError } from "../common/http";

/** A service that did not answer, answered with an error, or is not set up. */
export class AiFailure extends Error {
  constructor(message: string, readonly reasonCode?: string) {
    super(message);
  }
}

/** Refused before a cent was spent. Unlike a failure this always reaches the person who asked. */
export class AiQuotaError extends ApiError {
  constructor(readonly reasonCode: string, message: string, status = 429) {
    super(status, message, { reason_code: reasonCode });
  }
}

/** The order matters: an account without credit answers 400 or 429, and still another provider may be paid for. */
const REASONS: [code: string, words: RegExp][] = [
  ["quota_exhausted", /credit balance|plans & billing|insufficient_quota|billing_hard_limit|exceeded your current quota|payment required|error 402|neuron|daily free allocation|"code":4006|out of credits/],
  ["rate_limited", /error 429|rate limit|throttl|"code":971/],
  ["ai_not_configured", /no provider mapped|not configured/],
  ["provider_down", /error 50[0234]|error 529|temporarily|timeout|timed out/],
  ["client_error", /error 400|bad request|invalid_request|invalid request/],
];

export function classify(error: unknown): string {
  if (error instanceof AiQuotaError) return error.reasonCode;
  if (error instanceof AiFailure && error.reasonCode) return error.reasonCode;
  if (!(error instanceof Error)) return "provider_error";
  const text = `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}`.toLowerCase();
  return REASONS.find(([, words]) => words.test(text))?.[0] ?? "provider_error";
}

/** A request that is wrong for one service is wrong for all of them. A bad key is not: the next one may be good. */
export const isTerminal = (code: string | null | undefined): boolean => code === "client_error";

const SHORT: Record<string, string> = {
  quota_exhausted: "the AI provider is out of credit or over its quota",
  rate_limited: "AI is rate-limited right now",
  provider_down: "AI provider is temporarily down",
  ai_not_configured: "no AI provider is configured",
  empty_response: "AI returned an empty result",
  client_error: "the AI request was rejected as invalid",
};
export const humanReason = (code: string | null | undefined): string => SHORT[code ?? ""] ?? "the AI request failed";
