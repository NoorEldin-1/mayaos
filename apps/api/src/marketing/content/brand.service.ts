import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { refuse } from "../../business/actions/registry";
import { settingsOf } from "../../business/support";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { LOGO_BYTES, MediaService } from "../../media/media.service";

export type Brand = { logo_path: string | null; primary_color: string | null; handle: string | null };
const COLOR = /^#?[0-9a-fA-F]{3,8}$/;

/** How the pictures of a workspace are marked: its logo, its colour and its name on the networks. */
@Injectable()
export class BrandService {
  constructor(private readonly db: Db, private readonly media: MediaService) {}

  async of(organizationId: string): Promise<Brand> {
    const row = await this.db.business_settings.findUnique({ where: { organization_id: organizationId }, select: { brand: true } });
    const brand = (row?.brand ?? {}) as Partial<Brand>;
    return { logo_path: brand.logo_path ?? null, primary_color: brand.primary_color ?? null, handle: brand.handle ?? null };
  }

  /** Only what was sent changes; an empty value takes it away. */
  async save(organizationId: string, input: { logo_path?: string | null; primary_color?: string | null; handle?: string | null }): Promise<Brand> {
    const brand = await this.of(organizationId);
    if (input.logo_path !== undefined) brand.logo_path = await this.logoAddress(organizationId, input.logo_path?.trim() ?? "", brand.logo_path);
    if (input.primary_color !== undefined) {
      const color = input.primary_color?.trim() ?? "";
      brand.primary_color = COLOR.test(color) ? `#${color.replace("#", "")}` : null;
    }
    if (input.handle !== undefined) brand.handle = cut(input.handle?.trim() ?? "", 60) || null;
    await settingsOf(this.db, organizationId);
    await this.db.business_settings.update({ where: { organization_id: organizationId }, data: { brand: brand as Prisma.InputJsonObject } });
    return brand;
  }

  async logo(organizationId: string): Promise<Buffer | null> {
    const { logo_path } = await this.of(organizationId);
    return logo_path ? this.media.read(logo_path, LOGO_BYTES) : null;
  }

  /** One of the workspace's own files stays where it is; a picture from elsewhere is copied here, so that it cannot change later. */
  private async logoAddress(organizationId: string, url: string, current: string | null): Promise<string | null> {
    if (!url) return null;
    if (url === current) return current;
    const own = await this.db.media.findMany({ where: { organization_id: organizationId, ext: { in: ["png", "jpg"] }, path: { endsWith: url.split("/").pop() ?? "" } }, take: 5 });
    if (own.some((m) => this.media.url(m) === url)) return url;
    const bytes = url.startsWith(this.media.url({ path: "" })) ? null : await this.media.read(url, LOGO_BYTES);
    if (!bytes) throw refuse("LOGO_NOT_FOUND", "The logo could not be read.");
    return this.media.url(await this.media.storeLogo(organizationId, bytes));
  }
}
