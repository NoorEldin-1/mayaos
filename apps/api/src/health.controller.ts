import { Controller, Get } from "@nestjs/common";
import { Public } from "./auth/context";
import { Db } from "./common/db";
import { Cache } from "./common/redis";

@Controller("api/health")
export class HealthController {
  constructor(private readonly db: Db, private readonly cache: Cache) {}

  @Public()
  @Get()
  async check() {
    await this.db.$queryRaw`SELECT 1`;
    await this.cache.redis.ping();
    return { status: "ok" };
  }
}
