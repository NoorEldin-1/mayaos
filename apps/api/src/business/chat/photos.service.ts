import { Injectable } from "@nestjs/common";
import type { conversations } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { appUrl } from "../../mail/mail.service";
import { ActionRegistry } from "../actions/registry";
import { profileOf } from "../catalog/profile";
import { type Outcome, said, Unavailable } from "./outcome";
import { type Line, Shelf } from "./shelf";
import { isArabic, OrderWords } from "./words";

/** An address the network can fetch by itself, or nothing. */
export function reachable(raw: string | null | undefined): string | null {
  const url = raw?.trim() ?? "";
  const whole = url.startsWith("/") && !url.startsWith("//") ? appUrl(url) : url;
  return /^https?:\/\//i.test(whole) ? whole : null;
}

/** "Send me a picture of it": the AI names the product, the picture comes from the catalog. */
@Injectable()
export class ChatPhotos {
  constructor(private readonly db: Db, private readonly registry: ActionRegistry) {}

  /** The pictures are as public as the prices, so this does not wait for orders in the chat. */
  async enabled(org: string): Promise<boolean> {
    return (await this.registry.enabled(org, "products")) && (await profileOf(this.db, org)).sellsProducts;
  }

  async find(conversation: conversations | null, org: string, params: Record<string, unknown>): Promise<Outcome> {
    if (!(await this.enabled(org))) throw new Unavailable("product photos are not available for this workspace");
    if (!conversation) return { detail: "no conversation — nowhere to send a photo" };
    const name = said(params.name) || said(params.sku);
    if (!name) return { detail: "no item named — the reply stands" };
    const shelf = await Shelf.open(this.db, org);
    const line = await shelf.find(name, params);
    // The AI reads the same catalog, so its own words already explain or ask.
    if (!line) return { detail: "item not in catalog — the reply stands" };
    if (line.status === "ambiguous") return { detail: `item ambiguous (${line.candidates?.length ?? 0} candidates) — the reply asks` };

    const last = await this.db.messages.findFirst({ where: { conversation_id: conversation.id, direction: "in", body: { not: null } }, orderBy: [{ created_at: "desc" }, { id: "desc" }], select: { body: true } });
    const arabic = isArabic(last?.body);
    const shown = shelf.nameOf(line, arabic);
    const url = line.kind === "service" ? null : reachable(await this.imageOf(line));
    // The AI cannot know that there is none, and its words would stand under a picture that never comes.
    if (!url) return { detail: `${line.kind === "service" ? "services carry no photos" : "no photo available"} — ${shown}`, message: new OrderWords(arabic).noPhoto(shown) };
    return { detail: `photo sent — ${shown}`, photo: { url, name: cut(line.name, 120) } };
  }

  /** A colour without a picture of its own is shown by the product. */
  private async imageOf(line: Line): Promise<string | null> {
    const own = line.refType === "variant" ? (await this.db.product_variants.findFirst({ where: { id: line.refId }, select: { image_url: true } }))?.image_url : null;
    return own || ((await this.db.products.findFirst({ where: { id: line.productId }, select: { image_url: true } }))?.image_url ?? null);
  }
}
