import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import { join } from "path";
import { normalizeInput, securityHeaders } from "./common/http";
import { uploadsDir } from "./media/media.service";

export function setup(app: NestExpressApplication): void {
  // Traefik and the web service sit in front of the API.
  app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS ?? 2));
  app.disable("x-powered-by");
  app.useBodyParser("json", { limit: "2mb" });
  app.useBodyParser("urlencoded", { limit: "2mb", extended: true });
  app.useStaticAssets(join(uploadsDir(), "media"), { prefix: "/storage/media", index: false, maxAge: "30d", fallthrough: false });
  app.use(cookieParser(), securityHeaders, normalizeInput);
}
