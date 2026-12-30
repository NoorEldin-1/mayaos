import { Injectable, Logger } from "@nestjs/common";
import { Prisma, type site_domains } from "@prisma/client";
import { resolveTxt } from "dns/promises";
import { isIP } from "net";
import { randomString } from "../../common/crypto";
import { Db } from "../../common/db";
import { found } from "../../common/http";
import { Cache } from "../../common/redis";
import { safeFetch } from "../../common/ssrf";
import { appUrl } from "../../mail/mail.service";
import { refuse } from "../actions/registry";
import { Events } from "../events";
import type { Actor } from "../support";
import { type DnsRecord, HostingerClient } from "./hostinger.service";

const PROOF = "maya-site-verify";
const AGENT = { "User-Agent": "Mozilla/5.0 (compatible; MayaOS-SiteCheck/1.0)" };
interface Kept { applied: DnsRecord[]; previous: DnsRecord[]; restored?: boolean }

/** The domains of a business: whose they are, where they point, and what was there before. */
@Injectable()
export class SiteDomains {
  private readonly log = new Logger("domains");

  constructor(private readonly db: Db, private readonly hostinger: HostingerClient, private readonly events: Events, private readonly cache: Cache) {}

  setup = () => ({ server_ip: serverIp(), automatic: this.hostinger.enabled() && serverIp() !== null });

  async list(org: string) {
    return (await this.db.site_domains.findMany({ where: { organization_id: org }, orderBy: { created_at: "asc" } })).map(show);
  }

  async connect(me: Actor, input: string) {
    const domain = nameOf(input);
    const row = await this.db.site_domains.upsert({
      where: { organization_id_domain: { organization_id: me.org.id, domain } }, update: {},
      create: { organization_id: me.org.id, domain, token: randomString(32, "abcdefghijkmnpqrstuvwxyz23456789") },
    });
    return { status: "ok", domain: show(row) };
  }

  /** Whoever can write to the DNS or to the page itself is the owner. A domain that moved to another workspace leaves the first one. */
  async verify(me: Actor, id: string) {
    const row = await this.own(me, id);
    const method = (await this.txt(row.domain)).includes(`${PROOF}=${row.token}`) ? "txt" : (await this.tagged(row)) ? "meta" : null;
    if (!method) {
      await this.db.site_domains.update({ where: { id }, data: { last_checked_at: new Date() } });
      return { status: "ok", verified: Boolean(row.verified_at), error: row.verified_at ? null : "The proof was not found yet. A new DNS record can take up to an hour to be seen.", domain: show(row) };
    }
    const [, saved] = await this.db.$transaction([
      this.db.site_domains.updateMany({ where: { domain: row.domain, id: { not: id } }, data: { verified_at: null, site_id: null, status: "verifying" } }),
      this.db.site_domains.update({ where: { id }, data: { verified_at: new Date(), method, last_checked_at: new Date(), ...(row.status === "verifying" ? { status: "verified" } : {}) } }),
    ]);
    await this.cache.forget(`site-host:${row.domain}`);
    await this.events.record(me.org.id, me.user.id, "verified", "site_domains", id, row.domain);
    return { status: "ok", verified: true, error: null, domain: show(saved) };
  }

  /** Points the domain here. What was there is kept first, and without that copy nothing changes. */
  async bind(me: Actor, id: string) {
    const row = await this.own(me, id);
    if (!row.verified_at) throw refuse("DOMAIN_NOT_VERIFIED", "Verify that this domain is yours first.");
    const ip = serverIp();
    if (!this.hostinger.enabled() || !ip) throw refuse("BIND_FAILED", "Automatic DNS is not set up on this platform yet. Add the records below at your domain provider instead.");
    const kept = row.dns_records as Kept | null;
    try {
      const now = await this.hostinger.records(row.domain);
      const texts = now.filter((r) => r.name === "@" && r.type === "TXT").flatMap((r) => r.records).filter((r) => !plain(r.content).startsWith(`${PROOF}=`));
      const applied: DnsRecord[] = [
        { name: "@", type: "A", ttl: 3600, records: [{ content: ip }] },
        { name: "www", type: "CNAME", ttl: 3600, records: [{ content: `${row.domain}.` }] },
        // Mail stops arriving when the other texts of the domain are lost.
        { name: "@", type: "TXT", ttl: 3600, records: [...texts, { content: `${PROOF}=${row.token}` }] },
      ];
      // Setting it up twice must not take our own records for what was there before.
      const previous = kept && !kept.restored ? kept.previous : now;
      await this.db.site_domains.update({ where: { id }, data: { dns_records: { applied, previous } as unknown as Prisma.InputJsonValue } });
      await this.hostinger.put(row.domain, applied);
    } catch (e) {
      this.log.warn(`bind ${row.domain}: ${(e as Error).message}`);
      throw refuse("BIND_FAILED", "The DNS records could not be changed. Check that this domain is in the connected account, or add the records yourself.");
    }
    const saved = await this.db.site_domains.update({ where: { id }, data: { status: "dns_pending", last_checked_at: new Date() } });
    await this.events.record(me.org.id, me.user.id, "bound", "site_domains", id, row.domain);
    return { status: "ok", domain: show(saved) };
  }

