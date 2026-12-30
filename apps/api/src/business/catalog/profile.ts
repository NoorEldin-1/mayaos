import type { Db } from "../../common/db";
import { settingsOf } from "../support";
import type { Tx } from "./core";

export interface Profile { sellsProducts: boolean; sellsServices: boolean; sellsPhysical: boolean; takesOrders: boolean }

/** What this business does. Until somebody says otherwise it does all of it. */
export async function profileOf(tx: Db | Tx, org: string): Promise<Profile> {
  const kept = ((await settingsOf(tx as Db, org)).catalog as { profile?: Partial<Profile> } | null)?.profile ?? {};
  return { sellsProducts: kept.sellsProducts ?? true, sellsServices: kept.sellsServices ?? true, sellsPhysical: kept.sellsPhysical ?? true, takesOrders: kept.takesOrders ?? true };
}
