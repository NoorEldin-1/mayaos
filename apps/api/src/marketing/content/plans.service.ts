import { Injectable } from "@nestjs/common";
import type { marketing_plans, posts, Prisma } from "@prisma/client";
import { AiQuotaError } from "../../ai/failures";
import { aiError } from "../../ai/spine.service";
import { refuse } from "../../business/actions/registry";
import { Events } from "../../business/events";
import { WorkspacePrompts } from "../../business/onboarding/prompts.service";
import { addDays, momentIn, settingsOf, todayAt } from "../../business/support";
import { cuid } from "../../common/crypto";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { PublishQueue } from "../../posts/publish.queue";
import { Channels } from "./channels.service";
import { BestHours } from "./hours.service";
import { ContentJobs } from "./jobs.service";
import { directives, type Persona, pickCtaId, rowsOf, strings, text } from "./persona";
import { ANGLES, carried, DURATIONS, formatsOf, FREQUENCIES, type Idea, MIN_PILLARS, OBJECTIVES, type Pillar, pillarsOf, plannerPrompt, share, type Slot, slotsOf, topUp } from "./plan";
import { among, POST_TYPES } from "./platforms";
import { ContentWriter, lineage, type Who } from "./writer.service";

export type Scope = { scope: "all" | "week" | "post"; week_index?: number | null; post_id?: string | null };
type Look = { tone?: string | null; visual_style?: string | null; pillar_ids?: string[] | null; platforms?: string[] | null; frequency?: string | null };
type Brief = { goal: string; pillars: Pillar[]; schedule: boolean; before: string | null };
type Traces = Record<string, string | number | boolean | null>;

const MAX_SLOTS = 90;
const MAX_POSTS = 50;
const MAX_PER_RUN = 60;
/** A worker that died leaves its plan "generating"; after this long it may be started again. */
const STUCK = 60 * 60_000;
const SHOWN = ["AWARENESS", "TRAFFIC", "ENGAGEMENT", "LEADS", "APP_PROMOTION", "SALES"];

export const hasFile = (post: Pick<posts, "image">): boolean => Array.isArray(post.image) && post.image.length > 0;
/** Words and a picture together: half a post is not a post. */
export const complete = (post: Pick<posts, "image" | "content">): boolean => Boolean(post.content?.trim()) && hasFile(post);
const traces = (post: Pick<posts, "lineage">): Traces => (post.lineage ?? {}) as Traces;
const briefOf = (plan: marketing_plans): Brief => plan.brief as unknown as Brief;
const RHYTHM: Record<string, string> = { daily: "Daily", "3x_week": "3× weekly", "2x_week": "2× weekly", weekly: "Weekly" };
const busy = () => refuse("PLAN_BUSY", "A plan is being made right now. Wait until it is ready.");

/** A calendar of posts: laid out first, then filled with words and pictures, then sent to be published. */
@Injectable()
export class ContentPlans {
  constructor(
    private readonly db: Db, private readonly channels: Channels, private readonly hours: BestHours, private readonly writer: ContentWriter, private readonly jobs: ContentJobs, private readonly prompts: WorkspacePrompts, private readonly queue: PublishQueue,
    private readonly events: Events,
  ) {}

