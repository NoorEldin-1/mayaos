import { Body, Controller, Delete, Get, HttpCode, Logger, Post, Put } from "@nestjs/common";
import type { mail_settings, organizations, users } from "@prisma/client";
import { z } from "zod";
import { MinRole, Org, User } from "../auth/context";
import { Events } from "../business/events";
import { encryptString } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, invalid, parse, pick } from "../common/http";
import { Cache } from "../common/redis";
import { publicAddress } from "../common/ssrf";
import { letter, MailService, plainHtml } from "../mail/mail.service";
import { HostNotAllowed, WorkspaceMail } from "../mail/workspace-mail.service";

const address = z.email("The email field must be a valid email address.").max(255);
const input = z.object({
  host: z.string("Write the address of the mail server.").trim().min(1, "Write the address of the mail server.").max(255), port: z.coerce.number().int().min(1).max(65535).default(587),
  encryption: z.enum(["tls", "ssl", "none"]).default("tls"), username: z.string().max(255).nullish(), password: z.string().max(1024).nullish(), from_address: address, from_name: z.string().max(255).nullish(),
});
const HOST = "This server address is not allowed. Use the public name of your mail server.";

/** The password never leaves the server again. */
const shown = (s: mail_settings) => ({ ...pick(s, ["host", "port", "encryption", "username", "from_address", "from_name", "is_active", "verified_at"]), has_password: Boolean(s.password) });

/** The mail server a workspace sends its emails to customers from. */
@MinRole("ADMIN")
@Controller("api/settings/mail")
export class MailSettingsController {
  private readonly log = new Logger("mail-settings");

  constructor(private readonly db: Db, private readonly mail: WorkspaceMail, private readonly platform: MailService, private readonly events: Events, private readonly cache: Cache) {}

  @Get()
  async show(@Org() org: organizations) {
    const row = await this.db.mail_settings.findUnique({ where: { organization_id: org.id } });
    return { settings: row && shown(row), platform_ready: this.platform.ready };
  }

  @Put()
  async save(@Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const { password, ...data } = parse(input, body);
    if (!(await publicAddress(data.host))) throw invalid({ host: HOST });
    const old = await this.db.mail_settings.findUnique({ where: { organization_id: org.id } });
    const values = { ...data, username: data.username ?? null, from_name: data.from_name ?? null, ...(password ? { password: encryptString(password) } : {}) };
    // A stored password goes only to the server it was written for.
    if (old?.password && !password && data.host !== old.host) throw invalid({ password: "Write the password again, because the server changed." });
    const same = old && !password && (["port", "encryption", "username", "from_address"] as const).every((k) => old[k] === values[k]) && old.host === data.host;
    const row = await this.db.mail_settings.upsert({
      where: { organization_id: org.id }, create: { organization_id: org.id, ...values },
      // Another server or sender has to pass the test before customers get anything from it.
      update: { ...values, ...(same ? {} : { is_active: false, verified_at: null }) },
    });
    await this.events.record(org.id, user.id, "updated", "mail_settings", null, row.host);
    return { settings: shown(row), platform_ready: this.platform.ready };
  }

  /** Really sends one email. Only then are the settings used. */
  @Post("test")
  @HttpCode(200)
  async test(@Body() body: unknown, @Org() org: organizations) {
    const { to } = parse(z.object({ to: address.nullish() }), body);
    const row = await this.db.mail_settings.findUnique({ where: { organization_id: org.id } });
    if (!row) throw new ApiError(422, "Save the mail server first.", { reason_code: "NOT_CONFIGURED" });
    if ((await this.cache.hit(`mail-test:${org.id}`, 3600)) > 20) throw new ApiError(429, "Too many attempts. Please try again later.");
    try {
      const transport = await this.mail.connect(row);
      const text = "This is a test of your mail server. You can ignore this email.";
      await transport.sendMail(letter({ name: row.from_name || org.name, address: row.from_address }, to ?? row.from_address, `${org.name}: mail server test`, plainHtml(org.name, text), { text })).finally(() => transport.close());
    } catch (e) {
      if (e instanceof HostNotAllowed) throw invalid({ host: HOST });
      // The raw answer would tell strangers what listens where, so only the log keeps it.
      this.log.warn(`${org.id}: ${(e as Error).message}`);
      throw new ApiError(422, "The mail server did not accept the test. Check the address, the port, the user name and the password.", { reason_code: "SMTP_FAILED" });
    }
    const saved = await this.db.mail_settings.update({ where: { organization_id: org.id }, data: { is_active: true, verified_at: new Date() } });
    return { settings: shown(saved), platform_ready: this.platform.ready };
  }

  @Delete()
  async remove(@Org() org: organizations, @User() user: users) {
    await this.db.mail_settings.deleteMany({ where: { organization_id: org.id } });
    await this.events.record(org.id, user.id, "deleted", "mail_settings", null, null);
    return { settings: null, platform_ready: this.platform.ready };
  }
}
