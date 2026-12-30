import { rename } from "fs/promises";
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Req, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { createHmac } from "crypto";
import type { Request, Response } from "express";
import type { StorageEngine } from "multer";
import { z } from "zod";
import { Machine, MinRole } from "../../auth/context";
import { safeEqual } from "../../common/crypto";
import { Db } from "../../common/db";
import { ApiError, cut, found, invalid, parse } from "../../common/http";
import { env, type Json } from "../../integrations/meta/graph";
import { ActionRegistry, refuse } from "../actions/registry";
import { type Actor, isTimezone, Me, momentIn } from "../support";
import { HUB, MeetingsService } from "./meetings.service";
import { dropRecording, keepStream, kindOfRecording, MAX_RECORDING, recordingFile, typeOfRecording } from "./recordings";

/** Straight to the disk: three hours of sound do not belong in the memory of the server. */
const storage: StorageEngine = {
  _handleFile: (_req, file, done) => void keepStream(file.stream, MAX_RECORDING + 1).then((filename) => done(null, { filename }), done),
  _removeFile: (_req, file, done) => void dropRecording(file.filename).then(() => done(null)),
};
const title = z.string().max(160);
const DEFAULT = { mic: "Voice note", recorded: "Screen recording", upload: "Recording" };
const day = z.string().regex(/^2\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "Choose a day.").refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), "Choose a day.");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time.");

@Controller()
export class MeetingsController {
  constructor(private readonly db: Db, private readonly meetings: MeetingsService, private readonly registry: ActionRegistry) {}

  @Get("api/operations/meetings")
  async index(@Me() me: Actor) {
    await this.open(me);
    return this.meetings.library(me.org.id);
  }

  /** What the browser recorded, or a file somebody has. Reading it goes on in the background. */
  @MinRole("MANAGER")
  @Post("api/operations/meetings/record")
  @UseInterceptors(FileInterceptor("audio", { storage, limits: { fileSize: MAX_RECORDING, files: 1 } }))
  async record(@UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown, @Me() me: Actor) {
    try {
      await this.open(me);
      if (!file) throw invalid({ audio: "Choose a recording." });
      const data = parse(z.object({ title: title.nullish(), source: z.enum(["recorded", "mic", "upload"]).nullish() }), body);
      const ext = await kindOfRecording(file.filename);
      if (!ext) throw invalid({ audio: "This is not a recording we can read. Use MP3, M4A, WAV, OGG, WebM or MP4." });
      const source = data.source ?? "recorded";
      const audio_path = `${file.filename}.${ext}`;
      await rename(recordingFile(file.filename), recordingFile(audio_path));
      const meeting = await this.meetings.add(me.org.id, source, { title: data.title || DEFAULT[source], status: "pending", started_at: new Date(), audio_path, created_by: me.user.id });
      await this.meetings.start(meeting.id);
      return { status: "ok", meeting: meeting.id, kind: source === "mic" ? "voice_note" : "recording" };
    } catch (e) {
      await dropRecording(file?.filename ?? null);
      throw e;
    }
  }

  /** Notes, or a transcript from elsewhere. */
  @MinRole("MANAGER")
  @Post("api/operations/meetings/notes")
  async notes(@Body() body: unknown, @Me() me: Actor) {
    await this.open(me);
    const data = parse(z.object({ title, notes: z.string().min(12, "Write a little more, at least 12 characters.").max(500_000) }), body);
    const meeting = await this.meetings.add(me.org.id, "notes", { title: data.title, status: "analyzed", started_at: new Date(), transcript: data.notes, created_by: me.user.id });
    return { status: "ok", meeting: meeting.id };
  }

  @MinRole("MANAGER")
  @Post("api/operations/meetings/schedule")
  async schedule(@Body() body: unknown, @Me() me: Actor) {
    await this.open(me);
    const data = parse(z.object({ title, host: title.nullish(), date: day, start_time: time, end_time: time, timezone: z.string().max(64).refine(isTimezone, "Choose a time zone.") }), body);
    const [started_at, ended_at] = [data.start_time, data.end_time].map((t) => momentIn(data.date, t, data.timezone));
    if (ended_at <= started_at) throw refuse("end_before_start", "The meeting must end after it starts.", { errors: { end_time: ["The meeting must end after it starts."] } });
    const meeting = await this.meetings.add(me.org.id, "scheduled", { title: data.title, host: data.host, status: "scheduled", started_at, ended_at, timezone: data.timezone, created_by: me.user.id });
    return { status: "ok", meeting: meeting.id };
  }

