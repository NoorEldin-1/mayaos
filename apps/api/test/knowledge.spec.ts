import { existsSync, mkdtempSync, readdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import sharp from "sharp";
import * as XLSX from "xlsx";
import { crc32 } from "zlib";
import { AiSpine } from "../src/ai/spine.service";
import { chunk, MAX_CHARS, OVERLAP } from "../src/business/knowledge/chunker";
import { AgentGrounding } from "../src/business/knowledge/grounding";
import { KnowledgeService } from "../src/business/knowledge/knowledge.service";
import { decode, fromRtf, looksLike } from "../src/business/knowledge/reader";
import { fake, Harness, startApp } from "./harness";

const env = { ...process.env };
const letters = (text: string) => [...text].length;

/** A zip without compression, which is all these formats need. `claims` is the unpacked size it says it has. */
function zip(files: Record<string, string>, claims?: number): Buffer {
  const [body, index]: Buffer[][] = [[], []];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const [n, data] = [Buffer.from(name), Buffer.from(text)];
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt32LE(crc32(data), 10);
    head.writeUInt32LE(data.length, 14);
    head.writeUInt32LE(claims ?? data.length, 18);
    head.writeUInt16LE(n.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), head, n, data]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    index.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00", "latin1"), head, tail, n]));
    body.push(local);
    at += local.length;
  }
  const central = Buffer.concat(index);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(index.length, 4);
  end.writeUInt16LE(index.length, 6);
  end.writeUInt32LE(central.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...body, central, Buffer.from("PK\x05\x06", "latin1"), end]);
}
const docx = (text: string, claims?: number) =>
  zip({
    "[Content_Types].xml": '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
  }, claims);
