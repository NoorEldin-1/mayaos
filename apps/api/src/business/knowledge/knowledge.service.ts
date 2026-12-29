import { Injectable, Logger } from "@nestjs/common";
import type { knowledge_documents, knowledge_files, Prisma } from "@prisma/client";
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import { basename, dirname, join } from "path";
import { cosine } from "../../ai/embeddings";
import { AiQuotaError, humanReason } from "../../ai/failures";
import { type AiCallMeta, AiSpine } from "../../ai/spine.service";
import { cuid } from "../../common/crypto";
import { Db } from "../../common/db";
import { cut, invalid } from "../../common/http";
import { uploadsDir } from "../../media/media.service";
import { PublishQueue } from "../../posts/publish.queue";
import { chunk } from "./chunker";
import { extensionOf, extract, EXTENSIONS, type Kind, kindOf, looksLike, Unreadable } from "./reader";

export const MAX_FILE = 25 * 1024 * 1024;
/** About three million letters. Each piece costs a little, and a search reads them all. */
const MAX_CHUNKS = 2000;
const PAGE = 1000;
export type Source = "file" | "document";
interface Prepared {
  pieces: { content: string; embedding: number[]; model: string | null }[];
  error: string | null;
}
export interface Hit {
  content: string;
  score: number;
  source_type: Source;
  source_id: string;
}