  @MinRole("MANAGER")
  @Post("api/operations/meetings/:id/retry")
  @HttpCode(200)
  async retry(@Param("id") id: string, @Me() me: Actor) {
    await this.open(me);
    await this.meetings.retry(await this.meetings.one(me.org.id, id));
    return { status: "ok" };
  }

  /** The sound itself, while we still have it. */
  @MinRole("MANAGER")
  @Get("api/operations/meetings/:id/recording")
  async recording(@Param("id") id: string, @Me() me: Actor, @Res() res: Response) {
    const { provider, audio_path } = await this.meetings.one(me.org.id, id);
    const path = found(provider === "manual" ? audio_path : null);
    res.sendFile(recordingFile(path), { headers: { "Content-Type": typeOfRecording(path), "Content-Disposition": "inline", "Cache-Control": "private, no-store" } }, (error) => {
      if (error && !res.headersSent) res.status(404).json({ message: "Not found." });
    });
  }

  @MinRole("MANAGER")
  @Delete("api/operations/meetings/:id")
  async remove(@Param("id") id: string, @Me() me: Actor) {
    await this.meetings.remove(await this.meetings.one(me.org.id, id));
    return { status: "ok" };
  }

  private async open(me: Actor): Promise<void> {
    if (!(await this.registry.enabled(me.org.id, HUB))) throw refuse("module_disabled", "This section is not enabled for your workspace.", { module: HUB });
  }

  /** Zoom tells that a recording is ready. */
  @Machine()
  @Post("webhooks/meetings/zoom")
  @HttpCode(200)
  async zoom(@Headers("x-zm-request-timestamp") at: string | undefined, @Headers("x-zm-signature") signature: string | undefined, @Req() req: RawBodyRequest<Request>) {
    const raw = req.rawBody ?? Buffer.alloc(0);
    const secret = env("ZOOM_WEBHOOK_SECRET");
    const sign = (text: string) => createHmac("sha256", secret).update(text).digest("hex");
    const body = read(raw);
    if (body.event === "endpoint.url_validation") {
      const plainToken = String(body.payload?.plainToken ?? "");
      // Anything longer could be the text of a message, and we would sign it for whoever asks.
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(plainToken)) throw new ApiError(400, "Invalid token.");
      return { plainToken, encryptedToken: secret ? sign(plainToken) : null };
    }
    if (!secret || !safeEqual(`v0=${sign(`v0:${at ?? ""}:${raw.toString()}`)}`, signature ?? "")) throw new ApiError(401, "Invalid signature.");
    const object = (body.payload?.object ?? {}) as Json;
    const external = String(object.uuid ?? object.id ?? "");
    if (body.event !== "recording.completed" || !external) return { status: "ignored" };
    const account = String(object.account_id ?? body.payload?.account_id ?? "");
    const card = account ? await this.db.integrations.findFirst({ where: { identifier: "zoom", provider_identifier: account, disabled: false } }) : null;
    if (!card) return { status: "no_connection" };
    const files = (Array.isArray(object.recording_files) ? object.recording_files : []) as Json[];
    const address = (files.find((f) => f.file_type === "MP4") ?? files[0])?.download_url;
    const started = new Date(String(object.start_time ?? ""));
    await this.meetings.bring(card.organization_id, "zoom", cut(external, 255), {
      title: object.topic ? cut(String(object.topic), 255) : null, host: object.host_email ? cut(String(object.host_email), 255) : null, started_at: Number.isNaN(started.getTime()) ? null : started, recording_url: String(address ?? ""),
    });
    return { status: "ok" };
  }
}

function read(raw: Buffer): Json {
  try {
    const value = JSON.parse(raw.toString()) as unknown;
    return value && typeof value === "object" ? (value as Json) : {};
  } catch {
    return {};
  }
}
