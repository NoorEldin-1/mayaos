import { Controller, Header, HttpCode, Logger, Param, Post, Req } from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { Machine } from "../../auth/context";
import { ApiError } from "../../common/http";
import { type Params, PhoneCalls } from "./phone.service";
import { sayAndHangup } from "./voice";

/** What Twilio asks while somebody is on the line. Whatever goes wrong here, the caller hears a sentence and not an error. */
@Controller("api/voice")
export class VoiceWebhookController {
  private readonly log = new Logger("phone");

  constructor(private readonly phone: PhoneCalls) {}

  @Machine()
  @Post("inbound")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  inbound(@Req() req: RawBodyRequest<Request>) {
    return this.safely(req, (params, signature) => this.phone.inbound(params, signature));
  }

  @Machine()
  @Post("turn/:call")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  turn(@Param("call") id: string, @Req() req: RawBodyRequest<Request>) {
    return this.safely(req, (params, signature) => this.phone.turn(id, params, signature));
  }

  /** A number has one address for all its calls, so the call is found by the name Twilio gave it. */
  @Machine()
  @Post("status")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  anyStatus(@Req() req: RawBodyRequest<Request>) {
    return this.safely(req, (params, signature) => this.phone.status(null, params, signature));
  }

  @Machine()
  @Post("status/:call")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  status(@Param("call") id: string, @Req() req: RawBodyRequest<Request>) {
    return this.safely(req, (params, signature) => this.phone.status(id, params, signature));
  }

  @Machine()
  @Post("recording/:call")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  recording(@Param("call") id: string, @Req() req: RawBodyRequest<Request>) {
    return this.safely(req, (params, signature) => this.phone.recorded(id, params, signature));
  }

  /** The fields are read as they were sent: what the server trims on the way in is not what was signed. */
  private async safely(req: RawBodyRequest<Request>, work: (params: Params, signature: string) => Promise<string>): Promise<string> {
    const params = Object.fromEntries(new URLSearchParams((req.rawBody ?? Buffer.alloc(0)).toString()));
    try {
      return await work(params, String(req.headers["x-twilio-signature"] ?? ""));
    } catch (e) {
      if (e instanceof ApiError && e.getStatus() === 403) throw e;
      this.log.error((e as Error).message);
      return sayAndHangup("Sorry, something went wrong. Please call again later. Goodbye.");
    }
  }
}