  /** Only the calendar, with a title for each post. One question to the AI for all of it; without an answer the titles come from the pillars. */
  async outline(who: Who, input: Look & { name?: string | null; topic?: string | null; objective?: string | null; duration_days?: number | null }) {
    const [name, topic] = [input.name?.trim() ?? "", input.topic?.trim() ?? ""];
    if (!name || !topic) throw refuse("MISSING_FIELDS", "Write a name and a theme for the plan.");
    const here = await this.channels.list(who.org);
    if (!here.length) throw this.nowhere();
    const asked = (input.platforms ?? []).map((p) => p.toLowerCase());
    const platforms = asked.length ? here.filter((p) => asked.includes(p)) : here;
    if (!platforms.length) throw refuse("PLATFORM_MISMATCH", `None of these channels is connected. Connected now: ${here.join(", ")}.`, { active_channels: here });
    const frequency = Object.hasOwn(FREQUENCIES, input.frequency ?? "") ? input.frequency! : "3x_week";
    const days = Math.max(7, Math.min(90, input.duration_days ?? 30));
    const objective = SHOWN.includes((input.objective ?? "").toUpperCase()) ? input.objective!.toUpperCase() : "AWARENESS";
    const persona = await this.writer.persona(who.org);
    const own = pillarsOf(persona, input.pillar_ids ?? []);
    const pillars = own.length ? own : [{ id: "general", name: "General", weight: 1 }];
    const start = await this.start(who.org);
    const slots = slotsOf(start, days, frequency).slice(0, MAX_SLOTS);
    const places = share(pillars, slots.length);
    const [origin, base] = await Promise.all([this.writer.origin(who.org, "generate_plan", "", objective), this.prompts.systemFor("marketing", who.org)]);
    const meta = this.writer.meta(who, "generate_plan");
    const names = pillars.map((p) => p.name).join(", ");
    const task = [
      "\n\n--- TASK: generate_plan ---", `Plan a calendar of ${slots.length} different social posts for the theme.`, `Spread them over these content pillars: ${names}.`, `Goal: ${objective}.${input.tone?.trim() ? ` Tone: ${input.tone.trim()}.` : ""}`,
      "Each one is a short title, a hook of one line and a post_type (post|image|carousel|reel).", 'Return STRICT JSON: {"ideas":[{"title":"...","hook":"...","post_type":"post"}]}',
    ].join("\n");
    const answer = await this.writer.ask(meta, base + directives(persona) + task, `Topic: ${topic}\nPosts: ${slots.length}\nPillars: ${names}`, { maxTokens: 4000 });
    const ideas = rowsOf(answer?.ideas);
    const plan = await this.db.marketing_plans.create({
      data: { ...this.row(who, input, { name, topic, objective, platforms, frequency, days, start, pillars, slots: slots.length }), brief: this.brief(objective.toLowerCase(), pillars), status: "draft", prompt_id: origin.prompt_id, prompt_version: origin.prompt_version },
    });
    await this.lay(plan, slots, persona, slots.map((_, i) => ({ topic: text(ideas[i]?.title) || `${places[i].name} — ${topic}`, type: among(POST_TYPES, text(ideas[i]?.post_type)) ?? "post", hook: text(ideas[i]?.hook), pillar: places[i] })));
    return { status: "ok", plan_id: plan.id, name: plan.name, posts_target: slots.length, weeks: Math.ceil(days / 7), platforms, prompt_source: origin.prompt_source, ai_failure: !ideas.length, ai_error: aiError(meta, !ideas.length) };
  }

  /** The whole plan in one go. The request writes down what is wanted and the worker makes it, while the screen watches it grow. */
  async generate(who: Who, input: Look & { campaign_name?: string | null; topic?: string | null; objective?: string | null; duration?: string | null; schedule?: boolean }) {
    const goal = (input.objective || "brand_awareness").toLowerCase();
    const objective = Object.hasOwn(OBJECTIVES, goal) ? OBJECTIVES[goal] : null;
    const days = Object.hasOwn(DURATIONS, input.duration ?? "") ? DURATIONS[input.duration!] : 0;
    const frequency = input.frequency ?? "";
    if (!objective || !days || !Object.hasOwn(FREQUENCIES, frequency)) throw refuse("INVALID_FIELDS", "Choose the goal, how often and how long.");
    const [given, theme] = [input.campaign_name?.trim() ?? "", input.topic?.trim() ?? ""];
    if (given && (given.length < 3 || given.length > 80)) throw refuse("INVALID_FIELDS", "The name must have 3 to 80 letters.", { reason: "name_length" });
    if (theme && (theme.length < 10 || theme.length > 500)) throw refuse("INVALID_FIELDS", "The theme must have 10 to 500 letters.", { reason: "topic_length" });
    const persona = await this.writer.persona(who.org);
    // A month of posts that could be anybody's helps nobody.
    if (!Object.keys(persona).length) throw refuse("ONBOARDING_INCOMPLETE", "Finish setting up your business first: the plan is made from what your brand is about.");
    const name = given || `${RHYTHM[frequency]} plan · ${days / 7} ${days === 7 ? "week" : "weeks"}`;
    const about = text(persona.domain_context) || text(persona.brand_tagline);
    const topic = theme || cut(about.length >= 10 ? about : `What the brand stands for and what it offers (${name})`, 500);
    const own = pillarsOf(persona, input.pillar_ids ?? []);
    const thin = pillarsOf(persona).length < MIN_PILLARS;
    const pillars = thin ? topUp(own, topic) : own;
    const platforms = await this.channels.intersect(who.org, input.platforms ?? []);
    if (!platforms.length) throw this.nowhere();
    const start = await this.start(who.org);
    const slots = slotsOf(start, days, frequency);
    if (slots.length > MAX_POSTS) throw refuse("PLAN_LIMIT_EXCEEDED", "This plan is too large. Make it shorter or less often.", { total_posts: slots.length, max: MAX_POSTS });
    if (await this.db.marketing_plans.count({ where: { organization_id: who.org, status: "generating", updated_at: { gt: new Date(Date.now() - STUCK) } } })) throw busy();
    const origin = await this.writer.origin(who.org, "generate_content_plan", platforms[0], objective.goal);
    const plan = await this.db.marketing_plans.create({
      data: {
        ...this.row(who, input, { name, topic, objective: objective.shown, platforms, frequency, days, start, pillars, slots: slots.length }), brief: this.brief(objective.goal, pillars, input.schedule === true), status: "generating", prompt_id: origin.prompt_id, prompt_version: origin.prompt_version,
      },
    });
    await this.send(plan.id, { scope: "all" });
    return { status: "ok", plan_id: plan.id, plan_status: "generating", campaign_name: plan.name, topic: plan.topic, objective: (input.objective || "brand_awareness").toLowerCase(), frequency, duration: input.duration, total_posts: slots.length, platforms, library_thin: thin, prompt_source: origin.prompt_source };
  }

