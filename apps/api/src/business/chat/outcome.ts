/** What a section did with something the AI read in a conversation. */
export interface Outcome {
  /** For the record of the team. */
  detail: string;
  /** The one message the customer gets for it. Without it the words of the AI stand. */
  message?: string;
  photo?: { url: string; name: string };
}

/** Trying again would end the same way. */
export class Unavailable extends Error {}

type Values = Record<string, unknown>;
/** A model writes a number where a text belongs, and the other way round. */
export const said = (value: unknown): string => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
export const valuesOf = (value: unknown): Values => (value && typeof value === "object" && !Array.isArray(value) ? (value as Values) : {});
export const listOf = (value: unknown): Values[] => (Array.isArray(value) ? value.map(valuesOf) : []);
