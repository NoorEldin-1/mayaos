import type { Request } from "express";

const BROWSERS: [RegExp, string][] = [[/Edg(e|A|iOS)?\//, "Edge"], [/OPR\/|Opera/, "Opera"], [/Chrome\/|CriOS\//, "Chrome"], [/Firefox\/|FxiOS\//, "Firefox"], [/Safari/, "Safari"]];
const SYSTEMS: [RegExp, string][] = [[/iPhone|iPad|iOS/, "iOS"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS X|Macintosh/, "macOS"], [/Linux/, "Linux"]];
const first = (list: [RegExp, string][], text: string, other: string): string => list.find(([pattern]) => pattern.test(text))?.[1] ?? other;

/** "Chrome on macOS" */
export const deviceOf = (userAgent: string | null | undefined): string =>
  userAgent ? `${first(BROWSERS, userAgent, "Browser")} on ${first(SYSTEMS, userAgent, "Unknown OS")}` : "Unknown device";

/** What a session remembers about where it is used. */
export const seenFrom = (req: Request) => ({
  ip: req.ip?.replace(/^::ffff:/, "") ?? null,
  user_agent: req.headers["user-agent"]?.slice(0, 400) ?? null,
  last_active_at: new Date(),
});
