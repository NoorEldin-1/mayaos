import { Injectable } from "@nestjs/common";
import type { company_referrals } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { refuse } from "../actions/registry";

type Text = string | null | undefined;
interface Said { company?: Text; contact?: Text; type?: string; status?: string; referred_by?: Text; reward?: number | null; note?: Text }

const REWARD_MAX = 1e9;
const reward = (n: number | null | undefined): number => Math.min(REWARD_MAX, Math.max(0, Math.trunc(n ?? 0)));
const short = (text: Text, max: number): string | null | undefined => text && (cut(text.trim(), max) || null);

/** Companies that somebody of the team recommended, and what they get for it. */
@Injectable()
export class ReferralsService {
  constructor(private readonly db: Db) {}

  async create(organization_id: string, said: Said) {
    const company = short(said.company, 190);
    if (!company) throw refuse("missing_company", "Write the name of the company.");
    const row = await this.db.company_referrals.create({ data: { organization_id, company, contact: short(said.contact, 190), type: said.type, status: said.status, referred_by: short(said.referred_by, 190), reward: reward(said.reward), note: short(said.note, 2000) } });
    return { status: "ok", referral_id: row.id, referral: { id: row.id, name: row.company } };
  }

  /** What is left out stays as it was, and so does a word that is not on the list. */
  async update(org: string, id: Text, said: Said) {
    const row = await this.one(org, id);
    const next = await this.db.company_referrals.update({
      where: { id: row.id },
      data: {
        company: short(said.company, 190) || undefined, contact: short(said.contact, 190), type: said.type, status: said.status, referred_by: short(said.referred_by, 190), note: short(said.note, 2000),
        ...(said.reward === undefined ? {} : { reward: reward(said.reward) }),
      },
    });
    return { status: "ok", referral_id: row.id, referral: { id: row.id, name: next.company } };
  }

  async remove(org: string, id: Text) {
    const row = await this.one(org, id);
    await this.db.company_referrals.delete({ where: { id: row.id } });
    return { status: "ok", referral: { id: row.id, name: row.company } };
  }

  private async one(org: string, id: Text): Promise<company_referrals> {
    const row = id ? await this.db.company_referrals.findFirst({ where: { id, organization_id: org } }) : null;
    if (!row) throw refuse("not_found", "This referral no longer exists.");
    return row;
  }
}
