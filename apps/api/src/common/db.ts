import { Prisma, PrismaClient } from "@prisma/client";

// Counters are far below 2^53; the frontend expects plain numbers.
(BigInt.prototype as unknown as { toJSON: () => number }).toJSON = function () {
  return Number(this);
};

// Amounts are stored as exact decimals and read as numbers.
(Prisma.Decimal.prototype as unknown as { toJSON: () => number }).toJSON = function (this: Prisma.Decimal) {
  return this.toNumber();
};

const SOFT_DELETED = new Set([
  "users", "organizations", "media", "customers", "integrations", "posts", "tags", "subscriptions",
  "signatures", "sets", "webhooks", "autopost", "third_party", "oauth_apps", "social_media_agency",
  "ad_campaigns", "ad_sets", "ads", "conversations", "messages", "operations_intake",
]);
const READS = new Set(["findFirst", "findFirstOrThrow", "findUnique", "findUniqueOrThrow", "findMany", "count", "aggregate", "groupBy"]);

/** Injection token and type of the database client. */
export abstract class Db extends PrismaClient {}

/**
 * Reads skip soft-deleted rows. Name `deleted_at` in `where` to opt out
 * (`deleted_at: undefined` returns every row). Relations loaded with `include` are not filtered.
 */
export function createDb(): Db {
  const client = new PrismaClient({ transactionOptions: { maxWait: 10_000, timeout: 20_000 } }).$extends({
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          if (!SOFT_DELETED.has(model) || !READS.has(operation)) return query(args);
          const a = (args ?? {}) as { where?: Record<string, unknown> };
          if (a.where && "deleted_at" in a.where) return query(args);
          return query({ ...a, where: { ...a.where, deleted_at: null } } as typeof args);
        },
      },
    },
  });
  return client as unknown as Db;
}
