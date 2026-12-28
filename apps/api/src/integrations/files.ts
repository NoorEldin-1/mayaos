import { readFile } from "fs/promises";
import { safeFetch } from "../common/ssrf";
import { localFile } from "../media/media.service";

/** Bytes of a post's file: from our own storage when it is ours, otherwise downloaded. */
export async function fileContents(url: string): Promise<Buffer> {
  const file = localFile(url);
  if (file) return readFile(file).catch(() => { throw new Error("Could not read the media file for upload. Re-upload it and try again."); });
  const res = await safeFetch(url);
  if (res.status !== 200) throw new Error("Could not download the media file for upload.");
  return res.body;
}
