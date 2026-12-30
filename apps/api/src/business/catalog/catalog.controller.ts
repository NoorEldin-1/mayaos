import { Controller, Get, Post, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Db } from "../../common/db";
import { invalid } from "../../common/http";
import { MediaService } from "../../media/media.service";
import { ActionRegistry, refuse } from "../actions/registry";
import { type Actor, Me, settingsOf } from "../support";
import { LIMITS } from "./core";
import { invoicingOf } from "./invoicing";

const IMAGE_MAX = 5 * 1024 * 1024;
const BINS_MAX = 2000;
const IMAGES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

/** What the catalog screens need beside the actions: a picture, and the lists to choose from. */
@Controller("api/catalog")
export class CatalogController {
  constructor(private readonly db: Db, private readonly files: MediaService, private readonly registry: ActionRegistry) {}

  @Post("media")
  // One byte more than allowed is let through, so the answer can say what is wrong with it.
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: IMAGE_MAX + 1, files: 1 } }))
  async upload(@UploadedFile() file: Express.Multer.File | undefined, @Me() me: Actor) {
    await this.open(me);
    if (!file) throw invalid({ file: "The file field is required." });
    const ext = IMAGES[file.mimetype];
    if (!ext) throw refuse("image_invalid_type", "Use a JPG, PNG, WebP or GIF picture.", { accepted: Object.keys(IMAGES) });
    if (file.size > IMAGE_MAX) throw refuse("image_too_large", "The picture is larger than 5 MB.", { max: IMAGE_MAX });
    const item = await this.files.store(me.org.id, `product.${ext}`, file.buffer);
    return { id: item.id, url: this.files.url(item), filename: item.name, mime: "image/jpeg", size: item.size };
  }

  @Get("options")
  async options(@Me() me: Actor) {
    await this.open(me);
    const own = { organization_id: me.org.id };
    const [warehouses, bins, employees, invoicing, financeEnabled, warehouse, settings] = await Promise.all([
      this.db.warehouses.findMany({ where: own, orderBy: { name: "asc" }, select: { id: true, name: true, code: true, status: true } }),
      this.db.warehouse_bins.findMany({ where: own, orderBy: { code: "asc" }, take: BINS_MAX, select: { id: true, warehouse_id: true, code: true, capacity: true, current_count: true, status: true } }),
      this.db.hr_employees.findMany({ where: { ...own, status: "active" }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      invoicingOf(this.db, me.org.id), this.registry.enabled(me.org.id, "finance"), this.registry.enabled(me.org.id, "warehouse"), settingsOf(this.db, me.org.id),
    ]);
    const kept = (settings.catalog as { profile?: Record<string, boolean> } | null)?.profile ?? {};
    return {
      warehouses: warehouses.map((w) => ({ ...w, bins: bins.filter((b) => b.warehouse_id === w.id).map((b) => ({ id: b.id, code: b.code, capacity: b.capacity, count: b.current_count, status: b.status })) })),
      profile: { sellsProducts: kept.sellsProducts ?? true, sellsServices: kept.sellsServices ?? true, sellsPhysical: (kept.sellsPhysical ?? true) && warehouse, takesOrders: kept.takesOrders ?? true },
      currency: settings.currency, taxRate: Number(settings.tax_rate), employees, invoicing: { ...invoicing, financeEnabled }, limits: LIMITS,
    };
  }

  private async open(me: Actor): Promise<void> {
    if (!(await this.registry.enabled(me.org.id, "products"))) throw refuse("module_disabled", "This section is not enabled for your workspace.", { module: "products" });
  }
}
