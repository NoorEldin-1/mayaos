import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { ActionRegistry, defineAction } from "../actions/registry";
import { flag, id, words } from "../catalog/core";
import { OmniService } from "./omni.service";

const text = words(4096);
const name = words(512);

@Injectable()
export class OmniActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly omni: OmniService) {}

  onModuleInit(): void {
    const base = { engine: "OperationsHub", module: "operations-hub", role: "USER" } as const;
    const write = { ...base, risk: "safe", via: ["http", "agent", "flow", "api"] } as const;
    // Every rule about when a message may go out counts for a person who presses send. An automation has its own step for that.
    const send = { ...base, risk: "risky", via: ["http", "agent", "api"] } as const;
    const read = { ...base, risk: "safe", via: ["http", "agent", "api"], reads: true } as const;
    const { omni } = this;
    const about = { conversation_id: id.nullish() };
    const file = z.object({ url: words(2048), name, filename: name, mime: words(100), mime_type: words(100), type: words(32), size: z.number().nullish() });
    const template = z.object({ name, language: words(20), values: z.array(z.string().max(500)).max(20).nullish(), components: z.array(z.object({ type: words(20), parameters: z.array(z.object({ text: words(1024) })).max(20).nullish() })).max(10).nullish() });
    this.registry.register([
      defineAction({ ...write, name: "create_conversation", input: z.object({ contact_name: words(200), channel: words(20), content: text }), run: (ctx, input) => omni.create(ctx, input) }),
      defineAction({ ...send, name: "send_message", input: z.object({ ...about, content: text, attachments: z.array(file).max(10).nullish(), template: z.union([z.string().max(512), template]).nullish() }), run: (ctx, input) => omni.send(ctx, input) }),
      defineAction({ ...send, name: "send_email", input: z.object({ to: words(320), subject: words(500), body: words(50_000), content: words(50_000) }), run: (ctx, input) => omni.email(ctx, input) }),
      defineAction({ ...send, name: "send_whatsapp", input: z.object({ to: words(40), contact_name: words(200), template: name, language: words(20), body: words(1024), content: words(1024), values: z.array(z.string().max(500)).max(20).nullish(), account_id: id.nullish() }), run: (ctx, input) => omni.whatsapp(ctx, input) }),
      defineAction({ ...send, name: "send_channel", input: z.object({ channel: words(20), to: words(200), body: text, content: text }), run: (ctx, input) => omni.direct(ctx, input) }),
      defineAction({ ...read, name: "list_whatsapp_templates", input: z.object({ account_id: id.nullish() }), run: (ctx, input) => omni.templates(ctx, input.account_id) }),
      defineAction({ ...read, name: "channel_readiness", input: z.object({}), run: (ctx) => omni.readiness(ctx) }),
      defineAction({ ...read, name: "draft_reply", input: z.object(about), run: (ctx, input) => omni.draft(ctx, input.conversation_id) }),
      defineAction({ ...write, name: "close_conversation", input: z.object(about), run: (ctx, input) => omni.status(ctx, input.conversation_id, "resolved") }),
      defineAction({ ...write, name: "reopen_conversation", input: z.object(about), run: (ctx, input) => omni.status(ctx, input.conversation_id, "open") }),
      defineAction({ ...write, name: "toggle_conversation_ai", input: z.object({ ...about, ai_enabled: flag }), run: (ctx, input) => omni.agentHere(ctx, input.conversation_id, input.ai_enabled ?? true) }),
      defineAction({ ...write, name: "set_ai_autoreply", role: "ADMIN", risk: "risky", via: ["http"], input: z.object({ enabled: flag }), run: (ctx, input) => omni.agentEverywhere(ctx, input.enabled ?? true) }),
      defineAction({ ...write, name: "reset_omni_conversations", role: "ADMIN", risk: "critical", via: ["http"], input: z.object({ confirm: flag, confirmation_token: words(64) }), run: (ctx, input) => omni.reset(ctx, input) }),
    ]);
  }
}
