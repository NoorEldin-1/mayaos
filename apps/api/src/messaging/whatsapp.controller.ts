import { Body, Controller, Get, Post } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { z } from "zod";
import { Org } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, parse } from "../common/http";
import { cardPayload, ConnectService } from "../integrations/connect.service";
import { IntegrationsService } from "../integrations/integrations.service";
import { graphVersion, Json } from "../integrations/meta/graph";
import type { Connection } from "../integrations/provider";
import { Registry } from "../integrations/registry";
import { WhatsAppProvider } from "./whatsapp.provider";

const metaId = z.string().regex(/^\d{1,64}$/).nullish();
const refused = (e: Error): never => {
  throw new ApiError(422, e.message);
};

@Controller("api")
export class WhatsAppController {
  constructor(private readonly db: Db, private readonly registry: Registry, private readonly store: IntegrationsService, private readonly connect: ConnectService) {}

  /** Public ids the signup popup needs. */
  @Get("integrations/whatsapp/signup-config")
  config() {
    return { app_id: this.provider().app().id, config_id: this.provider().configId(), graph_version: graphVersion() };
  }

  @Post("integrations/whatsapp/finalize")
  async finalize(@Body() body: unknown, @Org() org: organizations) {
    const data = parse(z.object({ code: z.string().max(1024), waba_id: metaId, phone_number_id: metaId }), body);
    const account = await this.provider().signup(data.code, { wabaId: data.waba_id, phoneNumberId: data.phone_number_id }).catch(refused);
    return cardPayload(await this.connect.saveCard(org.id, "whatsapp", account));
  }

  @Get("inbox/whatsapp/templates")
  async templates(@Org() org: organizations) {
    const card = await this.card(org.id);
    const rows = await this.provider().templates(card).catch(refused);
    return {
      account: { name: card.name, number: card.username },
      templates: rows.map((t) => ({
        id: t.id ?? null, name: t.name ?? "", status: t.status ?? "UNKNOWN", category: t.category ?? "", language: t.language ?? "",
        body: ((t.components ?? []) as Json[]).find((c) => c.type === "BODY")?.text ?? "",
      })),
    };
  }

  @Post("inbox/whatsapp/templates")
  async create(@Body() body: unknown, @Org() org: organizations) {
    const data = parse(
      z.object({
        name: z.string().max(512).regex(/^[a-z0-9_]+$/),
        language: z.enum(["en_US", "en", "ar"]),
        category: z.enum(["UTILITY", "MARKETING", "AUTHENTICATION"]),
        body: z.string().max(1024),
      }),
      body,
    );
    const created = await this.provider().createTemplate(await this.card(org.id), data).catch(refused);
    return { ...data, id: created.id ?? null, status: created.status ?? "PENDING", category: created.category ?? data.category };
  }

  private provider(): WhatsAppProvider {
    return this.registry.get("whatsapp") as WhatsAppProvider;
  }

  private async card(organizationId: string): Promise<Connection> {
    const row = await this.db.integrations.findFirst({ where: { organization_id: organizationId, identifier: "whatsapp", disabled: false }, orderBy: { created_at: "asc" } });
    return this.store.open(found(row, "No WhatsApp connection found."));
  }
}
