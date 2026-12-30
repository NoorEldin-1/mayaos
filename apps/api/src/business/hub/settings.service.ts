import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { canonical } from "../../messaging/messaging";
import { type ActionContext, refuse } from "../actions/registry";
import { Governance } from "./governance";
import { HUB_MODES, hubOf, type HubSettings, SUPPORT_MODES } from "./settings";

const SWITCHES = ["is_enabled", "auto_execute", "auto_reply_enabled", "chat_orders_enabled"];
/** The least and the most of every number. */
const RANGES: Record<string, [number, number]> = {
  confidence_threshold: [0, 1], reply_debounce_seconds: [0, 30], anti_loop_window_seconds: [60, 3600], anti_loop_max_intakes: [1, 500], pending_expiry_minutes: [60, 43_200], rate_limit_max_replies: [0, 1000], rate_limit_window_seconds: [0, 3600], max_reply_chars: [1, 20_000],
};
const CHOICES: Record<string, readonly string[]> = { ops_mode: HUB_MODES, omni_support_mode: SUPPORT_MODES };
const LISTS = ["enabled_channels", "blocked_reply_patterns"];
const FREE = ["routing_config", "ai_instructions"];
const EMPTY_OK = ["omni_support_mode", ...LISTS, ...FREE];

@Injectable()
export class HubSettingsService {
  constructor(private readonly db: Db, private readonly governance: Governance) {}

  /** Nothing is saved when one part is wrong. Who changed which setting stays in the log, without the texts themselves. */
  async save(ctx: ActionContext, asked: Record<string, unknown>, understood: boolean) {
    const values = Object.fromEntries(Object.entries(asked).map(([key, value]) => [key, checked(key, value)]));
    const before = await hubOf(this.db, ctx.organizationId);
    if (values.is_enabled === false && !understood) throw refuse("disable_confirmation_required", "Without the hub, nothing is read or answered until a person does it. Confirm first.", { field: "is_enabled" });
    const changed_keys = Object.keys(values).filter((key) => JSON.stringify(before[key as keyof HubSettings] ?? null) !== JSON.stringify(values[key] ?? null));
    if (!changed_keys.length) return { status: "saved", changed_keys };
    const data = Object.fromEntries(changed_keys.map((key) => [key, values[key] === null && key !== "omni_support_mode" ? Prisma.DbNull : values[key]]));
    const own = { organization_id: ctx.organizationId };
    await this.db.operations_hub_settings.upsert({ where: own, create: { ...own, ...data } as Prisma.operations_hub_settingsUncheckedCreateInput, update: data as Prisma.operations_hub_settingsUncheckedUpdateInput });
    const audit_log_id = await this.governance.log({ organizationId: ctx.organizationId }, "allowed", "save_settings", { payload: { changed_keys, actor: ctx.me?.user.id } });
    return { status: "saved", changed_keys, audit_log_id };
  }
}

function checked(key: string, value: unknown): unknown {
  const bad = (message: string, extra: object = {}) => refuse("invalid_setting_range", message, { field: key, ...extra });
  if (![...SWITCHES, ...Object.keys(RANGES), ...Object.keys(CHOICES), ...LISTS, ...FREE].includes(key)) throw refuse("unknown_setting_key", "This setting does not exist.", { field: key.slice(0, 100) });
  if (value === null || value === undefined) {
    if (EMPTY_OK.includes(key)) return null;
    throw bad("This setting cannot be empty.");
  }
  if (SWITCHES.includes(key)) {
    if (typeof value !== "boolean") throw bad("Choose on or off.");
    return value;
  }
  if (key in RANGES) {
    const [min, max] = RANGES[key];
    const n = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
    if (!(n >= min && n <= max) || (key !== "confidence_threshold" && !Number.isInteger(n))) throw bad(`Choose a number from ${min} to ${max}.`, { min, max });
    return n;
  }
  if (key in CHOICES) {
    if (!CHOICES[key].includes(value as string)) throw bad("Choose one of the options.");
    return value;
  }
  if (LISTS.includes(key)) {
    if (!Array.isArray(value) || value.length > 100 || value.some((v) => typeof v !== "string" || v.length > 200)) throw bad("Write a list of short texts.");
    const words = (value as string[]).map((v) => v.trim()).filter(Boolean);
    return [...new Set(key === "enabled_channels" ? words.map(canonical) : words)];
  }
  if (typeof value !== "object" || JSON.stringify(value).length > 20_000) throw bad("This text is too long.");
  return value;
}
