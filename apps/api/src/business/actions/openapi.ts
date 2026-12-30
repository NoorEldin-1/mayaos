import { z } from "zod";
import { API_PER_MINUTE } from "../../auth/abilities";
import type { ActionRegistry } from "./registry";
import { SURFACE } from "./surface";

type Json = Record<string, unknown>;

const answers = (more: Json = {}): Json => ({
  "200": { description: "OK", content: { "application/json": { schema: { type: "object" } } } }, "401": { $ref: "#/components/responses/Unauthenticated" },
  "403": { $ref: "#/components/responses/Refused" }, "429": { $ref: "#/components/responses/TooMany" }, ...more,
});
const invalid = { "422": { $ref: "#/components/responses/Invalid" } };
const get = (summary: string, tag: string, ability: string, parameters: Json[] = []): Json => ({ summary, tags: [tag], description: `Ability: ${ability}`, ...(parameters.length ? { parameters } : {}), responses: answers() });
const body = (schema: Json, type = "application/json"): Json => ({ required: true, content: { [type]: { schema } } });
const query = (name: string, description: string, type = "string"): Json => ({ name, in: "query", description, schema: { type } });
const inPath = (name: string): Json => ({ name, in: "path", required: true, schema: { type: "string" } });

const POST_BODY: Json = {
  type: "object",
  properties: {
    content: { type: "string" }, integration_id: { type: "string" }, state: { type: "string", enum: ["DRAFT", "QUEUE"] }, published_at: { type: "string", format: "date-time" },
    tags: { type: "array", items: { type: "string" } }, image: { type: "array", items: { type: "object", properties: { id: { type: "string" } } } },
  },
};

/** The parts of the API that are addresses of their own, and not actions. */
const FIXED: Json = {
  "/api/v1/me": { get: get("Who the key belongs to, and the workspace it opens", "Account", "any") },
  "/api/v1/engines": { get: get("The sections that are open to this workspace, with their actions", "Account", "any") },
  "/api/v1/usage": { get: get("What the AI used this month", "Account", "read") },
  "/api/v1/posts": {
    get: get("Posts, page by page, or of some days with from and to", "Posts", "posts:read", [query("from", "First day"), query("to", "Last day"), query("page", "Page", "integer")]),
    post: { summary: "Create a draft, or schedule with state QUEUE", tags: ["Posts"], description: "Ability: posts:write", requestBody: body(POST_BODY), responses: answers(invalid) },
  },
  "/api/v1/posts/{id}": {
    parameters: [inPath("id")], get: get("One post", "Posts", "posts:read"),
    put: { summary: "Change a post", tags: ["Posts"], description: "Ability: posts:write", requestBody: body(POST_BODY), responses: answers(invalid) },
    delete: { summary: "Delete a post", tags: ["Posts"], description: "Ability: posts:write", responses: answers() },
  },
  "/api/v1/integrations": { get: get("Connected channels", "Channels", "integrations:read") },
  "/api/v1/integrations/{id}": { parameters: [inPath("id")], get: get("One connected channel", "Channels", "integrations:read") },
  "/api/v1/media": { get: get("The media library", "Media", "media:read") },
  "/api/v1/media/upload": { post: { summary: "Upload a file", tags: ["Media"], description: "Ability: media:write", requestBody: body({ type: "object", required: ["file"], properties: { file: { type: "string", format: "binary" } } }, "multipart/form-data"), responses: answers(invalid) } },
  "/api/v1/media/upload-url": { post: { summary: "Take a file from an address", tags: ["Media"], description: "Ability: media:write", requestBody: body({ type: "object", required: ["url"], properties: { url: { type: "string", format: "uri" } } }), responses: answers(invalid) } },
  "/api/v1/analytics/overview": { get: get("Totals of all channels", "Analytics", "analytics:read", [query("days", "How many days back", "integer")]) },
  "/api/v1/analytics/channel/{id}": { parameters: [inPath("id")], get: get("Numbers of one channel", "Analytics", "analytics:read") },
  "/api/v1/notifications": { get: get("Your notifications", "Account", "notifications:read") },
};

/** The fields an action takes, in the words of JSON Schema. */
export function fieldsOf(input: z.ZodType): Json {
  const { $schema: _version, ...schema } = z.toJSONSchema(input, { io: "input", unrepresentable: "any" }) as Json;
  return schema;
}

const refusal = (description: string): Json => ({ description, content: { "application/json": { schema: { $ref: "#/components/schemas/Refusal" } } } });

/** Written from the actions themselves, so it always says what the API really takes. */
export function openapi(registry: ActionRegistry, server: string): Json {
  const paths: Json = { ...FIXED };
  for (const [slug, open] of Object.entries(SURFACE)) {
    paths[`/api/v1/${slug}/run`] = {
      post: {
        summary: `Run an action of ${slug}`, tags: [slug], operationId: `run_${slug.replace(/-/g, "_")}`,
        description: `A key with "read" may run: ${open.reads.join(", ") || "none of them"}. The others need "write".`,
        requestBody: body({
          type: "object", required: ["action"],
          oneOf: open.actions.map((name) => ({ title: name, type: "object", required: ["action"], properties: { action: { const: name }, input: fieldsOf(registry.get(open.engine, name)!.input) } })),
        }),
        responses: answers(invalid),
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "MayaOS API", version: "1.0.0", description: `The sections of MayaOS for your own programs. Send a key from Settings as a bearer token. A workspace may send ${API_PER_MINUTE} requests in a minute.` },
    servers: [{ url: server }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } },
      schemas: {
        Refusal: { type: "object", required: ["status", "message"], properties: { status: { const: "error" }, reason_code: { type: "string" }, message: { type: "string" }, errors: { type: "object", additionalProperties: { type: "array", items: { type: "string" } } } } },
      },
      responses: {
        Unauthenticated: refusal("The key is missing, wrong or expired"), Refused: refusal("The section is closed, or the key or its owner may not do this"),
        Invalid: refusal("Unknown action, a wrong field, or the action was refused"), TooMany: refusal("Too many requests. Retry-After says when to try again"),
      },
    },
    paths,
  };
}