const odt = (text: string) => zip({ mimetype: "application/vnd.oasis.opendocument.text", "content.xml": `<?xml version="1.0"?><office:document-content><office:body><text:p>${text}</text:p><text:p>Tea &amp; milk</text:p></office:body></office:document-content>` });
function pdf(text: string): Buffer {
  const stream = `BT /F1 18 Tf 72 700 Td (${text}) Tj ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
function sheet(type: XLSX.BookType): Buffer {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Coffee", "Price"], ["Espresso", 90], [], ["قهوة تركي", 60]]), "Menu");
  return XLSX.write(book, { type: "buffer", bookType: type });
}

describe("cutting a text into pieces", () => {
  it("keeps a short text whole and tidies its spaces", () => {
    expect(chunk("  One \t two\r\n\r\n\r\n\r\nthree  ")).toEqual(["One two\n\nthree"]);
    expect(chunk(" \n ")).toEqual([]);
    expect(chunk("ا".repeat(MAX_CHARS))).toHaveLength(1);
  });

  it("packs paragraphs together and repeats the end of the piece before", () => {
    const parts = chunk(["أ", "ب", "ج", "د"].map((l) => l.repeat(700)).join("\n\n"));
    expect(parts).toEqual([`${"أ".repeat(700)}\n\n${"ب".repeat(700)}`, `${"ب".repeat(OVERLAP)}\n\n${"ج".repeat(700)}`, `${"ج".repeat(OVERLAP)}\n\n${"د".repeat(700)}`]);
  });

  it("cuts one endless Arabic paragraph by letters, not by bytes", () => {
    const parts = chunk("م".repeat(5000));
    expect(parts.map(letters)).toEqual([1500, 1702, 1702, 702]);
    // A smile takes two units in memory and must not be cut in half.
    expect(chunk("😀".repeat(1600)).join("")).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });
});

describe("the knowledge base", () => {
  let h: Harness;
  let kb: KnowledgeService;
  let grounding: AgentGrounding;
  let folder: string;
  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "knowledge-"));
    h = await startApp();
    kb = h.app.get(KnowledgeService);
    grounding = h.app.get(AgentGrounding);
  });
  beforeEach(() => {
    process.env = { ...env, OPENAI_API_KEY: "sk-test", AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "", UPLOADS_DIR: folder };
    return h.reset();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...env };
  });
  afterAll(async () => {
    rmSync(folder, { recursive: true, force: true });
    await h.app.close();
  });

  /** Refunds point one way, opening hours another, everything else a third. */
  const vector = (text: string) => (/refund|money back/i.test(text) ? [1, 0.1, 0] : /open|hours/i.test(text) ? [0.1, 1, 0] : [0, 0, 1]);
  const ai = (more: (path: string) => object | undefined = () => undefined) =>
    fake(({ path, body }) => more(path) ?? (path.endsWith("/embeddings") ? { data: [body.input].flat().map((t: string, index: number) => ({ index, embedding: vector(t) })), usage: { prompt_tokens: 5 } } : undefined));
  const upload = (b: Awaited<ReturnType<Harness["signedIn"]>>["b"], name: string, bytes: Buffer) => b.agent.post("/api/knowledge/files").set("X-XSRF-TOKEN", b.token).attach("file", bytes, name);
  async function read(name: string, bytes: Buffer, more?: (path: string) => object | undefined) {
    const { b, org } = await h.signedIn();
    const calls = ai(more);
    const { body } = await upload(b, name, bytes).expect(201);
    await kb.index("file", body.id);
    const file = await h.db.knowledge_files.findUniqueOrThrow({ where: { id: body.id } });
    const chunks = await h.db.knowledge_chunks.findMany({ where: { source_id: body.id }, orderBy: { chunk_index: "asc" } });
    return { b, org, file, chunks, calls, text: chunks.map((c) => c.content).join("\n") };
  }
  const note = async (organization_id: string, title: string, body: string) => {
    const row = await h.db.knowledge_documents.create({ data: { organization_id, title, body } });
    await kb.index("document", row.id);
    return row;
  };

  describe("notes", () => {
    it("are written, indexed, changed and deleted with their pieces", async () => {
      const { b, org } = await h.signedIn("staff@example.com", "USER");
      const calls = ai();
      const { body: made } = await b.post("/api/knowledge/documents", { title: "Refunds", category: "Policy", type: "policy", body: "Refund within 30 days." }).expect(201);
      expect(made).toMatchObject({ title: "Refunds", category: "Policy", type: "policy", status: "pending", views: 0 });
      await kb.index("document", made.id);
      expect(await h.db.knowledge_chunks.findMany()).toMatchObject([{ organization_id: org.id, source_type: "document", source_id: made.id, content: "Refunds\n\nRefund within 30 days.", embedding: [1, 0.1, 0], model: "text-embedding-3-small" }]);
      expect(await h.db.ai_usage.findFirst()).toMatchObject({ organization_id: org.id, function_name: "ai-knowledge-base", skill: "knowledge_base" });
      expect((await b.get("/api/knowledge").expect(200)).body).toMatchObject({ ai_ready: true, files: [], documents: [{ id: made.id, status: "indexed" }] });

      // What is not sent stays as it was.
      await b.patch(`/api/knowledge/documents/${made.id}`, { title: "Money back" }).expect(200);
      expect((await b.get(`/api/knowledge/documents/${made.id}`)).body).toMatchObject({ title: "Money back", category: "Policy", type: "policy", body: "Refund within 30 days.", status: "pending" });
      await kb.index("document", made.id);
      expect((await h.db.knowledge_chunks.findMany()).map((c) => c.content)).toEqual(["Money back\n\nRefund within 30 days."]);

      // Without a text there is nothing to know, and nothing to pay.
      const paid = calls.length;
      await b.patch(`/api/knowledge/documents/${made.id}`, { title: "Money back", body: "" }).expect(200);
      await kb.index("document", made.id);
      expect(await h.db.knowledge_chunks.count()).toBe(0);
      expect(calls).toHaveLength(paid);

      await note(org.id, "Hours", "We open at nine");
      await b.del(`/api/knowledge/documents/${made.id}`).expect(200);
      expect(await h.db.knowledge_documents.findMany()).toMatchObject([{ title: "Hours" }]);
      expect(await h.db.knowledge_chunks.count()).toBe(1);
      await kb.index("document", made.id);
    });

    it("refuses wrong values and people without a role", async () => {
      const { b, org } = await h.signedIn();
      for (const body of [{ title: "" }, { title: "x".repeat(201) }, { title: "x", type: "poem" }, { title: "x", category: "c".repeat(121) }, { title: "x", body: "b".repeat(200_001) }]) await b.post("/api/knowledge/documents", body).expect(422);
      const visitor = await h.browser();
      await visitor.post("/api/knowledge/documents", { title: "Nope" }).expect(401);
      const stranger = await h.signedIn("odd@example.com", "CUSTOMER", org.id);
      await stranger.b.post("/api/knowledge/documents", { title: "Nope" }).expect(403);
      // Looking is open to everybody in the workspace; only writing needs a role.
      await stranger.b.get("/api/knowledge").expect(200);
      expect(await h.db.knowledge_documents.count()).toBe(0);
    });

    it("leaves a newer version alone when an older job ends late", async () => {
      const { org } = await h.account();
      const row = await h.db.knowledge_documents.create({ data: { organization_id: org.id, title: "Hours", body: "We open at nine" } });
      ai();
      const spine = h.app.get(AiSpine);
      jest.spyOn(spine, "embed").mockImplementationOnce(async () => {
        await h.db.knowledge_documents.update({ where: { id: row.id }, data: { body: "We open at ten" } });
        return [[0.1, 1, 0]];
      });
      await kb.index("document", row.id);
      expect(await h.db.knowledge_chunks.count()).toBe(0);
      expect(await h.db.knowledge_documents.findFirst()).toMatchObject({ status: "pending" });
      await kb.index("document", row.id);
      expect((await h.db.knowledge_chunks.findMany()).map((c) => c.content)).toEqual(["Hours\n\nWe open at ten"]);
    });
  });

  describe("files", () => {
    it.each([
      ["prices.pdf", "pdf", () => pdf("Espresso costs 90 pounds"), "Espresso costs 90 pounds"],
      ["menu.xlsx", "excel", () => sheet("xlsx"), "# Menu\nCoffee | Price\nEspresso | 90\nقهوة تركي | 60"],
      ["menu.xls", "excel", () => sheet("biff8"), "# Menu\nCoffee | Price\nEspresso | 90\nقهوة تركي | 60"],
      ["menu.ods", "excel", () => sheet("ods"), "# Menu\nCoffee | Price\nEspresso | 90\nقهوة تركي | 60"],
      ["policy.docx", "word", () => docx("الاسترجاع خلال 30 يوم"), "الاسترجاع خلال 30 يوم"],
      ["policy.odt", "word", () => odt("الاسترجاع خلال 30 يوم"), "الاسترجاع خلال 30 يوم\nTea & milk"],
      ["list.csv", "text", () => Buffer.from("name,price\nقهوة,60"), "name,price\nقهوة,60"],
      ["note.rtf", "text", () => Buffer.from("{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}Open \\b daily\\b0\\par \\u1602?\\u1607?\\u1608?\\u1577?}"), "Open daily\nقهوة"],
    ])("reads %s", async (name, kind, bytes, expected) => {
      const { file, text, calls } = await read(name, bytes());
      expect(file).toMatchObject({ status: "indexed", kind, error: null, title: name, chunks_count: 1 });
      expect(file.indexed_at).not.toBeNull();
      expect(file.char_count).toBeGreaterThan(0);
      expect(text).toBe(expected);
      // Reading these costs nothing; only the search does.
      expect(calls.every((c) => c.path.endsWith("/embeddings"))).toBe(true);
    });

    it("reads a picture with the AI and writes down who paid", async () => {
      const picture = await sharp({ create: { width: 3000, height: 100, channels: 3, background: "#fff" } }).png().toBuffer();
      const { file, text, org } = await read("scan.png", picture, (path) => (path.endsWith("/chat/completions") ? { model: "gpt-4o-mini", choices: [{ message: { content: "Refund within 14 days" } }], usage: { prompt_tokens: 100, completion_tokens: 10 } } : undefined));
      expect(file).toMatchObject({ status: "indexed", kind: "image" });
      expect(text).toBe("Refund within 14 days");
      expect(await h.db.ai_usage.count({ where: { organization_id: org.id, function_name: "ai-knowledge-base", skill: "index_file" } })).toBe(1);
    });

    it("writes down what is said in a recording and in a video", async () => {
      for (const [name, bytes, kind] of [["call.mp3", Buffer.from("ID3 sound"), "audio"], ["tour.mov", Buffer.from("\0\0\0\x14ftypqt  film", "latin1"), "video"]] as const) {
        const { file, text } = await read(name, bytes, (path) => (path.endsWith("/audio/transcriptions") ? { text: "We open on Friday" } : undefined));
        expect(file).toMatchObject({ status: "indexed", kind });
        expect(text).toBe("We open on Friday");
        jest.restoreAllMocks();
        await h.reset();
      }
    });

    it("says so when there is no text in a file, or when the AI could not read it", async () => {
      const blank = await read("blank.txt", Buffer.from("  \n "));
      expect(blank.file).toMatchObject({ status: "failed", error: "No text was found in this file.", chunks_count: 0 });
      jest.restoreAllMocks();
      await h.reset();
      const empty = await read("empty.xlsx", (() => { const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([]), "Sheet1"); return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer; })());
      expect(empty.file).toMatchObject({ status: "failed", error: "No text was found in this file." });
      jest.restoreAllMocks();
      await h.reset();
      const down = await read("call.mp3", Buffer.from("ID3 sound"), (path) => (path.includes("/audio/") ? { status: 500, error: { message: "down" } } : undefined));
      expect(down.file.status).toBe("failed");
      expect(down.file.error).toMatch(/^This file could not be read: .+\.$/);
      expect(await h.db.knowledge_chunks.count()).toBe(0);
    });

    it("stops at a broken file and at one that unpacks to more than the server has", async () => {
      const broken = await read("broken.docx", Buffer.from("PK\x03\x04 nothing here", "latin1"));
      expect(broken.file).toMatchObject({ status: "failed", error: "This file is damaged or is not what its name says." });
      jest.restoreAllMocks();
      await h.reset();
      const bomb = await read("bomb.docx", docx("hello", 3_000_000_000));
      expect(bomb.file).toMatchObject({ status: "failed", error: "This file is too large once it is unpacked." });
    });

    it("keeps what was read when the search part fails, and finishes it on a second try", async () => {
      const { b, file, chunks } = await read("hours.txt", Buffer.from("We open at nine"), (path) => (path.endsWith("/embeddings") ? { status: 500, error: { message: "down" } } : undefined));
      expect(file.status).toBe("failed");
      expect(file.error).toMatch(/^The text was read, but it cannot be searched yet: /);
      expect(chunks).toMatchObject([{ content: "We open at nine", embedding: [], model: null }]);
      jest.restoreAllMocks();
      ai();
      expect((await b.post(`/api/knowledge/files/${file.id}/retry`).expect(200)).body).toEqual({ status: "pending" });
      await kb.index("file", file.id);
      expect(await h.db.knowledge_files.findFirst()).toMatchObject({ status: "indexed", error: null });
      expect(await h.db.knowledge_chunks.findMany()).toMatchObject([{ embedding: [0.1, 1, 0] }]);
      await b.post(`/api/knowledge/pictures/${file.id}/retry`).expect(404);
    });

    it("says that the budget is used up", async () => {
      const { b, org } = await h.signedIn();
      const calls = ai();
      await h.db.organizations.update({ where: { id: org.id }, data: { ai_enabled: false } });
      const { body } = await upload(b, "hours.txt", Buffer.from("We open at nine")).expect(201);
      await kb.index("file", body.id);
      expect(await h.db.knowledge_files.findFirst()).toMatchObject({ status: "failed", error: "The AI is switched off for this workspace." });
      expect(calls).toHaveLength(0);
      expect(await kb.search(org.id, "hours")).toEqual([]);
    });

    it("refuses other kinds, disguised files, empty and huge ones", async () => {
      const { b } = await h.signedIn();
      for (const [name, bytes] of [["run.exe", Buffer.from("MZ")], ["page.html", Buffer.from("<b>")], ["noname", Buffer.from("x")], ["fake.pdf", Buffer.from("<script>")], ["fake.png", Buffer.from("text")], ["fake.txt", Buffer.from([77, 90, 0, 0, 1])], ["empty.txt", Buffer.alloc(0)]] as const) {
        const res = await upload(b, name, bytes).expect(422);
        expect(res.body.errors.file).toHaveLength(1);
      }
      await b.post("/api/knowledge/files").expect(422);
      await upload(b, "huge.txt", Buffer.alloc(25 * 1024 * 1024 + 1, 97)).expect(413);
      expect(await h.db.knowledge_files.count()).toBe(0);
    });

    it("keeps an Arabic name, stores the file where nobody can open it, and removes all of it", async () => {
      const { b, file } = await read("سياسة الاسترجاع.txt", Buffer.from("Refund within 30 days"));
      expect(file.title).toBe("سياسة الاسترجاع.txt");
      const path = join(folder, "knowledge", file.path);
      expect(existsSync(path)).toBe(true);
      for (const url of [`/storage/knowledge/${file.path}`, `/uploads/knowledge/${file.path}`, `/storage/media/../knowledge/${file.path}`]) expect((await b.get(url)).status).not.toBe(200);
      expect(JSON.stringify((await b.get("/api/knowledge")).body)).not.toContain(file.path);
      await b.del(`/api/knowledge/files/${file.id}`).expect(200);
      expect(existsSync(path)).toBe(false);
      expect(await h.db.knowledge_files.count()).toBe(0);
      expect(await h.db.knowledge_chunks.count()).toBe(0);
      // The job of a deleted file finds nothing to do.
      await kb.index("file", file.id);
      expect(await h.db.knowledge_chunks.count()).toBe(0);
    });
  });

  it("does not show or change what belongs to another workspace", async () => {
    const mine = await read("refund.txt", Buffer.from("Refund within 30 days"));
    const doc = await note(mine.org.id, "Ours", "Refund rules");
    const other = await h.signedIn("other@example.com");
    expect((await other.b.get("/api/knowledge")).body).toMatchObject({ files: [], documents: [] });
    await other.b.get(`/api/knowledge/documents/${doc.id}`).expect(404);
    await other.b.patch(`/api/knowledge/documents/${doc.id}`, { title: "Theirs" }).expect(404);
    await other.b.del(`/api/knowledge/documents/${doc.id}`).expect(404);
    await other.b.del(`/api/knowledge/files/${mine.file.id}`).expect(404);
    await other.b.post(`/api/knowledge/files/${mine.file.id}/retry`).expect(404);
    const before = mine.calls.length;
    expect(await kb.search(other.org.id, "refund")).toEqual([]);
    // Nothing of their own: the question is not even paid for.
    expect(mine.calls).toHaveLength(before);
    expect((await kb.search(mine.org.id, "refund")).length).toBe(2);
    expect(await h.db.knowledge_documents.findFirst()).toMatchObject({ title: "Ours" });
    expect(readdirSync(join(folder, "knowledge"))).toContain(mine.file.path);
  });

  it("finds the closest first, leaves out what does not fit, and gives no more than asked", async () => {
    const { org } = await h.account();
    const add = (content: string, embedding: number[], model: string | null = "text-embedding-3-small") => h.db.knowledge_chunks.create({ data: { organization_id: org.id, source_type: "file", source_id: "f", content, embedding, model } });
    await add("far", [0, 0, 1]);
    await add("second", [0.8, 0.6, 0]);
    await add("best", [1, 0.1, 0]);
    await add("third", [0.5, 0.5, 0.7]);
    await add("not embedded", [], null);
    await add("of another model", [1, 0.1, 0], "bge-m3");
    const calls = ai();
    const hits = await kb.search(org.id, " refund ");
    expect(hits.map((x) => x.content)).toEqual(["best", "second", "third"]);
    expect(hits[0].score).toBeCloseTo(1, 5);
    expect((await kb.search(org.id, "refund", 2)).map((x) => x.content)).toEqual(["best", "second"]);
    expect(await kb.contextFor(org.id, "refund", 2)).toBe("[1] best\n\n[2] second");
    const paid = calls.length;
    expect(await kb.search(org.id, "  ")).toEqual([]);
    expect(calls).toHaveLength(paid);
  });

  it("tells a file from its first bytes and reads old Arabic encodings", () => {
    expect(looksLike("jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(looksLike("jpg", Buffer.from("%PDF-1.4"))).toBe(false);
    expect(looksLike("wav", Buffer.from("RIFF0000WAVE"))).toBe(true);
    expect(looksLike("webp", Buffer.from("RIFF0000WAVE"))).toBe(false);
    expect(decode(Buffer.from([0xde, 0xe5, 0xe6, 0xc9]))).toBe("قهوة");
    expect(decode(Buffer.from("\ufeffقهوة", "utf16le"))).toBe("قهوة");
    expect(fromRtf("{\\rtf1\\ansicpg1256 \\'de\\'e5\\'e6\\'c9\\{x\\}{\\*\\generator Word;}}")).toBe("قهوة{x}");
  });

  describe("facts for an agent", () => {
    it("puts the passages that fit into its instructions, or nothing", async () => {
      const { org } = await h.account();
      ai();
      expect(await grounding.knowledge(org.id, "anything at all")).toBe("");
      expect(await grounding.brandKnowledge(org.id, "anything at all")).toBe("");
      await note(org.id, "Policy", "Refunds are accepted within 30 days.");
      const block = await grounding.knowledge(org.id, "Can I get my money back?");
      expect(block).toContain("KNOWLEDGE BASE");
      expect(block).toContain("say you'll check");
      expect(block).toContain("[1] Policy\n\nRefunds are accepted within 30 days.");
      const brand = await grounding.brandKnowledge(org.id, "our refund promise");
      expect(brand).toContain("BRAND KNOWLEDGE");
      expect(brand).not.toContain("say you'll check");
      expect(await grounding.knowledge(org.id, "weather")).toBe("");
    });

    it("knows a customer by phone or email, in this workspace only, and never tells their worth", async () => {
      const { org } = await h.account();
      const other = await h.account("other@example.com");
      const sara = await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Sara Ali", phone: "+20 100-000 0000", email: "Sara_A@example.com", notes: "gold, spent 1500" } });
      await h.db.crm_activities.create({ data: { organization_id: org.id, contact_id: sara.id, content: "Called" } });
      for (const id of ["201000000000", "01000000000", "sara_a@example.com"]) {
        const block = await grounding.customer(org.id, id);
        expect(block).toContain("CUSTOMER");
        expect(block).toContain("name: Sara Ali · past interactions: 1 · last seen: ");
        expect(block).not.toMatch(/gold|tier|1,?500|lifetime|spen[dt]/i);
      }
      // "_" is a letter of the address, not "any letter".
      for (const id of ["999888777", "", null, undefined, "12", "saraxa@example.com"]) expect(await grounding.customer(org.id, id)).toBe("");
      expect(await grounding.customer(other.org.id, "201000000000")).toBe("");
    });
  });

  it("gives the passages to the AI that answers in a ticket", async () => {
    const { b, org } = await h.signedIn();
    const calls = ai((path) => (path.endsWith("/chat/completions") ? { model: "gpt-4o-mini", choices: [{ message: { content: "Within 30 days." } }], usage: { prompt_tokens: 10, completion_tokens: 5 } } : undefined));
    await note(org.id, "Policy", "Refunds are accepted within 30 days.");
    const { body: ticket } = await b.post("/api/support/tickets", { subject: "Money back", body: "Can I return it?" }).expect(201);
    expect((await b.post(`/api/support/tickets/${ticket.id}/suggest`).expect(200)).body.reply).toBe("Within 30 days.");
    expect(JSON.stringify(calls.at(-1)!.body)).toContain("Refunds are accepted within 30 days.");
  });
});
