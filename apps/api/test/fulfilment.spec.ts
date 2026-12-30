import { type Browser, chair, done, openOrder, places, refused, type Row, walk } from "./catalog-kit";
import { type Harness, startApp } from "./harness";

describe("Getting orders out of the door", () => {
  let h: Harness;
  beforeAll(async () => { h = await startApp(); });
  afterAll(() => h.app.close());
  beforeEach(() => h.reset());

  const get = async (b: Browser, id: string): Promise<Row> => (await done(b, "order.get", { id })).order;
  const claim = (b: Browser, id: string, stage: string) => done(b, "procedure.claim", { id, stage });
  const scan = (b: Browser, code: string) => done(b, "procedure.scan", { code });
  const work = async (b: Browser, name = "Assembly"): Promise<string> => (await done(b, "service.create", { input: { name, type: "time", price: 100, durationMin: 60 } })).service.id;
  /** An admin, two members, and an order of two chairs. */
  async function team() {
    const { org, user, b: boss } = await h.signedIn("a@example.com");
    const [one, two] = [await h.signedIn("one@example.com", "USER", org.id), await h.signedIn("two@example.com", "USER", org.id)];
    const goods = await chair(boss);
    const order = await openOrder(boss, [{ refId: goods.id, qty: 2 }]);
    const stock = () => h.db.inventory.findFirstOrThrow({ where: { product_id: goods.id } });
    return { org, user, boss, one, two, goods, order, id: order.id as string, stock };
  }

  describe("the queues", () => {
    it("hold each order once, in the stage that has to act on it", async () => {
      const { boss, id } = await team();
      const where = async () => (await done(boss, "procedure.queue")).queues.flatMap((q: Row) => [...q.toClaim.map((o: Row) => [q.stage, "free", o.orderId]), ...q.mine.map((o: Row) => [q.stage, "held", o.orderId])]);
      expect(await where()).toEqual([["picking", "free", id]]);
      await claim(boss, id, "picking");
      expect(await where()).toEqual([["picking", "held", id]]);
      for (const [status, stage] of [["packing", "packing"], ["packed", "shipping"], ["shipped", "delivery"]]) {
        await walk(boss, id, status);
        expect(await where()).toEqual([[stage, "free", id]]);
      }
      expect((await done(boss, "procedure.queue")).kpis).toMatchObject({ awaitingPick: 0, onTheRoad: 1, deliveredToday: 0 });
      await walk(boss, id, "delivered");
      expect(await where()).toEqual([]);
      expect((await done(boss, "procedure.queue")).kpis).toMatchObject({ onTheRoad: 0, deliveredToday: 1 });
    });

    it("are open to all until somebody is given a stage, and then only to those who were", async () => {
      const { boss, one, two, id } = await team();
      const stages = async (b: Browser) => (await done(b, "procedure.queue")).stages;
      expect(await stages(one.b)).toEqual(["picking", "packing", "shipping", "delivery", "service"]);
      expect((await done(boss, "procedure.grants")).open).toBe(true);
      await done(boss, "procedure.setGrants", { userId: one.user.id, stages: ["packing", "picking", "picking"] });
      expect([await stages(one.b), await stages(two.b), await stages(boss)]).toEqual([["picking", "packing"], [], []]);
      expect((await done(one.b, "procedure.queue")).queues.map((q: Row) => q.stage)).toEqual(["picking", "packing"]);
      await refused(two.b, "procedure.claim", { id, stage: "picking" }, "stage_role_required");
      await claim(one.b, id, "picking");
      const { members, open } = await done(boss, "procedure.grants");
      expect([open, members.find((m: Row) => m.id === one.user.id).stages]).toEqual([false, ["picking", "packing"]]);
      await done(boss, "procedure.setGrants", { userId: one.user.id, stages: [] });
      expect((await stages(two.b)).length).toBe(5);
      for (const action of ["procedure.grants", "procedure.setGrants"]) await refused(one.b, action, { userId: one.user.id, stages: [] }, "permission_denied");
      const { user: stranger } = await h.signedIn("far@example.com");
      await refused(boss, "procedure.setGrants", { userId: stranger.id, stages: ["picking"] }, "validation_failed");
    });
  });

  describe("a stage", () => {
    it("is held by one person, even when two reach for it at once", async () => {
      const { one, two, boss, id } = await team();
      const both = await Promise.all([one, two].map(({ b }) => b.post("/api/app/orders/run", { action: "procedure.claim", input: { id, stage: "picking" } })));
      expect(both.map((r) => r.status).sort()).toEqual([200, 422]);
      expect(await h.db.order_assignments.count({ where: { order_id: id, live: 1 } })).toBe(1);
      expect((await get(boss, id)).status).toBe("picking");
      const [holder, other] = both[0].status === 200 ? [one, two] : [two, one];
      expect(await refused(other.b, "order.advance", { id }, "stage_claimed_by_other")).toMatchObject({ stage: "picking", holderName: "User" });
      await refused(other.b, "procedure.release", { id, stage: "picking" }, "stage_claimed_by_other");
      expect((await done(other.b, "procedure.queue")).queues[0]).toMatchObject({ toClaim: [], mine: [] });
      expect((await done(boss, "procedure.queue")).queues[0].mine).toHaveLength(1);
      // Handing it back does not undo the work.
      expect((await done(holder.b, "procedure.release", { id, stage: "picking" })).order).toMatchObject({ status: "picking", assignments: [] });
      await claim(other.b, id, "picking");
      await done(boss, "procedure.release", { id, stage: "picking" });
      await refused(boss, "procedure.release", { id, stage: "picking" }, "stage_not_claimed");
    });

    it("has to be held to go on, one step at a time", async () => {
      const { one, id } = await team();
      await refused(one.b, "order.advance", { id }, "stage_not_claimed");
      expect((await claim(one.b, id, "packing")).order.status).toBe("new");
      await claim(one.b, id, "picking");
      expect(await refused(one.b, "order.advance", { id, to: "shipped" }, "transition_not_allowed")).toMatchObject({ from: "picking", to: "shipped" });
      await refused(one.b, "order.advance", { id, to: "shipped", override: true }, "transition_not_allowed");
      expect(await done(one.b, "order.advance", { id, to: "packing" })).toMatchObject({ from: "picking", to: "packing" });
      await refused(one.b, "procedure.claim", { id, stage: "dancing" }, "validation_failed");
      await walk(one.b, id, "delivered");
      expect(await h.db.order_assignments.count({ where: { live: 1 } })).toBe(0);
      await refused(one.b, "procedure.claim", { id, stage: "delivery" }, "order_already_closed");
      await refused(one.b, "order.advance", { id }, "order_already_closed");
    });
  });

  describe("the goods", () => {
    it("leave once, as one move for each line, from where the order says", async () => {
      const { org, boss, goods, stock } = await team();
      const far = await places(h, org.id, "FAR");
      await boss.post("/api/stock/moves", { product_id: goods.id, warehouse_id: far.warehouse.id, quantity: 5, reason: "purchase" });
      const before = await h.db.stock_moves.count();
      const order = await openOrder(boss, [{ refId: goods.id, qty: 3 }, { refId: goods.id, qty: 1 }], { warehouseId: far.warehouse.id });
      expect(await stock()).toMatchObject({ quantity: 15, reserved_quantity: 6 });
      // A manager may jump, and every step on the way still does its work.
      expect(await done(boss, "order.advance", { id: order.id, to: "shipped", override: true })).toMatchObject({ from: "new", to: "shipped", order: { lines: [{ qtyReserved: 0, qtyShipped: 3 }, { qtyShipped: 1 }] } });
      expect(await stock()).toMatchObject({ quantity: 11, reserved_quantity: 2 });
      const moves = await h.db.stock_moves.findMany({ orderBy: { created_at: "asc" }, skip: before });
      expect(moves.map((m) => [m.quantity, m.reason, m.warehouse_id, m.order_id]).sort()).toEqual([[-1, "stock_out", far.warehouse.id, order.id], [-3, "stock_out", far.warehouse.id, order.id]]);
      expect((await get(boss, order.id)).events.filter((e: Row) => e.entryType === "status").map((e: Row) => [e.toStatus, e.via])).toEqual([["shipped", "override"], ["packed", "override"], ["packing", "override"], ["picking", "override"], ["new", "system"]]);
    });

    it("stay, with every step before, when one of them is not there", async () => {
      const { boss, goods, stock } = await team();
      const lost = await chair(boss, { sku: "LOST", balance: 5 });
      const order = await openOrder(boss, [{ refId: goods.id }, { refId: lost.id, qty: 5 }]);
      const moves = await h.db.stock_moves.count();
      // Somebody counted the shelf and found less than was promised.
      await h.db.$executeRaw`UPDATE inventory SET quantity = 1 WHERE product_id = ${lost.id}`;
      expect(await refused(boss, "order.advance", { id: order.id, to: "delivered", override: true }, "stock_went_negative")).toMatchObject({ balance: 1, needed: 5 });
      expect((await get(boss, order.id)).status).toBe("new");
      expect([await h.db.stock_moves.count(), (await stock()).quantity, (await stock()).reserved_quantity]).toEqual([moves, 10, 3]);
    });
  });

  describe("the scanner", () => {
    it("prints a label for each box, whose square holds the code and nothing about the customer", async () => {
      const { boss, one, id, order } = await team();
      expect(await done(one.b, "order.labels", { id })).toMatchObject({ orderNumber: order.orderNumber, customerName: "Sara", count: 0, labels: [] });
      await claim(one.b, id, "picking");
      const { order: labelled } = await done(one.b, "order.setParcels", { id, count: 2 });
      const { count, labels } = await done(boss, "order.labels", { id });
      expect([count, labels.map((l: Row) => [l.parcelNo, l.token])]).toEqual([2, labelled.parcels.map((p: Row) => [p.parcelNo, p.token])]);
      expect(labels[0].qr).toMatch(/^data:image\/png;base64,/);
      const far = await h.signedIn("far@example.com");
      await refused(far.b, "order.labels", { id }, "not_found");
    });

    it("counts the boxes, and the last one moves the order", async () => {
      const { one, two, id, order } = await team();
      const { b } = one;
      await refused(b, "procedure.scan", { code: order.orderNumber }, "scan_not_ready");
      await refused(b, "procedure.scan", { code: "NOSUCHLABEL9" }, "label_unknown");
      await claim(b, id, "picking");
      const { order: labelled } = await done(b, "order.setParcels", { id, count: 2 });
      expect(labelled).toMatchObject({ parcelCount: 2, parcels: [{ parcelNo: 1 }, { parcelNo: 2 }] });
      const [first, second] = labelled.parcels.map((p: Row) => p.token);
      expect(first).toMatch(/^[A-HJ-NP-Z2-9]{12}$/);
      // The number of the order is enough to say "fetched".
      expect(await scan(b, order.orderNumber.toLowerCase())).toMatchObject({ advanced: true, from: "picking", to: "packing" });
      await refused(b, "procedure.scan", { code: first }, "stage_not_claimed");
      await claim(b, id, "packing");
      await refused(two.b, "procedure.scan", { code: first }, "stage_claimed_by_other");
      expect(await refused(b, "procedure.scan", { code: order.orderNumber }, "parcel_label_needed")).toMatchObject({ left: 2 });
      expect(await scan(b, first.toLowerCase())).toMatchObject({ advanced: false, scanned: { parcelNo: 1, done: 1, total: 2, repeated: false } });
      expect(await scan(b, first)).toMatchObject({ advanced: false, scanned: { done: 1, repeated: true } });
      expect((await done(b, "procedure.queue")).queues[1].mine[0].scanned).toEqual({ done: 1, total: 2 });
      expect(await scan(b, second)).toMatchObject({ advanced: true, to: "packed", scanned: { done: 2, total: 2 } });
      await claim(b, id, "shipping");
      await scan(b, first);
      expect(await scan(b, second)).toMatchObject({ advanced: true, to: "shipped" });
      expect(await h.db.stock_moves.count({ where: { order_id: id } })).toBe(1);
      await claim(b, id, "delivery");
      expect(await scan(b, first)).toMatchObject({ advanced: true, to: "delivered" });
      await refused(b, "procedure.scan", { code: first }, "order_already_closed");
    });

    it("counts two boxes scanned at the same moment", async () => {
      const { one: { b }, id } = await team();
      await walk(b, id, "packing");
      await claim(b, id, "packing");
      const { order } = await done(b, "order.setParcels", { id, count: 2 });
      await Promise.all(order.parcels.map((p: Row) => scan(b, p.token)));
      expect((await get(b, id)).status).toBe("packed");
    });

    it("refuses a label that was printed again, and keeps what was packed", async () => {
      const { boss, one: { b }, id, order } = await team();
      await walk(b, id, "packing");
      await claim(b, id, "packing");
      await refused(b, "procedure.scan", { code: order.orderNumber }, "parcels_required");
      const old = (await done(b, "order.setParcels", { id, count: 2 })).order.parcels;
      await scan(b, old[0].token);
      const fresh = (await done(b, "order.setParcels", { id, count: 3 })).order.parcels;
      expect(fresh.map((p: Row) => Boolean(p.packedAt))).toEqual([true, false, false]);
      expect(await refused(b, "procedure.scan", { code: old[0].token }, "label_replaced")).toMatchObject({ parcelNo: 1 });
      await done(b, "order.advance", { id });
      await refused(b, "order.setParcels", { id, count: 1 }, "order_locked");
      await done(boss, "order.setParcels", { id, count: 1 });
      expect((await b.post("/api/app/orders/run", { action: "order.setParcels", input: { id, count: 201 } })).status).toBe(422);
    });

    it("never finds the label of another workspace", async () => {
      const { boss, id } = await team();
      await claim(boss, id, "picking");
      const { order } = await done(boss, "order.setParcels", { id, count: 1 });
      const { b: far } = await h.signedIn("far@example.com");
      for (const code of [order.parcels[0].token, order.orderNumber]) await refused(far, "procedure.scan", { code }, "label_unknown");
    });
  });

  describe("the jobs", () => {
    const jobs = async (b: Browser): Promise<Row[]> => (await done(b, "procedure.queue")).serviceQueue;

    it("wait for a person and a time, and take their order with them", async () => {
      const { boss, one } = await team();
      const id = await work(boss);
      const order = await openOrder(boss, [{ refType: "service", refId: id }, { refType: "service", refId: await work(boss, "Cleaning") }]);
      const [first, second] = order.lines.map((l: Row) => l.id);
      expect(await jobs(one.b)).toMatchObject([{ orderNumber: order.orderNumber, jobStatus: "requested", durationMin: 60 }, {}]);
      expect((await done(boss, "procedure.queue")).kpis.openJobs).toBe(2);
      expect((await done(boss, "procedure.queue")).queues.map((q: Row) => q.stage)).not.toContain("service");
      const assign = async (input: object) => (await done(one.b, "procedure.assign", { lineId: first, ...input })).order.lines[0];
      expect(await refused(one.b, "procedure.advanceJob", { lineId: first }, "validation_failed")).toMatchObject({ field: "scheduledAt" });
      expect(await assign({ assigneeId: one.user.id })).toMatchObject({ jobStatus: "requested", assigneeName: "User" });
      expect(await assign({ scheduledAt: "2027-01-10T10:00:00Z", durationMin: 90 })).toMatchObject({ jobStatus: "scheduled", assigneeId: one.user.id, durationMin: 90 });
      expect((await get(boss, order.id)).status).toBe("requested");
      await done(one.b, "procedure.assign", { lineId: second, scheduledAt: "2027-01-09T10:00:00Z" });
      expect((await get(boss, order.id)).status).toBe("scheduled");
      expect((await jobs(boss)).map((j) => j.lineId)).toEqual([second, first]);
      expect(await assign({ scheduledAt: null, assigneeId: null })).toMatchObject({ jobStatus: "requested", scheduledAt: null, assigneeId: null });
      const { user: stranger } = await h.signedIn("far@example.com");
      expect(await refused(one.b, "procedure.assign", { lineId: first, assigneeId: stranger.id }, "validation_failed")).toMatchObject({ field: "assigneeId" });
      await refused(one.b, "procedure.assign", { lineId: first, durationMin: 0 }, "validation_failed");
      await assign({ scheduledAt: "2027-01-10T10:00:00Z" });
      // An edit of the items keeps the time that was agreed.
      const { order: edited } = await done(boss, "order.setLines", { id: order.id, lines: [{ refType: "service", refId: id }] });
      expect(edited).toMatchObject({ status: "scheduled", lines: [{ jobStatus: "scheduled", scheduledAt: "2027-01-10T10:00:00.000Z" }] });
    });

    it("go step by step to the end, and finish an order of work only", async () => {
      const { boss } = await team();
      const order = await openOrder(boss, [{ refType: "service", refId: await work(boss) }, { refType: "service", refId: await work(boss, "Cleaning") }]);
      const { id } = order;
      for (const lineId of order.lines.map((l: Row) => l.id)) await done(boss, "procedure.assign", { lineId, scheduledAt: "2027-01-10T10:00:00Z" });
      const [first, second] = order.lines.map((l: Row) => l.id);
      const step = async (lineId: string, to?: string) => (await done(boss, "procedure.advanceJob", { lineId, to })).order.status;
      await refused(boss, "procedure.advanceJob", { lineId: first, to: "completed" }, "transition_not_allowed");
      // Nobody sets it by hand, not even an admin.
      for (const input of [{ id }, { id, to: "completed", override: true }]) await refused(boss, "order.advance", input, "service_order_projected");
      expect([await step(first), await step(first, "completed"), await step(second), await step(second)]).toEqual(["in_progress", "scheduled", "in_progress", "completed"]);
      await refused(boss, "procedure.advanceJob", { lineId: first }, "job_already_closed");
      expect((await get(boss, id)).completedAt).not.toBeNull();
      expect(await jobs(boss)).toEqual([]);
    });

    it("hold back the last step of an order with goods, and end with one that is cancelled", async () => {
      const { boss, one, goods } = await team();
      const id = await work(boss);
      const make = () => openOrder(boss, [{ refId: goods.id }, { refType: "service", refId: id }]);
      const order = await make();
      await walk(boss, order.id, "shipped");
      await claim(boss, order.id, "delivery");
      await refused(boss, "order.advance", { id: order.id }, "service_lines_open");
      const [chairs, job] = order.lines.map((l: Row) => l.id);
      await refused(boss, "procedure.assign", { lineId: chairs, durationMin: 5 }, "validation_failed");
      await done(boss, "procedure.assign", { lineId: job, scheduledAt: "2027-01-10T10:00:00Z" });
      await done(boss, "procedure.advanceJob", { lineId: job });
      expect((await done(boss, "procedure.advanceJob", { lineId: job })).order.status).toBe("shipped");
      await walk(boss, order.id, "delivered");
      const dropped = await make();
      await done(boss, "order.cancel", { id: dropped.id });
      expect(await jobs(boss)).toEqual([]);
      await refused(boss, "procedure.advanceJob", { lineId: dropped.lines[1].id }, "order_cancelled");
      await done(boss, "procedure.setGrants", { userId: one.user.id, stages: ["picking"] });
      await make();
      expect(await jobs(one.b)).toEqual([]);
      await refused(one.b, "procedure.assign", { lineId: dropped.lines[1].id, durationMin: 5 }, "stage_role_required");
    });
  });
});
