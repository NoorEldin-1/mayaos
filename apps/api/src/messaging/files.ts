import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import { join, resolve } from "path";
import { cuid } from "../common/crypto";
import { uploadsDir } from "../media/media.service";

/** Files of customers. The web server does not serve this folder: they are read through the inbox, by the workspace they belong to. */
const root = (): string => join(uploadsDir(), "private", "inbox");
export const MAX_FILE = 50 * 1024 * 1024;

function place(name: string): string {
  const full = resolve(root(), name);
  if (!full.startsWith(root())) throw new Error("Outside the folder of the inbox.");
  return full;
}

export async function keepFile(bytes: Buffer): Promise<string> {
  const name = cuid();
  await mkdir(root(), { recursive: true });
  await writeFile(place(name), bytes);
  return name;
}

export const keptFile = (name: string): Promise<Buffer | null> => readFile(place(name)).catch(() => null);
export const forgetFile = (name: string): Promise<void> => unlink(place(name)).catch(() => undefined);

/** A file of a message as it is stored. The browser sees only part of it. */
export interface StoredFile {
  kind: string;
  url?: string | null;
  /** The network's own id, for a file that must be asked for. */
  id?: string | null;
  mime?: string | null;
  name?: string | null;
  size?: number | null;
  /** Our own copy. */
  file?: string;
}

export const kindOf = (mime: string | null | undefined): string => /^(image|video|audio)\//.exec(mime ?? "")?.[1] ?? "file";