  /** Fills what is still missing: everywhere, in one week or in one post. */
  async fill(who: Who, id: string, scope: Scope) {
    const plan = await this.own(who.org, id);
    const open = await this.open(plan.id, scope);
    const all = await this.db.posts.findMany({ where: { plan_id: plan.id }, select: { content: true, image: true } });
    const counts = { target: all.length, total_generated: all.filter(complete).length };
    if (!open.length) return { status: "ok", plan_id: plan.id, queued: 0, ...counts };
    const { count } = await this.db.marketing_plans.updateMany({
      where: { id: plan.id, OR: [{ status: { not: "generating" } }, { updated_at: { lt: new Date(Date.now() - STUCK) } }] }, data: { status: "generating", error: null, brief: { ...briefOf(plan), schedule: false, before: plan.status === "scheduled" ? "scheduled" : null } },
    });
    if (!count) throw busy();
    await this.send(plan.id, scope);
    return { status: "processing", plan_id: plan.id, queued: open.length, ...counts };
  }

  async list(org: string) {
    const plans = await this.db.marketing_plans.findMany({ where: { organization_id: org }, orderBy: [{ created_at: "desc" }, { id: "asc" }], take: 30 });
    const rows = await this.db.posts.findMany({ where: { organization_id: org, plan_id: { in: plans.map((p) => p.id) } }, select: { plan_id: true, content: true, image: true } });
    return plans.map((p) => this.shown(p, rows.filter((r) => r.plan_id === p.id)));
  }

  async get(org: string, id: string) {
    const plan = await this.own(org, id);
    const rows = await this.db.posts.findMany({ where: { plan_id: plan.id }, orderBy: [{ published_at: { sort: "asc", nulls: "last" } }, { id: "asc" }] });
    return { status: "ok", plan: this.shown(plan, rows), posts: rows.map(({ settings: _s, lineage: _l, ...post }) => ({ ...post, generated: complete(post), problem: traces({ lineage: _l }).problem ?? null })) };
  }

  /** Drafts go with their plan. What is planned or live stays, on its own. */
  async remove(org: string, id: string) {
    const plan = await this.own(org, id);
    await this.db.$transaction([
      this.db.posts.updateMany({ where: { plan_id: plan.id, state: "DRAFT", deleted_at: null }, data: { deleted_at: new Date() } }), this.db.posts.updateMany({ where: { plan_id: plan.id }, data: { plan_id: null } }), this.db.marketing_plans.delete({ where: { id: plan.id } }),
    ]);
    return { status: "ok" };
  }

