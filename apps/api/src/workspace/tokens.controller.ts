import { Body, Controller, Delete, Get, Param, Post, Req } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import type { Request } from "express";
import { z } from "zod";
import { ABILITIES, API_PER_MINUTE } from "../auth/abilities";
import { MinRole, Org, ownAccount, User } from "../auth/context";
import { randomString, sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { abortIf, parse, pick } from "../common/http";

const FIELDS = ["id", "name", "abilities", "expires_at", "rate_limit", "created_at"] as const;

@Controller("api/tokens")
export class TokensController {
  constructor(private readonly db: Db) {}

  @Get()
  async index(@User() user: users) {
    const rows = await this.db.personal_access_tokens.findMany({ where: { user_id: user.id }, orderBy: { created_at: "desc" } });
    const places = await this.db.organizations.findMany({ where: { id: { in: rows.flatMap((t) => t.organization_id ?? []) } }, select: { id: true, name: true } });
    return { tokens: rows.map((t) => ({ ...pick(t, [...FIELDS, "last_used_at"]), token_preview: t.token.slice(-4), expired: Boolean(t.expires_at && t.expires_at < new Date()), workspace: places.find((p) => p.id === t.organization_id)?.name ?? null })) };
  }

  /** A key does what its owner may do, in the workspace that is open now. Only admins let other programs in. */
  @MinRole("ADMIN")
  @Post()
  async store(@Body() body: unknown, @User() user: users, @Org() org: organizations, @Req() req: Request) {
    ownAccount(req);
    const data = parse(z.object({
      name: z.string({ error: "The name field is required." }).max(100), abilities: z.array(z.string()).nullish(),
      expires_in_days: z.coerce.number().int().min(1).max(3650).nullish(), rate_limit: z.coerce.number().int().min(1).max(API_PER_MINUTE).nullish(),
    }), body);
    const abilities = data.abilities ?? ["*"];
    const unknown = abilities.find((a) => !ABILITIES.includes(a));
    abortIf(unknown, 422, `Unknown ability: ${unknown}`);
    const plain = randomString(48);
    const row = await this.db.personal_access_tokens.create({ data: { user_id: user.id, organization_id: org.id, name: data.name, token: sha256(plain), abilities, rate_limit: data.rate_limit, expires_at: data.expires_in_days ? new Date(Date.now() + data.expires_in_days * 86_400_000) : null } });
    return {
      message: "Token created. Copy it now — it will not be shown again.",
      token: `${row.id}|${plain}`,
      ...pick(row, [...FIELDS]),
    };
  }

  @Delete(":id")
  async destroy(@Param("id") id: string, @User() user: users) {
    const { count } = await this.db.personal_access_tokens.deleteMany({ where: { id: Number(id) || 0, user_id: user.id } });
    abortIf(count === 0, 404, "Token not found.");
    return { message: "Token revoked." };
  }
}
