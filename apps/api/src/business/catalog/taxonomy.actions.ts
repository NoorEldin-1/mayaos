import { z } from "zod";
import type { Db } from "../../common/db";
import { literal } from "../../common/http";
import { ActionRegistry, defineAction, refuse } from "../actions/registry";
import { id, LIMITS, localised, missing, type Tx, whole, words, wrong } from "./core";
import { presentCategory, presentTag } from "./present";
import { categoryCounts, type Name, nameOf, tagCounts, Tree } from "./taxonomy";

const label = (value: z.output<typeof localised>): Name => {
  // English first: the column of a file and the search of the picker both read it.
  if (!value?.en) throw wrong("A category needs a name.", { field: "name" });
  return { en: value.en, ar: value.ar ?? "" };
};
const tagKey = (name: string): string => name.trim().toLowerCase();
const taken = () => refuse("category_name_duplicate", "Another category beside it has this name.");
const deep = () => refuse("category_too_deep", `Categories go ${LIMITS.depth} levels deep.`, { max: LIMITS.depth });

export function registerTaxonomy(registry: ActionRegistry, db: Db): void {
  const base = { engine: "Catalog", module: "products" } as const;
  const read = { ...base, role: "USER", risk: "safe", via: ["http", "agent", "flow", "api", "job"], reads: true } as const;
  // Filing is everyday work; changing the tree changes what every filter and report says.
  const admin = { ...base, role: "ADMIN", risk: "risky", via: ["http"] } as const;

  /** One change of the tree at a time, so two people cannot make the same name or a ring together. */
  const changing = <T>(org: string, work: (tx: Tx, tree: Tree) => Promise<T>): Promise<T> =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`categories:${org}`}))`;
      return work(tx, await Tree.load(tx, org));
    });
  const everything = async (org: string) => {
    const [tree, counts] = [await Tree.load(db, org), await categoryCounts(db, org)];
    return { items: tree.ordered().map((c) => presentCategory(c, counts)) };
  };
  const one = async (org: string, category: string) => ({ category: presentCategory(await db.catalog_categories.findUniqueOrThrow({ where: { id: category } }), await categoryCounts(db, org)) });
  const node = (tree: Tree, category: string) => {
    const row = tree.nodes.get(category);
    if (!row) throw missing("That category no longer exists.");
    return row;
  };
  const tag = async (org: string, tagId: string) => {
    const row = await db.catalog_tags.findFirst({ where: { id: tagId, organization_id: org, deleted_at: null } });
    if (!row) throw missing("That tag no longer exists.");
    return row;
  };
  const named = async (tx: Tx, org: string, name: string | null | undefined, except?: string): Promise<{ name: string; name_key: string }> => {
    if (!name) throw wrong("A tag needs a name.", { field: "name" });
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tags:${org}`}))`;
    if (await tx.catalog_tags.count({ where: { organization_id: org, name_key: tagKey(name), deleted_at: null, ...(except ? { id: { not: except } } : {}) } })) throw refuse("tag_name_duplicate", "This tag already exists.");
    return { name, name_key: tagKey(name) };
  };

  registry.register([
    defineAction({ ...read, name: "category.list", input: z.object({}), run: (ctx) => everything(ctx.organizationId) }),
    defineAction({
      ...admin, name: "category.create", input: z.object({ name: localised, parentId: id.nullish() }),
      run: async ({ organizationId: org }, input) => {
        const name = label(input.name);
        const row = await changing(org, async (tx, tree) => {
          const depth = input.parentId ? node(tree, input.parentId).depth + 1 : 1;
          if (depth > LIMITS.depth) throw deep();
          if (tree.nameTaken(input.parentId ?? null, name)) throw taken();
          return tx.catalog_categories.create({ data: { organization_id: org, parent_id: input.parentId, name: { ...name }, depth, sort_order: tree.children(input.parentId ?? null).length } });
        });
        return one(org, row.id);
      },
    }),
    defineAction({
      ...admin, name: "category.update", input: z.object({ id, name: localised }),
      run: async ({ organizationId: org }, input) => {
        const name = label(input.name);
        await changing(org, async (tx, tree) => {
          const old = node(tree, input.id);
          if (tree.nameTaken(old.parent_id, name, old.id)) throw taken();
          await tx.catalog_categories.update({ where: { id: old.id }, data: { name: { ...name } } });
        });
        return one(org, input.id);
      },
    }),
    defineAction({
      ...admin, name: "category.move", input: z.object({ id, parentId: id.nullish(), order: whole.min(0).max(1e6).nullish() }),
      run: async ({ organizationId: org }, input) => {
        const parent = input.parentId ?? null;
        await changing(org, async (tx, tree) => {
          const old = node(tree, input.id);
          if (parent && tree.subtree(old.id).includes(parent)) throw refuse("category_cycle", "A category cannot go inside itself.");
          const depth = parent ? node(tree, parent).depth + 1 : 1;
          // The whole branch has to fit, not only its top.
          if (depth + tree.height(old.id) - 1 > LIMITS.depth) throw deep();
          if (tree.nameTaken(parent, nameOf(old.name), old.id)) throw taken();
          await tx.catalog_categories.update({ where: { id: old.id }, data: { parent_id: parent, sort_order: input.order ?? tree.children(parent).filter((c) => c !== old.id).length } });
          const stamp = async (category: string, level: number): Promise<void> => {
            await tx.catalog_categories.update({ where: { id: category }, data: { depth: level } });
            for (const child of tree.children(category)) await stamp(child, level + 1);
          };
          await stamp(old.id, depth);
        });
        return everything(org);
      },
    }),
    defineAction({
      ...admin, name: "category.reorder", input: z.object({ parentId: id.nullish(), ids: z.array(id).max(1000) }),
      run: async ({ organizationId: org }, input) => {
        await changing(org, async (tx, tree) => {
          // What somebody else moved away meanwhile is passed over; the rest is put in order.
          for (const [sort_order, category] of input.ids.entries()) if (tree.children(input.parentId ?? null).includes(category)) await tx.catalog_categories.update({ where: { id: category }, data: { sort_order } });
        });
        return everything(org);
      },
    }),
    defineAction({
      // Not saying where the records go is a question, not an answer; "nowhere" has to be said.
      ...admin, name: "category.delete", risk: "critical", input: z.object({ id, reassignTo: id.nullish() }),
      run: async ({ organizationId: org }, input) =>
        changing(org, async (tx, tree) => {
          const old = node(tree, input.id);
          const childCount = tree.children(old.id).length;
          if (childCount) throw refuse("category_has_children", "Move or delete the categories inside it first.", { childCount });
          const filed = { organization_id: org, category_id: old.id };
          const productCount = await tx.products.count({ where: { ...filed, deleted_at: null } });
          if (productCount && input.reassignTo === undefined) throw refuse("category_has_products", `${productCount} records are filed here.`, { productCount });
          if (input.reassignTo === old.id) throw wrong("Records cannot be filed into the category being deleted.", { field: "reassignTo" });
          const to = input.reassignTo ? node(tree, input.reassignTo).id : null;
          await tx.products.updateMany({ where: filed, data: { category_id: to } });
          await tx.catalog_categories.update({ where: { id: old.id }, data: { deleted_at: new Date() } });
          return { id: old.id, name: nameOf(old.name).en, movedCount: productCount };
        }),
    }),

    defineAction({
      ...read, name: "tag.list", input: z.object({ q: words(200) }),
      run: async ({ organizationId: org }, input) => {
        const rows = await db.catalog_tags.findMany({ where: { organization_id: org, deleted_at: null, ...(input.q ? { name_key: { contains: literal(tagKey(input.q)) } } : {}) }, orderBy: { name_key: "asc" } });
        const counts = await tagCounts(db, org);
        return { items: rows.map((t) => presentTag(t, counts)) };
      },
    }),
    defineAction({
      ...base, name: "tag.create", role: "USER", risk: "risky", via: ["http", "agent", "flow", "api"], input: z.object({ name: words(100) }),
      run: async ({ organizationId: org }, input) => {
        const row = await db.$transaction(async (tx) => {
          const name = await named(tx, org, input.name);
          if ((await tx.catalog_tags.count({ where: { organization_id: org, deleted_at: null } })) >= LIMITS.tags) throw refuse("tag_limit_reached", `Up to ${LIMITS.tags} tags.`, { max: LIMITS.tags });
          return tx.catalog_tags.create({ data: { organization_id: org, ...name } });
        });
        return { tag: presentTag(row, new Map()) };
      },
    }),
    defineAction({
      ...admin, name: "tag.rename", input: z.object({ id, name: words(100) }),
      run: async ({ organizationId: org }, input) => {
        const old = await tag(org, input.id);
        const row = await db.$transaction(async (tx) => tx.catalog_tags.update({ where: { id: old.id }, data: await named(tx, org, input.name, old.id) }));
        return { tag: presentTag(row, await tagCounts(db, org)) };
      },
    }),
    defineAction({
      ...admin, name: "tag.merge", risk: "critical", input: z.object({ fromId: id, intoId: id }),
      run: async ({ organizationId: org }, input) => {
        const [from, into] = [await tag(org, input.fromId), await tag(org, input.intoId)];
        if (from.id === into.id) throw wrong("Pick two different tags.");
        const movedCount = await db.$transaction(async (tx) => {
          const rows = await tx.catalog_taggables.findMany({ where: { tag_id: from.id } });
          // Whoever had both keeps one.
          await tx.catalog_taggables.createMany({ data: rows.map((r) => ({ ...r, tag_id: into.id })), skipDuplicates: true });
          await tx.catalog_taggables.deleteMany({ where: { tag_id: from.id } });
          await tx.catalog_tags.update({ where: { id: from.id }, data: { deleted_at: new Date() } });
          return rows.length;
        });
        return { tag: presentTag(into, await tagCounts(db, org)), movedCount };
      },
    }),
    defineAction({
      ...admin, name: "tag.delete", risk: "critical", input: z.object({ id }),
      run: async ({ organizationId: org }, input) => {
        const row = await tag(org, input.id);
        const removedFrom = (await tagCounts(db, org)).get(row.id) ?? 0;
        await db.$transaction([db.catalog_taggables.deleteMany({ where: { tag_id: row.id } }), db.catalog_tags.update({ where: { id: row.id }, data: { deleted_at: new Date() } })]);
        return { id: row.id, name: row.name, removedFrom };
      },
    }),
  ]);
}