  /** Sends the finished drafts to be published on their days. Half a post would only fail, so it stays a draft. */
  async schedule(org: string, id: string) {
    const plan = await this.own(org, id);
    if (plan.status === "generating") throw busy();
    const ready = (await this.db.posts.findMany({ where: { plan_id: plan.id, state: "DRAFT" } })).filter(complete);
    if (!ready.length) throw refuse("NO_CONTENT_YET", "Nothing is ready to schedule. Generate the content first.");
    let [scheduled, past, not_connected] = [0, 0, 0];
    for (const post of ready) {
      const card = await this.channels.cardFor(org, post.platform ?? "instagram", post.integration_id);
      if (!card) not_connected++;
      // It would go out this very minute, which is not what a plan is for.
      else if (!post.published_at || post.published_at <= new Date()) past++;
      else scheduled += (await this.db.posts.updateMany({ where: { id: post.id, state: "DRAFT", deleted_at: null }, data: { state: "QUEUE", integration_id: card, error: null } })).count;
    }
    if (!scheduled) throw past ? refuse("PLAN_DATES_PASSED", "The days of these posts have passed. Give them new dates first.", { past, not_connected }) : refuse("MISSING_EXTERNAL_CREDS", "The channels of this plan are not connected any more. Connect them in Integrations first.", { not_connected });
    await this.db.marketing_plans.update({ where: { id: plan.id }, data: { status: "scheduled" } });
    return { status: "ok", scheduled, past, not_connected };
  }

  /* ── In the worker ──────────────────────────────────────────────────── */

  async run(id: string, scope: Scope): Promise<void> {
    const plan = await this.db.marketing_plans.findUnique({ where: { id } });
    if (plan?.status !== "generating") return;
    const who: Who = { org: plan.organization_id, user: plan.user_id };
    let stopped = false;
    if (!(await this.db.posts.count({ where: { plan_id: id, deleted_at: undefined } }))) stopped = await this.first(plan, who);
    const problems: string[] = [];
    for (const post of stopped ? [] : await this.open(id, scope)) {
      // Somebody may have deleted the plan meanwhile.
      if (!(await this.db.marketing_plans.count({ where: { id, status: "generating" } }))) return;
      let problem: string | null;
      try {
        problem = await this.one(who, plan, post);
      } catch (e) {
        stopped = e instanceof AiQuotaError || (e as { getStatus?: () => number }).getStatus?.() === 403;
        if (stopped) break;
        problem = (e as { getResponse?: () => { reason_code?: string } }).getResponse?.().reason_code ?? "generation_error";
      }
      if (problem) problems.push(problem);
      await this.note(post.id, problem);
    }
    if (stopped) for (const post of await this.open(id, scope)) await this.note(post.id, "quota_reached");
    await this.finish(plan, stopped ? "quota_reached" : (problems[0] ?? null));
  }

  async lost(id: string): Promise<void> {
    const plan = await this.db.marketing_plans.findUnique({ where: { id } });
    if (plan?.status === "generating") await this.finish(plan, "generation_error");
  }

  /** Asks for the ideas and puts every post on the calendar before any of them is made. True when the money for the AI has run out. */
  private async first(plan: marketing_plans, who: Who): Promise<boolean> {
    const persona = await this.writer.persona(who.org);
    const { goal, pillars } = briefOf(plan);
    const platforms = strings(plan.platforms);
    const slots = slotsOf(plan.starts_on, plan.duration_days, plan.frequency);
    const channels = slots.map((_, i) => platforms[i % platforms.length]);
    const formats = formatsOf(persona);
    const base = (await this.prompts.systemFor("marketing", who.org)) + directives(persona);
    let stopped = false;
    let items: Record<string, unknown>[] = [];
    try {
      const prompt = plannerPrompt({ name: plan.name, topic: plan.topic, goal, frequency: plan.frequency, days: plan.duration_days, tone: plan.tone }, persona, pillars, formats, channels);
      items = rowsOf((await this.writer.ask(this.writer.meta(who, "generate_content_plan"), base + prompt, `Generate the plan of ${slots.length} posts now.`, { maxTokens: 4000, temperature: 0.5 }))?.posts);
    } catch {
      stopped = true;
    }
    const [spare, kinds] = [share(pillars, slots.length), share(formats, slots.length)];
    const ideas = slots.map((_, i): Idea => {
      const item = items[i] ?? {};
      const named = text(item.pillar).toLowerCase();
      const pillar = pillars.find((p) => named && [p.name, p.id].some((k) => k.toLowerCase() === named)) ?? spare[i];
      const format = ["single_image", "carousel"].includes(text(item.format)) ? text(item.format) : kinds[i].id;
      return { topic: text(item.sub_topic) || `${pillar.name} — ${plan.topic}`, type: carried(channels[i], format), hook_angle: ANGLES.includes(text(item.hook_angle)) ? text(item.hook_angle) : "insight", pillar };
    });
    await this.lay(plan, slots, persona, ideas);
    await this.db.marketing_plans.update({ where: { id: plan.id }, data: { pillar_ids: [...new Set(ideas.map((i) => i.pillar!.id))] } });
    return stopped;
  }

