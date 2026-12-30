import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import { join } from "path";
import { aiScope, featureOf } from "./common/ai-scope";
import type { NextFunction, Request, Response } from "express";
import { normalizeInput, securityHeaders } from "./common/http";
import { uploadsDir } from "./media/media.service";
import { SystemLog } from "./platform/system-log.service";
import { SiteVisitorsController } from "./business/website/visitors.controller";

export function setup(app: NestExpressApplication): void {
  // Traefik and the web service sit in front of the API.
  app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS ?? 2));
  app.disable("x-powered-by");
  // A file of 5000 rows comes in one request. Nobody is known yet when a body is read, so only this address takes one that long.
  app.useBodyParser("json", { limit: "12mb", type: (req) => Boolean(/^\/api\/(app\/|admin\/legal\/|v1\/[\w-]+\/run)/.test((req as Request).originalUrl ?? "") && req.headers["content-type"]?.includes("application/json")) });
  app.useBodyParser("json", { limit: "2mb" });
  app.useBodyParser("urlencoded", { limit: "2mb", extended: true });
  app.use(securityHeaders);
  app.useStaticAssets(join(uploadsDir(), "media"), { prefix: "/storage/media", index: false, maxAge: "30d" });
  app.use(app.get(SystemLog, { strict: false }).follow);
  app.use(cookieParser(), normalizeInput);
  app.use(app.get(SiteVisitorsController, { strict: false }).atHost);
  app.use((req: Request, _res: Response, next: NextFunction) => aiScope.run({ organizationId: null, userId: null, feature: featureOf(req.path) }, next));
}
