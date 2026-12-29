import { Injectable } from "@nestjs/common";
import type { legal_documents } from "@prisma/client";
import { sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, found } from "../common/http";
import { Events } from "./events";

/** The mark of a text: one changed letter gives another. */
export const markOf = (d: Pick<legal_documents, "title" | "content">): string => sha256(`${d.title}\n${d.content}`);

@Injectable()
export class ContractsService {
  constructor(private readonly db: Db, private readonly events: Events) {}

  async open(slug: string): Promise<legal_documents> {
    return found(await this.db.legal_documents.findFirst({ where: { slug } }));
  }

  /** Signs the text the person really saw: its mark comes back with the name. */
  async sign(slug: string, name: string, mark: string): Promise<void> {
    const document = await this.open(slug);
    if (document.signed_at) throw new ApiError(422, "This document is already signed.");
    if (markOf(document) !== mark) throw new ApiError(409, "The text has changed. Refresh the page and read it again.");
    const { count } = await this.db.legal_documents.updateMany({ where: { id: document.id, slug, signed_at: null }, data: { signed_at: new Date(), signed_by: name, signed_hash: mark, status: "active" } });
    if (!count) throw new ApiError(422, "This document is already signed.");
    await this.events.record(document.organization_id, null, "document_signed", "documents", document.id, document.title);
    await this.events.tellAdmins(document.organization_id, "document_signed", `${name} signed "${document.title}"`, "/legal-advisor");
  }
}