  /** The words and the picture of one post, always in its own row. What is there already is not paid for again. */
  private async one(who: Who, plan: marketing_plans, post: posts): Promise<string | null> {
    const trace = traces(post);
    const ask = { platform: post.platform, topic: post.topic, pillar_id: post.pillar_id, cta_id: trace.cta_id as string | null, goal: briefOf(plan).goal, tone: plan.tone, visual_style: plan.visual_style };
    const version = await this.jobs.version(who.org);
    const save = (data: Prisma.postsUncheckedUpdateManyInput, more: Prisma.InputJsonObject) => {
      Object.assign(trace, more);
      return this.db.posts.updateMany({ where: { id: post.id, state: { not: "PUBLISHED" }, deleted_at: null }, data: { ...data, lineage: trace as Prisma.InputJsonObject } });
    };
    if (post.post_type === "carousel" && !hasFile(post)) {
      const made = await this.writer.carousel(who, ask);
      if (!made.slides.length) return made.ai_error ?? "empty_response";
      await save({ slides: made.slides as unknown as Prisma.InputJsonValue, prompt_id: made.prompt_id, prompt_version: made.prompt_version, ...(post.content?.trim() ? {} : { content: made.caption, hashtags: made.hashtags }) }, lineage(null, { aspect_ratio: made.aspect_ratio, image_style: made.style }, version));
      const pictures = await this.jobs.drawSlides(who, post.id, made);
      return !pictures ? "image_generation_failed" : made.caption || post.content?.trim() ? null : "empty_response";
    }
    let problem: string | null = null;
    if (!post.content?.trim()) {
      const copy = await this.writer.copy(who, { ...ask, hook_angle: (trace.hook_angle ?? trace.hook) as string | null });
      if (copy.caption) await save({ content: copy.caption, hashtags: copy.hashtags, cta: copy.cta, variations: [copy.variation2, copy.variation3].filter((v): v is string => v !== null), prompt_id: copy.prompt_id, prompt_version: copy.prompt_version }, lineage(copy, null, version));
      else problem = copy.ai_error ?? "empty_response";
    }
    if (!hasFile(post)) {
      const made = await this.writer.picture(who, { ...ask, hook_angle: trace.hook_angle as string | null });
      if (made.picture) await save({ image: [made.picture] }, lineage(null, made, version));
      else problem ??= "image_generation_failed";
    }
    return problem;
  }

  private async finish(plan: marketing_plans, error: string | null): Promise<void> {
    const rows = await this.db.posts.findMany({ where: { plan_id: plan.id }, select: { content: true, image: true } });
    const made = rows.filter(complete).length;
    const { before, schedule } = briefOf(plan);
    const status = !made ? "failed" : made < rows.length ? "partial" : "ready";
    const { count } = await this.db.marketing_plans.updateMany({ where: { id: plan.id, status: "generating" }, data: { status: before ?? status, error } });
    if (!count) return;
    if (schedule && status === "ready") await this.schedule(plan.organization_id, plan.id).catch(() => undefined);
    if (plan.user_id) await this.events.tell(plan.organization_id, plan.user_id, made ? "content_ready" : "content_failed", made ? "Your content plan is ready." : "Your content plan could not be made.", "/marketing#strategy");
  }

