import type { finance_invoices, Prisma } from "@prisma/client";
import { IntegrationsService } from "../src/integrations/integrations.service";
import type { Browser, Row } from "./catalog-kit";
import { fake, type Harness } from "./harness";

export const day = (n = 0) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
export const KEYS = ["OPENAI_API_KEY", "SEND_ENABLED", "SEND_ALLOWLIST", "SEND_QUIET_START", "SEND_QUIET_END"];

/** What the tests of Finance and of Collections share. */
export function books(h: () => Harness) {
  let number = 100;
  const runner = (engine: string) => {
    const act = (b: Browser, action: string, input: object = {}) => b.post(`/api/app/${engine}/run`, { action, input });
    return {
      act,
      done: async (b: Browser, action: string, input: object = {}): Promise<Row> => {
        const res = await act(b, action, input);
        if (res.status !== 200) throw new Error(`${action} answered ${res.status}: ${JSON.stringify(res.body)}`);
        return res.body;
      },
      refused: async (b: Browser, action: string, input: object, code: string): Promise<Row> => {
        const { body } = await act(b, action, input);
        expect([action, body.reason_code]).toEqual([action, code]);
        return body;
      },
    };
  };
  const customer = (organization_id: string, data: Partial<Prisma.crm_contactsUncheckedCreateInput> = {}) => h().db.crm_contacts.create({ data: { name: "Acme", email: "acme@example.com", phone: "+201000000001", organization_id, ...data } });
  /** An invoice as it stands in the books, sent and not paid. */
  const invoice = (organization_id: string, total: number, data: Partial<Prisma.finance_invoicesUncheckedCreateInput> = {}): Promise<finance_invoices> =>
    h().db.finance_invoices.create({
      data: { organization_id, number: ++number, customer_name: "Acme", items: [{ description: "Service", quantity: 1, unit_price: total }], subtotal: total, total, currency: "USD", status: "sent", issued_on: new Date(day(-20)), due_on: new Date(day(10)), ...data },
    });
  const fresh = (id: string) => h().db.finance_invoices.findUniqueOrThrow({ where: { id } });
  /** The AI says this, and every network takes what it is given. Null means that the AI is down. */
  const says = (content: unknown = "OK") =>
    fake(({ path }) => {
      if (path.includes("sendgrid")) return { status: 202, headers: { "X-Message-Id": "sg1" } };
      if (path.includes("gmail")) return { id: "g1" };
      if (path.includes("facebook")) return { messages: [{ id: "wa1" }] };
      if (content === null) return { status: 500, error: { message: "down" } };
      return { model: "gpt-4o-mini", choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }], usage: { prompt_tokens: 20, completion_tokens: 10 } };
    });
  const connect = (org: string, identifier: "sendgrid" | "gmail" | "whatsapp") =>
    h().app.get(IntegrationsService).create(org, identifier, { name: identifier, provider_identifier: `id-${identifier}`, access_token: "t", additional_settings: identifier === "sendgrid" ? { from_address: "shop@example.com" } : {} } as never);
  const off = (organization_id: string, module: string) => h().db.workspace_modules.upsert({ where: { organization_id_module: { organization_id, module } }, create: { organization_id, module, enabled: false }, update: { enabled: false } });
  const told = (type: string) => h().db.notifications.count({ where: { type } });
  return { runner, customer, invoice, fresh, says, connect, off, told };
}

/** Sets the environment of these tests and gives the old one back. */
export function environment() {
  const before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  return {
    start: () => { for (const key of KEYS) delete process.env[key]; Object.assign(process.env, { OPENAI_API_KEY: "test", SEND_QUIET_START: "0", SEND_QUIET_END: "0" }); },
    end: () => { for (const key of KEYS) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key]; },
  };
}
