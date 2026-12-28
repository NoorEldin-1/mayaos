import { Body, Controller, Delete, Get, Param, Post } from "@nestjs/common";
import type { users } from "@prisma/client";
import { z } from "zod";
import { User } from "../auth/context";
import { randomString, sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { abortIf, parse, pick } from "../common/http";

const ABILITIES = ["posts:read", "posts:write", "integrations:read", "media:read", "media:write", "analytics:read", "notifications:read", "*"];

@Controller("api/tokens")
export class TokensController {
  constructor(private readonly db: Db) {}

  @Get()
  async index(@User() user: users) {
    const rows = await this.db.personal_access_tokens.findMany({ where: { user_id: user.id }, orderBy: { created_at: "desc" } });
    return { tokens: rows.map((t) => ({ ...pick(t, ["id", "name", "abilities", "last_used_at", "created_at"]), token_preview: t.token.slice(-4) })) };
  }

  @Post()
  async store(@Body() body: unknown, @User() user: users) {
    const data = parse(z.object({ name: z.string({ error: "The name field is required." }).max(100), abilities: z.array(z.string()).nullish() }), body);
    const abilities = data.abilities ?? ["*"];
    const unknown = abilities.find((a) => !ABILITIES.includes(a));
    abortIf(unknown, 422, `Unknown ability: ${unknown}`);
    const plain = randomString(48);
    const row = await this.db.personal_access_tokens.create({ data: { user_id: user.id, name: data.name, token: sha256(plain), abilities } });
    return {
      message: "Token created. Copy it now — it will not be shown again.",
      token: `${row.id}|${plain}`,
      ...pick(row, ["id", "name", "abilities", "created_at"]),
    };
  }

  @Delete(":id")
  async destroy(@Param("id") id: string, @User() user: users) {
    const { count } = await this.db.personal_access_tokens.deleteMany({ where: { id: Number(id) || 0, user_id: user.id } });
    abortIf(count === 0, 404, "Token not found.");
    return { message: "Token revoked." };
  }
}