  /* ── Small things ───────────────────────────────────────────────────── */

  /** Plans begin tomorrow, so that no post is for an hour that has passed. */
  private start = async (org: string): Promise<Date> => addDays(await todayAt(this.db, org), 1);

  private nowhere = () => refuse("NO_CONNECTED_PLATFORMS", "Connect a social account first. Posts are only made for channels that are connected.");

  private brief = (goal: string, pillars: Pillar[], schedule = false): Brief => ({ goal, pillars, schedule, before: null });

  private row(who: Who, look: Look, p: { name: string; topic: string; objective: string; platforms: string[]; frequency: string; days: number; start: Date; pillars: Pillar[]; slots: number }) {
    return {
      organization_id: who.org, user_id: who.user, name: cut(p.name, 160), topic: cut(p.topic, 500), objective: p.objective, platforms: p.platforms, frequency: p.frequency, duration_days: p.days, tone: cut(look.tone?.trim() ?? "", 60) || null, visual_style: cut(look.visual_style?.trim() ?? "", 120) || null,
      pillar_ids: p.pillars.map((x) => x.id), starts_on: p.start, posts_target: p.slots,
    };
  }

  private async lay(plan: marketing_plans, slots: Slot[], persona: Persona, ideas: Idea[]): Promise<void> {
    const { timezone } = await settingsOf(this.db, plan.organization_id);
    const platforms = strings(plan.platforms);
    const best = await this.hours.of(plan.organization_id, platforms);
    const cards = Object.fromEntries(await Promise.all(platforms.map(async (p) => [p, await this.channels.cardFor(plan.organization_id, p)] as const)));
    await this.db.posts.createMany({
      data: slots.map((slot, i) => {
        const { topic, type, hook, hook_angle, pillar } = ideas[i];
        const platform = platforms[i % platforms.length];
        const cta_id = pickCtaId(persona, platform, pillar?.id, i);
        return {
          id: cuid(), organization_id: plan.organization_id, source: "agent", plan_id: plan.id, week_index: slot.week, platform, integration_id: cards[platform], post_type: type, topic: cut(topic, 250), pillar_id: pillar?.id ?? null, prompt_id: plan.prompt_id, prompt_version: plan.prompt_version,
          published_at: momentIn(slot.day, `${String(best[platform][i % best[platform].length]).padStart(2, "0")}:00`, timezone), lineage: { ...(cta_id ? { cta_id } : {}), ...(hook ? { hook } : {}), ...(hook_angle ? { hook_angle } : {}) },
        };
      }),
    });
  }

  private async open(planId: string, { scope, week_index, post_id }: Scope): Promise<posts[]> {
    const rows = await this.db.posts.findMany({ where: { plan_id: planId, state: "DRAFT", ...(scope === "week" ? { week_index: week_index ?? 0 } : scope === "post" ? { id: post_id ?? "" } : {}) }, orderBy: [{ published_at: "asc" }, { id: "asc" }] });
    return rows.filter((p) => !complete(p)).slice(0, MAX_PER_RUN);
  }

  /** Why a post is not whole yet, for the card on the screen. */
  private async note(postId: string, problem: string | null): Promise<void> {
    const post = await this.db.posts.findFirst({ where: { id: postId }, select: { lineage: true } });
    if (!post) return;
    const { problem: _old, ...kept } = traces(post);
    await this.db.posts.update({ where: { id: postId }, data: { lineage: { ...kept, ...(problem ? { problem } : {}) } } });
  }

  private async own(org: string, id: string): Promise<marketing_plans> {
    const plan = await this.db.marketing_plans.findFirst({ where: { id, organization_id: org } });
    if (!plan) throw refuse("PLAN_NOT_FOUND", "This plan no longer exists.");
    return plan;
  }

  private shown({ brief: _b, organization_id: _o, prompt_id: _p, prompt_version: _v, ...plan }: marketing_plans, rows: Pick<posts, "content" | "image">[]) {
    return { ...plan, posts_target: rows.length || plan.posts_target, generated_count: rows.filter(complete).length, weeks: Math.ceil(plan.duration_days / 7) };
  }

  private send(id: string, scope: Scope) {
    return this.queue.slow.add("marketing-plan", { id, scope }, { attempts: 1 });
  }
}
