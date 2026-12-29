import { isIP } from "net";
import { Injectable } from "@nestjs/common";
import type { mail_settings } from "@prisma/client";
import { createTransport, type Transporter } from "nodemailer";
import { decryptString } from "../common/crypto";
import { Db } from "../common/db";
import { publicAddress } from "../common/ssrf";
import { letter, type LetterExtras, MailService } from "./mail.service";

const TEN_SECONDS = 10_000;

export class HostNotAllowed extends Error {
  constructor() {
    super("The address of the mail server is not allowed.");
  }
}

/** Email to customers: from the workspace's own mail server when it has one that was tested, else from the platform's. */
@Injectable()
export class WorkspaceMail {
  constructor(private readonly db: Db, private readonly platform: MailService) {}

  /** Only a server that passed its test is used. */
  async own(organizationId: string): Promise<mail_settings | null> {
    return this.db.mail_settings.findFirst({ where: { organization_id: organizationId, is_active: true } });
  }

  async ready(organizationId: string): Promise<boolean> {
    return this.platform.ready || (await this.own(organizationId)) !== null;
  }

  async send(organizationId: string, to: string, subject: string, html: string, { from, ...rest }: { from: string } & LetterExtras): Promise<string | null> {
    const own = await this.own(organizationId);
    if (!own) {
      await this.platform.campaign(to, subject, html, { from, ...rest });
      return null;
    }
    const transport = await this.connect(own);
    try {
      const info = await transport.sendMail(letter({ name: own.from_name || from, address: own.from_address }, to, subject, html, rest));
      return info.messageId ?? null;
    } finally {
      transport.close();
    }
  }

  /** The name is looked up here and the connection goes to that address, so it can never reach our own network. */
  async connect(s: mail_settings): Promise<Transporter> {
    const host = await publicAddress(s.host);
    if (!host) throw new HostNotAllowed();
    return createTransport({
      host, port: s.port, secure: s.encryption === "ssl", requireTLS: s.encryption === "tls", ignoreTLS: s.encryption === "none",
      ...(isIP(s.host) ? {} : { tls: { servername: s.host } }),
      ...(s.username ? { auth: { user: s.username, pass: s.password ? decryptString(s.password) : "" } } : {}),
      connectionTimeout: TEN_SECONDS, greetingTimeout: TEN_SECONDS, socketTimeout: TEN_SECONDS,
    });
  }
}
