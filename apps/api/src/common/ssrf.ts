import { lookup } from "dns/promises";
import { BlockList, isIP } from "net";
import { ApiError } from "./http";

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) blocked.addSubnet(net, bits, "ipv6");

export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return blocked.check(mapped[1], "ipv4");
  return blocked.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");
}

/** A public address of a server, or null. Connect to the address itself, so the name cannot lead elsewhere a moment later. */
export async function publicAddress(host: string): Promise<string | null> {
  const found = await lookup(host, { all: true }).catch(() => []);
  if (!found.length || found.some((a) => isPrivateAddress(a.address))) return null;
  return (found.find((a) => a.family === 4) ?? found[0]).address;
}

/** Rejects URLs that are not public http(s) addresses. */
export async function assertSafeUrl(url: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ApiError(422, "Invalid URL.");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) throw new ApiError(422, "Only http/https URLs are allowed.");
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(host, { all: true }).catch(() => []);
  if (addresses.length === 0) throw new ApiError(422, `Cannot resolve host: ${host}`);
  if (addresses.some((a) => isPrivateAddress(a.address))) {
    throw new ApiError(422, "Access to private/reserved IP addresses is not allowed.");
  }
}

/** fetch() that re-checks every redirect hop and stops reading past `maxBytes`. */
export async function safeFetch(url: string, init: RequestInit = {}, maxBytes = 50 * 1024 * 1024, hops = 3): Promise<{ status: number; body: Buffer; url: string }> {
  await assertSafeUrl(url);
  const res = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(30_000) });
  const location = res.headers.get("location");
  if (res.status >= 300 && res.status < 400 && location) {
    if (hops <= 0) throw new ApiError(422, "Too many redirects.");
    return safeFetch(new URL(location, url).toString(), init, maxBytes, hops - 1);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  if (res.body) {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > maxBytes) throw new ApiError(422, `Remote file exceeds the ${Math.round(maxBytes / 1048576)} MB size limit.`);
      chunks.push(Buffer.from(chunk));
    }
  }
  return { status: res.status, body: Buffer.concat(chunks), url };
}
