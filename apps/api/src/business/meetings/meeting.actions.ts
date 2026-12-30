import { Injectable, type OnModuleInit } from "@nestjs/common";
import { Readable } from "stream";
import { z } from "zod";
import { Db } from "../../common/db";
import { safeFetch } from "../../common/ssrf";
import { ActionRegistry, defineAction } from "../actions/registry";
import { id, words } from "../catalog/core";
import { settingsOf } from "../support";
import { HUB, MeetingsService, scheduled } from "./meetings.service";
import { dropRecording, keepStream } from "./recordings";

const MAX_LINKED = 100 * 1024 * 1024;

@Injectable()
export class MeetingActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly meetings: MeetingsService, private readonly db: Db) {}

  onModuleInit(): void {
    const base = { engine: "OperationsHub", module: HUB, role: "MANAGER", risk: "risky", via: ["http", "agent"] } as const;
    const { meetings } = this;
    this.registry.register([
      defineAction({
        ...base, name: "schedule_meeting", risk: "safe", input: scheduled.extend({ timezone: scheduled.shape.timezone.nullish() }),
        run: async (ctx, i) => meetings.schedule(ctx.organizationId, ctx.me?.user.id ?? null, { ...i, timezone: i.timezone ?? (await settingsOf(this.db, ctx.organizationId)).timezone }),
      }),
      defineAction({
        ...base, name: "intake_meeting", input: z.object({ transcript: words(500_000), audio_url: words(2048), meeting_id: id.nullish(), assignee_id: id.nullish(), capture_mode: words(40) }),
        run: async (ctx, i) => {
          const meeting = i.meeting_id ? await meetings.one(ctx.organizationId, i.meeting_id) : null;
          const userId = ctx.me?.user.id ?? null;
          const transcript = i.transcript || (i.audio_url ? await this.heard(ctx.organizationId, userId, i.audio_url) : null);
          return meetings.intake({ organizationId: ctx.organizationId, userId, meeting, transcript, assigneeId: i.assignee_id, mode: i.capture_mode ?? undefined });
        },
      }),
      defineAction({
        ...base, name: "meeting_action", input: z.object({ meeting_id: id, action_type: words(40) }),
        run: async (ctx, i) => meetings.write(ctx.organizationId, ctx.me?.user.id ?? null, await meetings.one(ctx.organizationId, i.meeting_id), i.action_type ?? ""),
      }),
    ]);
  }

  /** The address is somebody's own text, so it may only lead to the public internet. */
  private async heard(organizationId: string, userId: string | null, url: string): Promise<string> {
    const { status, body } = await safeFetch(url, {}, MAX_LINKED);
    const path = await keepStream(Readable.from(status === 200 ? [body] : []));
    return this.meetings.hear(organizationId, userId, path).finally(() => dropRecording(path));
  }
}