/** The documents of a workspace, and finding in them what fits a question. */
@Injectable()
export class KnowledgeService {
  private readonly log = new Logger("knowledge");

  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly queue: PublishQueue) {}

  private meta(organizationId: string, skill: string, userId: string | null = null): AiCallMeta {
    return { organizationId, userId, fn: "ai-knowledge-base", module: "knowledge-base", skill };
  }

  /** Outside the public folder: these files are never served at an address. */
  private file(path: string): string {
    return join(uploadsDir(), "knowledge", basename(path));
  }

  async store(organizationId: string, name: string, bytes: Buffer, title?: string | null): Promise<knowledge_files> {
    const ext = extensionOf(name);
    const kind = kindOf(ext);
    if (!kind) throw invalid({ file: `The file field must be a file of type: ${EXTENSIONS.join(", ")}.` });
    if (bytes.length > MAX_FILE) throw invalid({ file: "The file must not be larger than 25 MB." });
    if (!bytes.length) throw invalid({ file: "This file is empty." });
    if (!looksLike(ext, bytes)) throw invalid({ file: "This file is damaged or is not what its name says." });
    const path = `${cuid()}.${ext}`;
    await mkdir(dirname(this.file(path)), { recursive: true });
    await writeFile(this.file(path), bytes);
    const row = await this.db.knowledge_files.create({ data: { organization_id: organizationId, title: cut(title || name, 200), original_name: cut(name, 255), kind, size: bytes.length, path } });
    await this.later("file", row.id);
    return row;
  }

  async later(type: Source, id: string): Promise<void> {
    await this.queue.queue.add("knowledge-index", { type, id });
  }

  async retry(type: Source, id: string): Promise<void> {
    const data = { status: "pending", error: null };
    await (type === "file" ? this.db.knowledge_files.update({ where: { id }, data }) : this.db.knowledge_documents.update({ where: { id }, data }));
    await this.later(type, id);
  }

  async remove(type: Source, row: knowledge_files | knowledge_documents): Promise<void> {
    await this.db.$transaction([
      this.db.knowledge_chunks.deleteMany({ where: { source_type: type, source_id: row.id } }),
      type === "file" ? this.db.knowledge_files.deleteMany({ where: { id: row.id } }) : this.db.knowledge_documents.deleteMany({ where: { id: row.id } }),
    ]);
    if ("path" in row) await unlink(this.file(row.path)).catch(() => undefined);
  }

  /** The background half of saving. Whatever goes wrong is written on the source, where people see it. */
  async index(type: Source, id: string): Promise<void> {
    if (type === "file") return this.indexFile(id);
    const row = await this.db.knowledge_documents.findUnique({ where: { id } });
    if (!row) return;
    const body = row.body?.trim();
    const result: Prepared = body ? await this.prepare(row.organization_id, `${row.title}\n\n${body}`) : { pieces: [], error: null };
    await this.db.$transaction(async (tx) => {
      const now = await tx.knowledge_documents.findUnique({ where: { id } });
      // Changed or deleted in the meantime: the newer job does it.
      if (!now || now.title !== row.title || now.body !== row.body) return;
      await this.replace(tx, row.organization_id, type, id, result.pieces);
      await tx.knowledge_documents.update({ where: { id }, data: { status: result.error ? "failed" : "indexed", error: result.error, chunks_count: result.pieces.length } });
    });
  }

  private async indexFile(id: string): Promise<void> {
    const row = await this.db.knowledge_files.findUnique({ where: { id } });
    if (!row) return;
    await this.db.knowledge_files.updateMany({ where: { id }, data: { status: "parsing", error: null } });
    let text = "";
    let result: Prepared = { pieces: [], error: null };
    try {
      const bytes = await readFile(this.file(row.path)).catch(() => {
        throw new Unreadable("The uploaded file could not be found. Upload it again.");
      });
      text = (await extract(row.kind as Kind, row.original_name, bytes, this.ai, this.meta(row.organization_id, "index_file"))).trim();
      result = text ? await this.prepare(row.organization_id, text) : { pieces: [], error: "No text was found in this file." };
    } catch (e) {
      result.error = this.reason(e);
    }
    await this.db.$transaction(async (tx) => {
      if (!(await tx.knowledge_files.count({ where: { id } }))) return;
      await this.replace(tx, row.organization_id, "file", id, result.pieces);
      await tx.knowledge_files.update({ where: { id }, data: { status: result.error ? "failed" : "indexed", error: result.error, char_count: [...text].length, chunks_count: result.pieces.length, indexed_at: result.error ? null : new Date() } });
    });
  }

  /** The job itself broke, again and again. */
  async failed(type: Source, id: string): Promise<void> {
    const change = { where: { id }, data: { status: "failed", error: "This file could not be read. Try again." } };
    await (type === "file" ? this.db.knowledge_files.updateMany(change) : this.db.knowledge_documents.updateMany(change));
  }

  private reason(e: unknown): string {
    if (e instanceof Unreadable || e instanceof AiQuotaError) return cut(e.message, 240);
    this.log.warn((e as Error).message);
    return "This file could not be read. Try again.";
  }

  /** Pieces without vectors are kept as well, so that trying again later is only a matter of the AI. */
  private async prepare(organizationId: string, text: string): Promise<Prepared> {
    const parts = chunk(text);
    if (parts.length > MAX_CHUNKS) return { pieces: [], error: "This text is too long. Split it into smaller files." };
    const meta = this.meta(organizationId, "knowledge_base");
    let vectors: number[][] | null = null;
    let model: string | null = null;
    let error: string | null = null;
    try {
      vectors = await this.ai.embed(meta, parts);
      if (vectors) ({ model } = await this.ai.embedder());
      else error = `The text was read, but it cannot be searched yet: ${humanReason(meta.failure?.code)}.`;
    } catch (e) {
      error = this.reason(e);
    }
    return { pieces: parts.map((content, i) => ({ content, embedding: vectors?.[i] ?? [], model })), error };
  }

  private async replace(tx: Prisma.TransactionClient, organization_id: string, source_type: Source, source_id: string, pieces: Prepared["pieces"]): Promise<void> {
    await tx.knowledge_chunks.deleteMany({ where: { source_type, source_id } });
    for (let i = 0; i < pieces.length; i += 200) await tx.knowledge_chunks.createMany({ data: pieces.slice(i, i + 200).map((p, n) => ({ ...p, content: cut(p.content, 10_000), organization_id, source_type, source_id, chunk_index: i + n })) });
  }

  /** The pieces closest to a question, best first. Nothing when the AI cannot help: whoever asks goes on without them. */
  async search(organizationId: string, question: string, top = 5, least = 0.2): Promise<Hit[]> {
    const query = question.trim();
    // Asked for every message of a customer: a workspace without documents must not pay for it.
    if (!query || !(await this.db.knowledge_chunks.findFirst({ where: { organization_id: organizationId, model: { not: null } }, select: { id: true } }))) return [];
    const vector = (await this.ai.embed(this.meta(organizationId, "knowledge_search"), [cut(query, 4000)]).catch((e: unknown) => {
      if (e instanceof AiQuotaError) return null;
      throw e;
    }))?.[0];
    if (!vector) return [];
    const { model } = await this.ai.embedder();
    let best: Hit[] = [];
    // A part at a time: the vectors of a large library do not fit in memory at once.
    for (let after = ""; ; ) {
      const rows = await this.db.knowledge_chunks.findMany({ where: { organization_id: organizationId, model, id: { gt: after } }, orderBy: { id: "asc" }, take: PAGE, select: { id: true, content: true, source_type: true, source_id: true, embedding: true } });
      const hits = rows.map((r) => ({ content: r.content, source_type: r.source_type as Source, source_id: r.source_id, score: cosine(vector, r.embedding) }));
      best = [...best, ...hits.filter((h) => h.score >= least)].sort((a, b) => b.score - a.score).slice(0, Math.max(1, top));
      if (rows.length < PAGE) return best;
      after = rows.at(-1)!.id;
    }
  }

  /** Numbered passages for a prompt, or an empty text. */
  async contextFor(organizationId: string, question: string, top = 5): Promise<string> {
    return (await this.search(organizationId, question, top)).map((h, i) => `[${i + 1}] ${h.content.trim()}`).join("\n\n");
  }
}
