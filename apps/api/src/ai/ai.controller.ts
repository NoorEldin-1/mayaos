import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import type { Response } from "express";
import { z } from "zod";
import { Org, User } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, parse } from "../common/http";
import { Cache } from "../common/redis";
import { appUrl } from "../mail/mail.service";
import { MediaService } from "../media/media.service";
import { PublishQueue } from "../posts/publish.queue";
import { AiService } from "./ai.service";

const PER_MINUTE = 20;
const platform = z.string().max(50).nullish();

/** AI calls cost money, so each person gets a limited number a minute. */
export async function limitAi(cache: Cache, userId: string): Promise<void> {
  if ((await cache.hit(`ai:${userId}`, 60)) > PER_MINUTE) throw new ApiError(429, "Too Many Attempts.");
}

@Controller("api/ai")
export class AiController {
  constructor(private readonly ai: AiService, private readonly db: Db, private readonly cache: Cache, private readonly media: MediaService, private readonly queue: PublishQueue) {}

  @Get("status")
  status() {
    return { enabled: this.ai.isEnabled() };
  }

  @Post("generate-posts")
  @HttpCode(200)
  async posts(@Body() body: unknown, @User() user: users) {
    const data = parse(z.object({ topic: z.string().max(500), platform, count: z.coerce.number().int().min(1).max(10).nullish() }), body);
    await limitAi(this.cache, user.id);
    return { posts: await this.ai.generatePosts(data.topic, data.platform ?? "general", data.count ?? 5) };
  }

  @Post("improve")
  @HttpCode(200)
  async improve(@Body() body: unknown, @User() user: users) {
    const data = parse(z.object({ content: z.string().max(5000), platform }), body);
    await limitAi(this.cache, user.id);
    return { content: (await this.ai.improve(data.content, data.platform ?? "general")) || data.content };
  }

  @Post("extract-url")
  @HttpCode(200)
  async extract(@Body() body: unknown, @User() user: users) {
    const { url } = parse(z.object({ url: z.string().max(2048) }), body);
    await limitAi(this.cache, user.id);
    return { content: await this.ai.summarizePage(url) };
  }

  /** An image takes up to a minute: the worker makes it and the page asks for the result. */
  @Post("generate-image")
  @HttpCode(202)
  async image(@Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const { prompt } = parse(z.object({ prompt: z.string().max(1000) }), body);
    await limitAi(this.cache, user.id);
    const job = await this.db.ai_image_jobs.create({ data: { organization_id: org.id, user_id: user.id, prompt } });
    await this.queue.queue.add("ai-image", { id: job.id }, { attempts: 3, backoff: { type: "fixed", delay: 15_000 } });
    return { status: job.status, job_id: job.id, status_url: appUrl(`/api/ai/image-status/${job.id}`) };
  }

  @Get("image-status/:id")
  async imageStatus(@Param("id") id: string, @Org() org: organizations) {
    const job = found(await this.db.ai_image_jobs.findFirst({ where: { id, organization_id: org.id } }));
    const item = job.status === "done" && job.media_id ? await this.db.media.findFirst({ where: { id: job.media_id } }) : null;
    return {
      job_id: job.id, status: job.status,
      ...(item ? { url: this.media.url(item), media_id: item.id } : {}),
      ...(job.status === "failed" ? { error: job.error } : {}),
    };
  }

  @Get("stream")
  async stream(@Query() query: unknown, @User() user: users, @Res() res: Response) {
    const data = parse(z.object({ topic: z.string().max(500), platform }), query);
    await limitAi(this.cache, user.id);
    const pieces = this.ai.stream(data.topic, data.platform ?? "general");
    // The first piece is read before answering, so a failure is still a normal error.
    let next = await pieces.next();
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Accel-Buffering": "no" });
    for (; !next.done; next = await pieces.next()) res.write(`data: ${JSON.stringify({ text: next.value })}\n\n`);
    res.end("data: [DONE]\n\n");
  }
}
