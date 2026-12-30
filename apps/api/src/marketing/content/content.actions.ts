import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { type ActionContext, ActionRegistry, defineAction } from "../../business/actions/registry";
import { flag, id, whole, words } from "../../business/catalog/core";
import { BrandService } from "./brand.service";
import { ContentJobs } from "./jobs.service";
import { ContentPlans } from "./plans.service";
import { ContentPosts } from "./posts.service";
import { ContentWriter, type Who } from "./writer.service";

const who = (ctx: ActionContext): Who => ({ org: ctx.organizationId, user: ctx.me?.user.id ?? null });
const topic = words(1000);
const platform = words(20);
const ask = { platform, topic, goal: words(200), pillar_id: words(120), cta_id: words(120), hook_angle: words(300) };
const look = { style: words(2000), lighting: words(500), color_palette: words(500), composition: words(500) };
const post = {
  caption: z.string().max(5000, "The text can have 5000 characters at most.").nullish(), platform, post_type: words(20), topic, cta: words(1000), hashtags: z.union([z.string().max(4000), z.array(z.string().max(200)).max(100)]).nullish(), media_id: words(64), media_ids: z.array(id).max(10).nullish(), integration_id: words(64),
};
const plan = { platforms: z.array(z.string().max(20)).max(10).nullish(), frequency: words(20), tone: words(60), visual_style: words(120), pillar_ids: z.array(z.string().max(120)).max(50).nullish() };
const when = z.string("Choose a date and a time.").refine((v) => !Number.isNaN(Date.parse(v)), "The date is not valid.").transform((v) => new Date(v));

@Injectable()
export class ContentActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly posts: ContentPosts, private readonly jobs: ContentJobs, private readonly brand: BrandService, private readonly writer: ContentWriter, private readonly plans: ContentPlans) {}

  onModuleInit(): void {
    const team = { engine: "Marketing", module: "marketing", role: "USER", risk: "safe", via: ["http", "agent", "flow", "api"] } as const;
    const { posts, jobs, brand, writer, plans } = this;
    this.registry.register([
      defineAction({ ...team, name: "generate_content", input: z.object({ ...ask, post_type: words(20), persist: flag }), run: (ctx, input) => posts.generate(who(ctx), input) }),
      defineAction({ ...team, name: "generate_image", input: z.object({ ...ask, ...look, post_id: words(64) }), run: (ctx, input) => jobs.image(who(ctx), input, ctx.via === "flow") }),
      defineAction({ ...team, name: "generate_carousel", input: z.object({ ...ask, style: words(40), slide_count: whole.nullish() }), run: (ctx, input) => jobs.carousel(who(ctx), input, ctx.via === "flow") }),
      defineAction({
        ...team, name: "generate_batch", input: z.object({ items: z.array(z.unknown()).max(1000).nullish(), topic, platform, goal: words(200), count: whole.nullish(), content_type: words(20).transform((v) => v ?? undefined), with_images: flag, style: words(40), slide_count: whole.nullish() }),
        run: (ctx, input) => jobs.batch(who(ctx), input),
      }),
      defineAction({ ...team, name: "get_branding", reads: true, input: z.object({}), run: async (ctx) => ({ status: "ok", brand: await brand.of(ctx.organizationId) }) }),
      defineAction({ ...team, name: "save_branding", input: z.object({ logo_path: words(2048), primary_color: words(40), handle: words(200) }), run: async (ctx, input) => ({ status: "ok", brand: await brand.save(ctx.organizationId, input) }) }),
      defineAction({ ...team, name: "create_post", input: z.object(post), run: (ctx, input) => posts.create(who(ctx), input) }),
      defineAction({ ...team, name: "update_post", input: z.object({ ...post, post_id: words(64), variations: z.array(z.string().max(5000)).max(5).nullish() }), run: (ctx, { post_id, ...input }) => posts.update(who(ctx), post_id ?? "", input) }),
      defineAction({ ...team, name: "delete_post", risk: "risky", input: z.object({ post_id: words(64) }), run: (ctx, input) => posts.remove(who(ctx), input.post_id ?? "") }),
      defineAction({ ...team, name: "schedule_post", risk: "risky", input: z.object({ post_id: words(64), scheduled_at: when }), run: (ctx, input) => posts.schedule(who(ctx), input.post_id ?? "", input.scheduled_at) }),
      // Everybody sees what goes out here, and it cannot be called back.
      defineAction({ ...team, name: "publish_post", risk: "critical", input: z.object({ post_id: words(64), platform }), run: (ctx, input) => posts.publish(who(ctx), input.post_id ?? "", input.platform) }),
      defineAction({ ...team, name: "generate_plan", input: z.object({ ...plan, name: words(160), topic, objective: words(40), duration_days: whole.nullish() }), run: (ctx, input) => plans.outline(who(ctx), input) }),
      defineAction({
        ...team, name: "generate_content_plan", input: z.object({ ...plan, campaign_name: words(200), topic, objective: words(40), duration: words(20), schedule: flag }),
        // Only a person at the screen can have it scheduled in the same go; for anybody else that is a question of its own.
        run: (ctx, input) => plans.generate(who(ctx), { ...input, schedule: input.schedule === true && ctx.via === "http" }),
      }),
      defineAction({
        ...team, name: "generate_plan_content", input: z.object({ plan_id: words(64), scope: z.enum(["all", "week", "post"]).nullish(), week_index: whole.nullish(), post_id: words(64) }),
        run: (ctx, { plan_id, scope, ...input }) => plans.fill(who(ctx), plan_id ?? "", { ...input, scope: scope ?? "all" }),
      }),
      defineAction({ ...team, name: "list_plans", reads: true, input: z.object({}), run: async (ctx) => ({ status: "ok", plans: await plans.list(ctx.organizationId) }) }),
      defineAction({ ...team, name: "get_plan", reads: true, input: z.object({ plan_id: words(64) }), run: (ctx, input) => plans.get(ctx.organizationId, input.plan_id ?? "") }),
      defineAction({ ...team, name: "delete_plan", risk: "risky", input: z.object({ plan_id: words(64) }), run: (ctx, input) => plans.remove(ctx.organizationId, input.plan_id ?? "") }),
      defineAction({ ...team, name: "schedule_plan", risk: "risky", input: z.object({ plan_id: words(64) }), run: (ctx, input) => plans.schedule(ctx.organizationId, input.plan_id ?? "") }),
      // Makes one real picture to see whether it works, so only a person at a screen may ask for it.
      defineAction({ ...team, name: "test_gemini", via: ["http"], reads: true, input: z.object({}), run: async (ctx) => ({ status: "ok", ...(await writer.test(who(ctx))) }) }),
    ]);
  }
}
