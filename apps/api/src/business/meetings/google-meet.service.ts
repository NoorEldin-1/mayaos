import { Injectable, Logger } from "@nestjs/common";
import type { integrations } from "@prisma/client";
import { encryptString } from "../../common/crypto";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { IntegrationsService } from "../../integrations/integrations.service";
import { getAs, type Json } from "../../integrations/meta/graph";
import { freshToken, GOOGLE } from "../../messaging/drivers/mailbox";
import { ActionRegistry } from "../actions/registry";
import { DAY } from "../support";
import { HUB, MeetingsService } from "./meetings.service";

const CALENDAR = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const text = (value: unknown, max = 255): string | null => (typeof value === "string" && value.trim() ? cut(value.trim(), max) : null);
const at = (value: unknown): Date | null => {
  const date = new Date(String(value ?? ""));
  return Number.isNaN(date.getTime()) ? null : date;
};

/** The meetings in the Google calendar of a workspace, and their recordings, which Google Meet leaves in the Drive of the host. */
@Injectable()
export class GoogleMeet {
  private readonly log = new Logger("google-meet");

  constructor(private readonly db: Db, private readonly store: IntegrationsService, private readonly registry: ActionRegistry, private readonly meetings: MeetingsService) {}

  /** All workspaces, or the one that was just connected. */
  async sync(organizationId?: string): Promise<void> {
    for (const card of await this.db.integrations.findMany({ where: { identifier: "google", disabled: false, ...(organizationId ? { organization_id: organizationId } : {}) }, orderBy: { created_at: "asc" } })) {
      try {
        if (!organizationId && !(await this.registry.enabled(card.organization_id, HUB))) continue;
        const token = await freshToken(this.store, this.store.open(card), GOOGLE);
        if (!token) continue;
        await this.calendar(card, token);
        await this.recordings(card, token);
      } catch (e) {
        this.log.error(`${card.organization_id}: ${(e as Error).message}`);
      }
    }
  }

  /** Yesterday and the next 30 days. */
  private async calendar(card: integrations, token: string): Promise<void> {
    const res = await getAs(token, CALENDAR, { timeMin: new Date(Date.now() - DAY).toISOString(), timeMax: new Date(Date.now() + 30 * DAY).toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: 100 });
    if (!res.ok) return;
    for (const event of (res.json.items ?? []) as Json[]) {
      const external_id = text(event.id, 1024);
      if (!external_id) continue;
      const own = { organization_id: card.organization_id, external_id };
      const data = { provider: "google", title: text(event.summary), host: text(event.organizer?.email), started_at: at(event.start?.dateTime), ended_at: at(event.end?.dateTime) };
      const { count } = await this.db.meetings.createMany({ data: [{ ...own, ...data, status: "scheduled" }], skipDuplicates: true });
      // One that is being read, or was read, stays as it is.
      if (!count) await this.db.meetings.updateMany({ where: { ...own, status: { notIn: ["fetching", "analyzing", "analyzed"] } }, data });
    }
  }

  /** Meet names a recording after its meeting, so one without a title is left alone: a wrong recording is worse than none. */
  private async recordings(card: integrations, token: string): Promise<void> {
    const waiting = await this.db.meetings.findMany({ where: { organization_id: card.organization_id, provider: "google", recording_url: null, status: "scheduled", title: { not: null }, started_at: { lte: new Date() } }, orderBy: { started_at: "asc" } });
    if (!waiting.length) return;
    const res = await getAs(token, DRIVE, { q: "mimeType='video/mp4' and trashed=false", orderBy: "createdTime desc", pageSize: 100, spaces: "drive", fields: "files(id,name,createdTime)" });
    if (!res.ok) return;
    // The oldest first: a meeting of every week takes the recording that followed it, not the latest.
    const files = ((res.json.files ?? []) as Json[]).filter((f) => f.id).reverse();
    const used = new Set<string>();
    for (const meeting of waiting) {
      const title = meeting.title!.trim().toLowerCase();
      const next = waiting.find((m) => m.id !== meeting.id && m.title!.trim().toLowerCase() === title && m.started_at! > meeting.started_at!)?.started_at;
      const file = title && files.find((f) => {
        const made = at(f.createdTime);
        return !used.has(f.id) && String(f.name ?? "").toLowerCase().includes(title) && (!made || (made >= meeting.started_at! && (!next || made < next)));
      });
      if (!file) continue;
      used.add(file.id);
      await this.db.meetings.update({ where: { id: meeting.id }, data: { recording_url: encryptString(`${DRIVE}/${encodeURIComponent(file.id)}?alt=media`), status: "pending" } });
      await this.meetings.start(meeting.id);
    }
  }
}
