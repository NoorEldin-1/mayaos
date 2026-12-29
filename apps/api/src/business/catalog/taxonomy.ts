import { type catalog_categories, Prisma } from "@prisma/client";
import { refuse } from "../actions/registry";
import { round2 } from "../support";
import { LIMITS, missing, type Tx } from "./core";

export interface Name { en: string; ar: string }
export const nameOf = (value: unknown): Name => ({ en: String((value as Name | null)?.en ?? ""), ar: String((value as Name | null)?.ar ?? "") });
const fold = (text: string): string => text.trim().toLowerCase();
/** Also across the languages: an English name equal to the Arabic one of its neighbour is still the same name. */
const collide = (a: Name, b: Name): boolean => [a.en, a.ar].filter(Boolean).some((x) => [b.en, b.ar].filter(Boolean).some((y) => fold(x) === fold(y)));

/** The whole tree of a workspace in memory: it is tens of rows, and everything asks about its shape. */
export class Tree {
  readonly nodes: Map<string, catalog_categories>;
  private readonly below = new Map<string, string[]>();

  constructor(rows: catalog_categories[]) {
    this.nodes = new Map(rows.map((r) => [r.id, r]));
    // A node under a deleted one would be lost, so it hangs from the top.
    for (const r of rows) {
      const parent = r.parent_id && this.nodes.has(r.parent_id) ? r.parent_id : "";
      this.below.set(parent, [...(this.below.get(parent) ?? []), r.id]);
    }
  }

  static async load(tx: Tx, org: string): Promise<Tree> {
    return new Tree(await tx.catalog_categories.findMany({ where: { organization_id: org, deleted_at: null }, orderBy: [{ sort_order: "asc" }, { created_at: "asc" }, { id: "asc" }] }));
  }

  children = (id: string | null): string[] => this.below.get(id ?? "") ?? [];
  subtree = (id: string): string[] => [id, ...this.children(id).flatMap(this.subtree)];
  height = (id: string): number => 1 + Math.max(0, ...this.children(id).map(this.height));
  ordered = (parent: string | null = null): catalog_categories[] => this.children(parent).flatMap((id) => [this.nodes.get(id)!, ...this.ordered(id)]);
  nameTaken = (parent: string | null, name: Name, except?: string): boolean => this.children(parent).some((id) => id !== except && collide(nameOf(this.nodes.get(id)!.name), name));

  /** As far as the tree goes, and what is missing below that. */
  walk(path: string, separator?: string | null): { id: string | null; missing: string[] } {
    let at: string | null = null;
    const parts = segments(path, separator);
    for (const [i, part] of parts.entries()) {
      const next: string | undefined = this.children(at).find((id) => {
        const name = nameOf(this.nodes.get(id)!.name);
        return fold(name.en) === fold(part) || (name.ar !== "" && name.ar.trim() === part);
      });
      if (!next) return { id: at, missing: parts.slice(i) };
      at = next;
    }
    return { id: at, missing: [] };
  }

  path(id: string): string[] {
    const out: string[] = [];
    for (let at = this.nodes.get(id); at && out.length <= LIMITS.depth; at = at.parent_id ? this.nodes.get(at.parent_id) : undefined) out.unshift(nameOf(at.name).en);
    return out;
  }
}

/** "" keeps the whole cell as one name. A hyphen is never a separator by itself: T-Shirts is one word. */
export const segments = (path: string, separator?: string | null): string[] =>
  (separator === "" ? [path] : separator ? path.split(separator) : path.split(/[›/>]/u)).map((s) => s.trim()).filter(Boolean);

export interface Filing { category?: string | null; tags?: string[] }

/** Checked before anything is written. A tag is never made here, or a slip of the finger would stay in the list for ever. */
export async function filing(tx: Tx, org: string, data: { categoryId?: string | null; tags?: string[] | null }): Promise<Filing> {
  const out: Filing = {};
  if (data.categoryId !== undefined) {
    if (data.categoryId && !(await tx.catalog_categories.count({ where: { id: data.categoryId, organization_id: org, deleted_at: null } }))) throw missing("That category no longer exists.");
    out.category = data.categoryId || null;
  }
  if (data.tags !== undefined) {
    out.tags = [...new Set(data.tags ?? [])];
    if ((await tx.catalog_tags.count({ where: { id: { in: out.tags }, organization_id: org, deleted_at: null } })) !== out.tags.length) throw missing("That tag no longer exists.");
    if (out.tags.length > LIMITS.recordTags) throw refuse("tag_limit_reached", `Up to ${LIMITS.recordTags} tags for one record.`, { max: LIMITS.recordTags });
  }
  return out;
}

