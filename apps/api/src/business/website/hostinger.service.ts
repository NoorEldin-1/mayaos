import { Injectable } from "@nestjs/common";
import { ApiError } from "../../common/http";

export interface DnsRecord { name: string; type: string; ttl?: number; records: { content: string }[] }

/** The DNS zones of the domains that live in the Hostinger account of the platform. */
@Injectable()
export class HostingerClient {
  enabled = (): boolean => Boolean(process.env.HOSTINGER_API_TOKEN);

  async records(domain: string): Promise<DnsRecord[]> {
    const answer = await this.call("GET", domain);
    if (!Array.isArray(answer)) throw new ApiError(502, "Hostinger did not answer as expected.");
    return answer.map((r: DnsRecord) => ({ name: r.name, type: r.type, ttl: r.ttl, records: (r.records ?? []).map(({ content }) => ({ content })) }));
  }

  /** Replaces the records of the same name and type, and leaves the rest of the zone alone. */
  async put(domain: string, zone: DnsRecord[]): Promise<void> {
    await this.call("PUT", domain, { overwrite: true, zone });
  }

  async drop(domain: string, filters: { name: string; type: string }[]): Promise<void> {
    await this.call("DELETE", domain, { filters });
  }

  private async call(method: string, domain: string, body?: object): Promise<unknown> {
    const base = (process.env.HOSTINGER_API_URL || "https://developers.hostinger.com/api").replace(/\/+$/, "");
    const res = await fetch(`${base}/dns/v1/zones/${encodeURIComponent(domain)}`, {
      method, headers: { Authorization: `Bearer ${process.env.HOSTINGER_API_TOKEN}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new ApiError(502, `Hostinger answered with an error (${res.status}).`);
    return res.json().catch(() => null);
  }
}
