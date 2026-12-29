import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { Db } from "../../common/db";
import { ActionRegistry, defineAction } from "../actions/registry";
import { Events } from "../events";
import { registerAdditions } from "./additions";
import { flag } from "./core";
import { registerFields } from "./field.actions";
import { AUTO_INVOICE, invoicingOf, setInvoicing } from "./invoicing";
import { registerImport } from "./import.actions";
import { registerProducts } from "./products";
import { registerServices } from "./services";
import { registerTaxonomy } from "./taxonomy.actions";
import { registerVariants } from "./variants";
import { registerWarehouses } from "./warehouses";

@Injectable()
export class CatalogActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly db: Db, private readonly events: Events) {}

  onModuleInit(): void {
    registerProducts(this.registry, this.db, this.events);
    registerServices(this.registry, this.db);
    registerVariants(this.registry, this.db, this.events);
    registerFields(this.registry, this.db);
    registerTaxonomy(this.registry, this.db);
    registerAdditions(this.registry, this.db);
    registerWarehouses(this.registry, this.db);
    registerImport(this.registry, this.db);
    this.registry.register([
      defineAction({
        engine: "Catalog", module: "products", name: "invoicing.update", role: "ADMIN", risk: "risky", via: ["http"],
        input: z.object({ autoInvoice: z.enum(AUTO_INVOICE).nullish(), autoSend: flag }),
        run: async ({ organizationId: org }, input) => {
          await setInvoicing(this.db, org, input);
          return { invoicing: { ...(await invoicingOf(this.db, org)), financeEnabled: await this.registry.enabled(org, "finance") } };
        },
      }),
    ]);
  }
}