export async function setTags(tx: Tx, org: string, product: string, tags: string[] | undefined): Promise<void> {
  if (!tags) return;
  await tx.catalog_taggables.deleteMany({ where: { product_id: product, tag_id: { notIn: tags } } });
  await tx.catalog_taggables.createMany({ data: tags.map((tag_id) => ({ organization_id: org, tag_id, product_id: product })), skipDuplicates: true });
}

export async function tagsOf(tx: Tx, ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  const rows = await tx.$queryRaw<{ product_id: string; id: string }[]>`SELECT x.product_id, t.id FROM catalog_taggables x JOIN catalog_tags t ON t.id = x.tag_id AND t.deleted_at IS NULL WHERE x.product_id = ANY(${ids}) ORDER BY t.name_key`;
  for (const r of rows) out.set(r.product_id, [...(out.get(r.product_id) ?? []), r.id]);
  return out;
}

/** A parent shows what is under it too: records are filed at the ends of the tree. Tags narrow, so all of them must fit. */
export async function taxonomyWhere(tx: Tx, org: string, input: { categoryId?: string | null; includeDescendants?: boolean | null; tags?: string[] | null }): Promise<Prisma.Sql[]> {
  const out: Prisma.Sql[] = [];
  if (input.categoryId) {
    const tree = await Tree.load(tx, org);
    const ids = !tree.nodes.has(input.categoryId) ? [""] : input.includeDescendants === false ? [input.categoryId] : tree.subtree(input.categoryId);
    out.push(Prisma.sql`p.category_id IN (${Prisma.join(ids)})`);
  }
  for (const tag of new Set((input.tags ?? []).filter(Boolean))) out.push(Prisma.sql`EXISTS (SELECT 1 FROM catalog_taggables x JOIN catalog_tags t ON t.id = x.tag_id AND t.deleted_at IS NULL WHERE x.product_id = p.id AND x.tag_id = ${tag})`);
  return out;
}

/** Records filed directly at each category, never what lies under it. */
export async function categoryCounts(tx: Tx, org: string): Promise<Map<string, number>> {
  const rows = await tx.products.groupBy({ by: ["category_id"], where: { organization_id: org, deleted_at: null, category_id: { not: null } }, _count: true });
  return new Map(rows.map((r) => [r.category_id!, r._count]));
}

export async function tagCounts(tx: Tx, org: string): Promise<Map<string, number>> {
  const rows = await tx.$queryRaw<{ tag_id: string; n: number }[]>`SELECT x.tag_id, COUNT(*)::int AS n FROM catalog_taggables x JOIN products p ON p.id = x.product_id AND p.deleted_at IS NULL WHERE x.organization_id = ${org} GROUP BY 1`;
  return new Map(rows.map((r) => [r.tag_id, r.n]));
}

/** How each main category is doing, with everything under it, and what is filed nowhere. */
export async function breakdown(tx: Tx, org: string, service: boolean): Promise<{ categoryId: string | null; count: number; value: number | null }[]> {
  const kinds = service ? Prisma.sql`p.kind = 'service'` : Prisma.sql`p.kind <> 'service'`;
  const [tree, counts, worth] = await Promise.all([
    Tree.load(tx, org),
    tx.$queryRaw<{ id: string | null; n: number }[]>`SELECT p.category_id AS id, COUNT(*)::int AS n FROM products p WHERE p.organization_id = ${org} AND p.deleted_at IS NULL AND ${kinds} GROUP BY 1`,
    service ? [] : tx.$queryRaw<{ id: string | null; v: number }[]>`SELECT p.category_id AS id, SUM(CASE WHEN p.cost IS NULL THEN 0 ELSE i.quantity * COALESCE(v.cost, p.cost) END)::float8 AS v FROM inventory i JOIN products p ON p.id = i.product_id AND p.deleted_at IS NULL LEFT JOIN product_variants v ON v.id = i.variant_id WHERE i.organization_id = ${org} GROUP BY 1`,
  ]);
  const slice = (categoryId: string | null, has: (id: string | null) => boolean) => {
    const value = worth.filter((r) => has(r.id)).reduce((s, r) => s + r.v, 0);
    return { categoryId, count: counts.filter((r) => has(r.id)).reduce((s, r) => s + r.n, 0), value: value > 0 ? round2(value) : null };
  };
  return [...tree.children(null).map((top) => {
    const all = new Set<string | null>(tree.subtree(top));
    return slice(top, (id) => all.has(id));
  }), slice(null, (id) => id === null || !tree.nodes.has(id))];
}