  /** Puts back what the domain had before. */
  async restore(me: Actor, id: string) {
    const row = await this.own(me, id);
    const kept = row.dns_records as Kept | null;
    if (!kept || kept.restored) throw refuse("NOTHING_TO_RESTORE", "The DNS of this domain was not changed from here.");
    if (!this.hostinger.enabled()) throw refuse("BIND_FAILED", "Automatic DNS is not set up on this platform yet. Add the records below at your domain provider instead.");
    const same = (a: { name: string; type: string }) => (b: { name: string; type: string }) => a.name === b.name && a.type === b.type;
    const back = kept.previous.filter((r) => kept.applied.some(same(r)));
    const extra = kept.applied.filter((r) => !kept.previous.some(same(r))).map(({ name, type }) => ({ name, type }));
    try {
      if (extra.length) await this.hostinger.drop(row.domain, extra);
      if (back.length) await this.hostinger.put(row.domain, back);
    } catch (e) {
      this.log.warn(`restore ${row.domain}: ${(e as Error).message}`);
      throw refuse("BIND_FAILED", "The DNS records could not be changed. Check that this domain is in the connected account, or add the records yourself.");
    }
    const saved = await this.db.site_domains.update({ where: { id }, data: { status: "verified", ssl_status: null, dns_records: { ...kept, restored: true } as unknown as Prisma.InputJsonValue } });
    await this.point(saved);
    await this.events.record(me.org.id, me.user.id, "restored", "site_domains", id, row.domain);
    return { status: "ok", domain: show(saved) };
  }

  /** Live means that this address, over https, really reaches us. */
  async check(me: Actor, id: string) {
    const row = await this.own(me, id);
    if (!row.verified_at) throw refuse("DOMAIN_NOT_VERIFIED", "Verify that this domain is yours first.");
    const answers = (scheme: string): Promise<boolean> => safeFetch(`${scheme}://${row.domain}/.well-known/maya-site`, { headers: AGENT }, 1000).then((r) => r.status === 200 && r.body.toString("utf8").trim() === row.id, () => false);
    const secure = await answers("https");
    const reached = secure || (await answers("http"));
    const status = secure ? "live" : reached ? "ssl_pending" : row.status === "verified" ? "verified" : "dns_pending";
    const saved = await this.db.site_domains.update({ where: { id }, data: { status, ssl_status: secure ? "active" : reached ? "pending" : null, last_checked_at: new Date() } });
    await this.point(saved);
    return { status: "ok", domain: show(saved) };
  }

  async remove(me: Actor, id: string) {
    const row = await this.own(me, id);
    await this.point({ ...row, status: "verifying" });
    await this.db.site_domains.delete({ where: { id } });
    await this.cache.forget(`site-host:${row.domain}`);
    await this.events.record(me.org.id, me.user.id, "deleted", "site_domains", id, row.domain);
    return { status: "ok" };
  }

  /** The address the site gives as its own follows the state of the domain. */
  private async point(row: site_domains): Promise<void> {
    const site = row.site_id && (await this.db.sites.findFirst({ where: { id: row.site_id, status: "live" } }));
    if (site) await this.db.sites.update({ where: { id: site.id }, data: { published_url: row.status === "live" ? `https://${row.domain}` : appUrl(`/w/${site.slug}`) } });
  }

  async txt(domain: string): Promise<string[]> {
    return resolveTxt(domain).then((rows) => rows.map((r) => r.join("")), () => []);
  }

  private async tagged(row: site_domains): Promise<boolean> {
    for (const scheme of ["https", "http"]) {
      const page = await safeFetch(`${scheme}://${row.domain}/`, { headers: AGENT }, 3 * 1024 * 1024).catch(() => null);
      if (!page || page.status >= 400) continue;
      // Another site that this one leads to proves nothing about it.
      if (new URL(page.url).hostname.replace(/^www\./, "") !== row.domain) return false;
      const tags = page.body.toString("utf8").match(/<meta\b[^>]*>/gi) ?? [];
      return tags.some((t) => new RegExp(`name=["']?${PROOF}["'\\s/>]`, "i").test(t) && new RegExp(`content=["']?${row.token}["'\\s/>]`).test(t));
    }
    return false;
  }

  private async own(me: Actor, id: string): Promise<site_domains> {
    const row = await this.db.site_domains.findFirst({ where: { id, organization_id: me.org.id } });
    if (!row) throw refuse("NOT_FOUND", "This domain is not connected to this workspace.");
    return row;
  }
}

const serverIp = (): string | null => process.env.WEBSITE_SERVER_IP?.trim() || null;
const plain = (text: string): string => text.replace(/^"|"$/g, "");

/** "https://www.Example.com/page" is example.com. */
function nameOf(input: string): string {
  let host: string;
  try {
    host = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    throw refuse("VALIDATION", "Write a domain such as example.com.");
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) && !isIP(host.replace(/^\[|\]$/g, ""))) throw refuse(host === "localhost" ? "HOST_NOT_ALLOWED" : "VALIDATION", host === "localhost" ? "This address cannot be connected. Only public domains can." : "Write a domain such as example.com.");
  if (isIP(host.replace(/^\[|\]$/g, "")) || /\.(local|localhost|internal|lan|home|arpa)$/.test(host) || host === new URL(appUrl("/")).hostname) throw refuse("HOST_NOT_ALLOWED", "This address cannot be connected. Only public domains can.");
  return host;
}

function show(row: site_domains) {
  const kept = row.dns_records as Kept | null;
  return {
    id: row.id, domain: row.domain, status: row.status, verified: row.verified_at !== null, method: row.method, site_id: row.site_id, ssl_status: row.ssl_status, last_checked_at: row.last_checked_at, can_restore: Boolean(kept && !kept.restored),
    txt: `${PROOF}=${row.token}`, meta_tag: `<meta name="${PROOF}" content="${row.token}">`, snippet: `<script async src="${appUrl("/website/track.js")}" data-site="${row.id}"></script>`,
  };
}
