import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../../business/actions/registry";
import { flag, whole, words } from "../../business/catalog/core";
import type { Who } from "../content/writer.service";
import { EmailCampaigns, SEGMENTS } from "../email.service";
import { PageDesk } from "./page.service";
import { ReplyWriter } from "./replies.service";
import { PostStats } from "./stats.service";

const who = (ctx: ActionContext): Who => ({ org: ctx.organizationId, user: ctx.me?.user.id ?? null });
const platform = words(20);
const integration_id = words(64);
const [comment_id, post_id, message] = [words(120), words(120), words(8000)];
const count = z.coerce.number().min(0).max(2e9).nullish();
const refs = z.array(z.string().max(120)).max(100).nullish();
/** A date, or the seconds since 1970 that Meta itself uses. */
const moment = z.union([z.number(), z.string().max(40)]).nullish().transform((v, ctx) => {
  if (v === null || v === undefined || v === "") return null;
  const at = new Date(/^\d+(\.\d+)?$/.test(String(v)) ? Number(v) * 1000 : String(v));
  const year = Number.isNaN(at.getTime()) ? 0 : at.getUTCFullYear();
  if (year < 2000 || year > 2099) { ctx.addIssue({ code: "custom", message: "The date is not valid." }); return z.NEVER; }
  return at;
});
const post = z.object({ post_id: words(120), post_ref: words(120), platform, reach: count, reactions: count, comments: count, shares: count, saves: count, impressions: count, clicks: count, video_views: count });
const lower = (p: string | null | undefined, usual: string): string => p?.trim().toLowerCase() || usual;

@Injectable()
export class EngagementActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly desk: PageDesk, private readonly stats: PostStats, private readonly replies: ReplyWriter, private readonly emails: EmailCampaigns) {}

  onModuleInit(): void {
    const team = { engine: "Marketing", module: "marketing", role: "USER", risk: "safe", via: ["http", "agent", "flow", "api"] } as const;
    const { desk, stats, replies, emails } = this;
    this.registry.register([
      defineAction({
        ...team, name: "get_stats", reads: (i) => i.write_scores !== true,
        input: z.object({ scope: words(20), platform, integration_id, page_id: words(64), days: whole.nullish(), since: moment, until: moment, posts: z.array(post).max(200).nullish(), write_scores: flag, live: flag, post_ids: refs }),
        run: (ctx, { scope, page_id, posts, ...input }) => {
          const asked = scope ?? "posts";
          if (asked !== "account" && asked !== "posts" && asked !== "both") throw refuse("INVALID_FIELDS", "Choose the account, the posts or both.", { fields: ["scope"] });
          return stats.stats(ctx.organizationId, { ...input, scope: asked, integration_id: input.integration_id ?? page_id, posts: posts?.map((p) => ({ ...p, post_id: p.post_id ?? p.post_ref })) });
        },
      }),
      defineAction({ ...team, name: "sync_insights", input: z.object({ platform, post_ids: refs, integration_id }), run: (ctx, i) => stats.sync(ctx.organizationId, lower(i.platform, "facebook"), i.post_ids ?? [], i.integration_id) }),
      defineAction({ ...team, name: "list_feed", reads: true, input: z.object({ platform, integration_id }), run: (ctx, i) => desk.feed(ctx.organizationId, lower(i.platform, "facebook"), i.integration_id) }),
      defineAction({ ...team, name: "list_post_comments", reads: true, input: z.object({ platform, post_id, integration_id }), run: (ctx, i) => desk.comments(ctx.organizationId, lower(i.platform, "facebook"), i.post_id ?? "", i.integration_id) }),
      defineAction({
        ...team, name: "page_insights", reads: true, input: z.object({ platform, days: whole.nullish(), integration_id }),
        run: (ctx, i) => desk.insights(ctx.organizationId, lower(i.platform, "facebook"), Math.min(90, Math.max(1, i.days ?? 28)), i.integration_id),
      }),
      // From here on everybody can see it.
      defineAction({ ...team, name: "reply_comment", risk: "risky", input: z.object({ platform, comment_id, message, integration_id }), run: (ctx, i) => desk.reply(ctx.organizationId, i.comment_id ?? "", i.message ?? "", i.integration_id) }),
      defineAction({ ...team, name: "comment_on_post", risk: "risky", input: z.object({ platform, post_id, message, integration_id }), run: (ctx, i) => desk.commentOn(ctx.organizationId, lower(i.platform, "instagram"), i.post_id ?? "", i.message ?? "", i.integration_id) }),
      defineAction({ ...team, name: "edit_page_post", risk: "risky", input: z.object({ post_id, message: words(5000), integration_id }), run: (ctx, i) => desk.editPost(ctx.organizationId, i.post_id ?? "", i.message ?? "", i.integration_id) }),
      defineAction({ ...team, name: "delete_page_post", risk: "critical", input: z.object({ post_id, integration_id }), run: (ctx, i) => desk.deletePost(ctx.organizationId, i.post_id ?? "", i.integration_id) }),
      defineAction({ ...team, name: "like_comment", input: z.object({ platform, comment_id, integration_id }), run: (ctx, i) => desk.like(ctx.organizationId, i.comment_id ?? "", i.integration_id) }),
      defineAction({ ...team, name: "hide_comment", risk: "risky", input: z.object({ platform, comment_id, hidden: flag, post_id, integration_id }), run: (ctx, i) => desk.hide(ctx.organizationId, i.comment_id ?? "", i.hidden ?? true, i.post_id, i.integration_id) }),
      defineAction({ ...team, name: "delete_comment", risk: "critical", input: z.object({ platform, comment_id, integration_id }), run: (ctx, i) => desk.deleteComment(ctx.organizationId, i.comment_id ?? "", i.integration_id) }),
      defineAction({ ...team, name: "suggest_reply", input: z.object({ platform, comment_text: words(8000), reply_text: words(8000), comment_id, post_reply: flag, integration_id }), run: (ctx, i) => replies.suggest(who(ctx), i, ctx.via) }),
      defineAction({
        ...team, name: "send_email", role: "ADMIN", risk: "critical", via: ["http", "agent"],
        input: z.object({ subject: words(255), body: words(19_000), segment: words(20), customer_id: words(64), to_email: words(255), to_name: words(200) }),
        run: (ctx, { subject, body, segment, customer_id, to_email, to_name }) => {
          if (!subject?.trim() || !body?.trim()) throw refuse("MISSING_CONTENT", "Write the subject and the text of the email.");
          if (to_email && !z.email().safeParse(to_email.trim()).success) throw refuse("NO_RECIPIENTS", "The email address is not valid.");
          const group = SEGMENTS.find((s) => s === segment?.toLowerCase()) ?? "all";
          return emails.broadcast(ctx.organizationId, ctx.me?.user.id ?? null, { subject: subject.trim(), body: body.trim(), audience: to_email ? { to_email: to_email.trim(), to_name } : customer_id ? { customer_id } : { segment: group } });
        },
      }),
    ]);
  }
}
