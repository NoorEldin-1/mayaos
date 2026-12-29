import type { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;
export type Owner = "product" | "variant";
const key = (sku: string): string => sku.trim().toLowerCase();

/** One set of codes for products and their variations. A deleted product keeps its code, so an old order never points at something else. */
export async function skuTaken(tx: Tx, org: string, sku: string, except?: { type: Owner; id: string }[]): Promise<boolean> {
  const row = await tx.catalog_skus.findUnique({ where: { organization_id_sku_key: { organization_id: org, sku_key: key(sku) } } });
  return Boolean(row) && !except?.some((e) => e.type === row!.owner_type && e.id === row!.owner_id);
}

/** False when somebody else holds it, also when they took it a moment ago: the database decides. */
export async function claimSku(tx: Tx, org: string, sku: string, type: Owner, id: string): Promise<boolean> {
  const { count } = await tx.catalog_skus.createMany({ data: [{ organization_id: org, sku: sku.trim(), sku_key: key(sku), owner_type: type, owner_id: id }], skipDuplicates: true });
  return count === 1;
}

export async function renameSku(tx: Tx, org: string, sku: string, type: Owner, id: string): Promise<boolean> {
  const held = await tx.catalog_skus.findFirst({ where: { organization_id: org, owner_type: type, owner_id: id } });
  if (held?.sku_key === key(sku)) {
    if (held.sku !== sku.trim()) await tx.catalog_skus.update({ where: { id: held.id }, data: { sku: sku.trim() } });
    return true;
  }
  if (!(await claimSku(tx, org, sku, type, id))) return false;
  if (held) await tx.catalog_skus.delete({ where: { id: held.id } });
  return true;
}

/** The next free code: propose, insert, and try the one after it when somebody was faster. */
export async function nextSku(tx: Tx, org: string, prefix: string, id: string): Promise<string | null> {
  const [{ top }] = await tx.$queryRaw<{ top: number }[]>`SELECT COALESCE(MAX(SUBSTR(sku_key, ${prefix.length + 2}::int)::bigint), 0)::float8 AS top FROM catalog_skus WHERE organization_id = ${org} AND sku_key ~ ${`^${prefix.toLowerCase()}-[0-9]{1,15}$`}`;
  for (let i = 1; i <= 50; i++) {
    const sku = `${prefix}-${String(top + i).padStart(4, "0")}`;
    if (await claimSku(tx, org, sku, "product", id)) return sku;
  }
  return null;
}
