import { Inject, Module, OnModuleDestroy } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { AuthController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { AuthGuard } from "./auth/context";
import { SessionService } from "./auth/session.service";
import { createDb, Db } from "./common/db";
import { ErrorFilter } from "./common/http";
import { Cache } from "./common/redis";
import { HealthController } from "./health.controller";
import { MailService } from "./mail/mail.service";

@Module({
  controllers: [HealthController, AuthController],
  providers: [
    { provide: Db, useFactory: createDb },
    Cache,
    MailService,
    SessionService,
    AuthService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
})
export class AppModule implements OnModuleDestroy {
  constructor(@Inject(Db) private readonly db: Db) {}

  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
  }
}
