import type { Db } from "../../common/db";
import { settingsOf } from "../support";
import type { Tx } from "./core";
import { patchCatalog } from "./fields";

/** When an order makes its own invoice. Until somebody chooses, a person makes it. */
export const AUTO_INVOICE = ["never", "when_paid", "when_fulfilled"] as const;
export interface Invoicing { autoInvoice: (typeof AUTO_INVOICE)[number]; autoSend: boolean }

export async function invoicingOf(tx: Db | Tx, org: string): Promise<Invoicing> {
  const kept = ((await settingsOf(tx as Db, org)).catalog as { invoicing?: Partial<Invoicing> } | null)?.invoicing;
  return { autoInvoice: AUTO_INVOICE.find((t) => t === kept?.autoInvoice) ?? "never", autoSend: Boolean(kept?.autoSend) };
}

export async function setInvoicing(db: Db, org: string, change: { autoInvoice?: Invoicing["autoInvoice"] | null; autoSend?: boolean | null }): Promise<void> {
  const old = await invoicingOf(db, org);
  await patchCatalog(db, org, { invoicing: { autoInvoice: change.autoInvoice ?? old.autoInvoice, autoSend: change.autoSend ?? old.autoSend } });
}
