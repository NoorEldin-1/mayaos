import { Injectable } from "@nestjs/common";
import type { media } from "@prisma/client";
import { mkdir, readFile, stat, unlink, writeFile } from "fs/promises";
import { basename, dirname, extname, join, resolve } from "path";
import sharp from "sharp";
import { cuid } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, invalid } from "../common/http";
import { safeFetch } from "../common/ssrf";
import { appUrl } from "../mail/mail.service";

export const MAX_BYTES = 50 * 1024 * 1024;
export const LOGO_BYTES = 2 * 1024 * 1024;
const MAX_DIMENSION = 2048;
const IMAGES = ["jpg", "jpeg", "png", "gif", "webp"];
const ALLOWED = [...IMAGES, "mp4", "mov", "avi", "pdf", "mp3", "m4a", "ogg", "wav", "aac"];

/** Stored paths look like `media/<id>.jpg`, relative to this folder. */
export const uploadsDir = (): string => resolve(process.env.UPLOADS_DIR ?? "uploads");

/** Full path of a stored file; never leaves the media folder. */
export function uploadedFile(path: string): string {
  const root = uploadsDir();
  const full = resolve(root, path);
  if (!full.startsWith(join(root, "media"))) throw new ApiError(404, "Not found.");
  return full;
}

/** The file behind one of our own media addresses, or null for any other address. */
export function localFile(url: string): string | null {
  const base = appUrl("/storage/");
  if (!url.startsWith(base)) return null;
  try {
    return uploadedFile(decodeURIComponent(url.slice(base.length).split(/[?#]/)[0]));
  } catch {
    return null;
  }
}

@Injectable()
export class MediaService {
  constructor(private readonly db: Db) {}

  url(item: Pick<media, "path">): string {
    return appUrl(`/storage/${item.path}`);
  }

  /** Null when there is no such file any more. */
  async address(id: string | null): Promise<string | null> {
    const item = id && (await this.db.media.findFirst({ where: { id }, select: { path: true } }));
    return item ? this.url(item) : null;
  }

  filePath(item: Pick<media, "path">): string {
    return uploadedFile(item.path);
  }

  /** Images become JPEG, at most 2048 px, which every network accepts. */
  async store(organizationId: string, name: string, contents: Buffer): Promise<media> {
    let ext = extname(name).slice(1).toLowerCase();
    if (!ALLOWED.includes(ext)) throw invalid({ file: `The file field must be a file of type: ${ALLOWED.join(", ")}.` });
    if (contents.length > MAX_BYTES) throw invalid({ file: "The file field must not be greater than 51200 kilobytes." });
    if (IMAGES.includes(ext)) {
      contents = await toJpeg(contents);
      name = `${basename(name, extname(name))}.jpg`;
      ext = "jpg";
    }
    return this.db.media.create({ data: { organization_id: organizationId, path: await this.keep(contents, ext), name, ext, size: contents.length } });
  }

  /** A logo stays a PNG: what is transparent in it must stay so. */
  async storeLogo(organizationId: string, contents: Buffer): Promise<media> {
    if (contents.length > LOGO_BYTES) throw invalid({ file: "The logo must not be larger than 2 MB." });
    const png = await sharp(contents).rotate().resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true }).png().toBuffer().catch(() => null);
    if (!png) throw invalid({ file: "The file is not a valid image." });
    return this.db.media.create({ data: { organization_id: organizationId, path: await this.keep(png, "png"), name: "logo.png", ext: "png", size: png.length } });
  }

  /** Writes the file and gives its path. It is not in the library until a row says so. */
  async keep(contents: Buffer, ext: string): Promise<string> {
    const path = `media/${cuid()}.${ext}`;
    const full = this.filePath({ path });
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, contents);
    return path;
  }

  /** The bytes behind an address: ours from the disk, others over the network. Null when they cannot be read. */
  async read(url: string, max: number): Promise<Buffer | null> {
    try {
      const own = localFile(url);
      if (own) return (await stat(own)).size > max ? null : await readFile(own);
      const res = await safeFetch(url, {}, max);
      return res.status >= 200 && res.status < 300 ? res.body : null;
    } catch {
      return null;
    }
  }

  async storeFromUrl(organizationId: string, url: string): Promise<media> {
    const res = await safeFetch(url, {}, MAX_BYTES);
    if (res.status < 200 || res.status >= 300) throw new ApiError(422, `Failed to fetch URL: HTTP ${res.status}`);
    const name = decodeURIComponent(basename(new URL(url).pathname)) || "file";
    return this.store(organizationId, extname(name) ? name : `${name}.jpg`, res.body);
  }

  async remove(item: media): Promise<void> {
    await this.db.media.update({ where: { id: item.id }, data: { deleted_at: new Date() } });
    await unlink(this.filePath(item)).catch(() => undefined);
  }
}

async function toJpeg(contents: Buffer): Promise<Buffer> {
  try {
    return await sharp(contents)
      .rotate()
      .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch {
    throw invalid({ file: "The file is not a valid image." });
  }
}
