import type { Db } from "../common/db";
import { PIPELINE } from "./crm/deal-rules";
import { round2, settingsOf } from "./support";

type Measure = (db: Db, organizationId: string, from: Date, to: Date) => Promise<number>;

/** The numbers a workspace can set a goal for, each counted between two moments from the sections themselves. */
export const MEASURES = {
  income: async (db, organization_id, gte, lt) => {
    const { currency } = await settingsOf(db, organization_id);
    const { _sum } = await db.finance_payments.aggregate({ where: { organization_id, currency, paid_on: { gte, lt } }, _sum: { amount: true } });
    const back = await db.finance_credit_notes.aggregate({ where: { organization_id, currency, issued_on: { gte, lt } }, _sum: { amount: true } });
    return round2(Number(_sum.amount ?? 0) - Number(back._sum.amount ?? 0));
  },
  won_value: async (db, organization_id, gte, lt) => {
    const { _sum } = await db.crm_deals.aggregate({ where: { organization_id, ...PIPELINE, stage: "won", closed_at: { gte, lt } }, _sum: { value: true } });
    return round2(Number(_sum.value ?? 0));
  },
  deals_won: (db, organization_id, gte, lt) => db.crm_deals.count({ where: { organization_id, ...PIPELINE, stage: "won", closed_at: { gte, lt } } }),
  new_contacts: (db, organization_id, gte, lt) => db.crm_contacts.count({ where: { organization_id, created_at: { gte, lt } } }),
  orders: (db, organization_id, gte, lt) => db.orders.count({ where: { organization_id, status: { not: "cancelled" }, created_at: { gte, lt } } }),
  appointments: (db, organization_id, gte, lt) => db.appointments.count({ where: { organization_id, status: { not: "cancelled" }, created_at: { gte, lt } } }),
  calls: (db, organization_id, gte, lt) => db.calls.count({ where: { organization_id, created_at: { gte, lt } } }),
  tickets_solved: (db, organization_id, gte, lt) => db.support_tickets.count({ where: { organization_id, solved_at: { gte, lt } } }),
  tasks_done: (db, organization_id, gte, lt) => db.work_tasks.count({ where: { organization_id, status: "done", completed_at: { gte, lt } } }),
  posts: (db, organization_id, gte, lt) => db.posts.count({ where: { organization_id, state: "PUBLISHED", published_at: { gte, lt } } }),
} satisfies Record<string, Measure>;

export type Metric = keyof typeof MEASURES;
export const METRICS = Object.keys(MEASURES) as [Metric, ...Metric[]];
/** Money that only admins see, as in Finance. */
export const ADMIN_METRICS: Metric[] = ["income"];
