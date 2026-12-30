import { Injectable, type OnModuleInit } from "@nestjs/common";
import { Cache } from "../../common/redis";
import { Connectors } from "../../integrations/connectors.service";
import { ActionRegistry, defineAction } from "../actions/registry";
import { Apps, inputs } from "./apps";
import { requestInputs, Requests } from "./requests";

@Injectable()
export class ConnectorActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly connectors: Connectors, private readonly cache: Cache) {}

  onModuleInit(): void {
    const apps = new Apps(this.connectors);
    const requests = new Requests(this.connectors, this.cache);
    // Like in the reference these are for the agent and the automations; no screen calls them.
    const base = { module: "integrations", via: ["agent", "flow"] } as const;
    const writes = { ...base, engine: "Connectors", role: "MANAGER", risk: "risky" } as const;
    const looks = { ...base, engine: "Connectors", role: "MANAGER", risk: "safe", reads: true } as const;
    this.registry.register([
      defineAction({ ...writes, name: "airtable_create", input: inputs.airtable_create, run: (ctx, i) => apps.airtable_create(ctx, i) }),
      defineAction({ ...looks, name: "airtable_find", input: inputs.airtable_find, run: (ctx, i) => apps.airtable_find(ctx, i) }),
      defineAction({ ...writes, name: "notion_create_page", input: inputs.notion_create_page, run: (ctx, i) => apps.notion_create_page(ctx, i) }),
      defineAction({ ...writes, name: "hubspot_upsert_contact", input: inputs.hubspot_upsert_contact, run: (ctx, i) => apps.hubspot_upsert_contact(ctx, i) }),
      defineAction({ ...looks, name: "hubspot_find_contact", input: inputs.hubspot_find_contact, run: (ctx, i) => apps.hubspot_find_contact(ctx, i) }),
      defineAction({ ...writes, name: "pipedrive_create_person", input: inputs.pipedrive_create_person, run: (ctx, i) => apps.pipedrive_create_person(ctx, i) }),
      defineAction({ ...looks, name: "pipedrive_find_persons", input: inputs.pipedrive_find_persons, run: (ctx, i) => apps.pipedrive_find_persons(ctx, i) }),
      defineAction({ ...writes, name: "stripe_create_customer", input: inputs.stripe_create_customer, run: (ctx, i) => apps.stripe_create_customer(ctx, i) }),
      defineAction({ ...looks, name: "stripe_find_customer", input: inputs.stripe_find_customer, run: (ctx, i) => apps.stripe_find_customer(ctx, i) }),
      defineAction({ ...writes, name: "mailchimp_upsert_member", input: inputs.mailchimp_upsert_member, run: (ctx, i) => apps.mailchimp_upsert_member(ctx, i) }),
      defineAction({ ...writes, name: "github_create_issue", input: inputs.github_create_issue, run: (ctx, i) => apps.github_create_issue(ctx, i) }),
      defineAction({ ...writes, name: "trello_create_card", input: inputs.trello_create_card, run: (ctx, i) => apps.trello_create_card(ctx, i) }),
      defineAction({ ...writes, name: "asana_create_task", input: inputs.asana_create_task, run: (ctx, i) => apps.asana_create_task(ctx, i) }),
      defineAction({ ...base, engine: "Core", name: "http_request", role: "MANAGER", risk: "risky", input: requestInputs.http_request, run: (ctx, i) => requests.http_request(ctx, i) }),
      // It can do whatever the workspace may do in that app, so it is for those who may connect one.
      defineAction({ ...base, engine: "Core", name: "connected_request", role: "ADMIN", risk: "risky", input: requestInputs.connected_request, run: (ctx, i) => requests.connected_request(ctx, i) }),
      defineAction({ ...base, engine: "Core", name: "chat_webhook", role: "MANAGER", risk: "risky", input: requestInputs.chat_webhook, run: (ctx, i) => requests.chat_webhook(ctx, i) }),
    ]);
  }
}
