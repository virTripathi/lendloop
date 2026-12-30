/// <reference types="vite/client" />
import { test, expect, vi, afterEach } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { sign } from "../convex/signing";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { today } from "../convex/rules";

const modules = import.meta.glob("../convex/**/*.ts");
async function setup() {
  vi.useFakeTimers();
  vi.stubEnv("ADMIN_CLERK_ID", "admin");
  const t = convexTest(schema, modules);
  const [owner, sam, jo, admin] = ["owner", "sam", "jo", "admin"].map((subject) =>
    t.withIdentity({ subject }),
  );
  const data = { name: "Drill", condition: "Good", category: "Power tools", description: "Cordless" };
  const tool = await owner.mutation(api.board.save, data);
  const dates = { tool, start: today(), end: today() };
  return { t, owner, sam, jo, admin, data, tool, dates };
}
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
test("private fields and cross-user writes are denied", async () => {
  const { t, owner, sam, admin, data, tool, dates } = await setup();
  const args = {
    day: today(),
    category: "",
    mine: false,
    paginationOpts: { numItems: 10, cursor: null },
  };
  expect((await t.query(api.board.catalog, args)).page).toEqual([
    { name: data.name, category: data.category },
  ]);
  await expect(t.mutation(api.board.save, data)).rejects.toThrow();
  await expect(sam.mutation(api.board.save, { id: tool, ...data })).rejects.toThrow();
  await expect(sam.mutation(api.board.remove, { id: tool })).rejects.toThrow();
  await expect(sam.mutation(api.board.trust, { id: tool, trusted: true })).rejects.toThrow();
  await expect(owner.mutation(api.board.borrow, dates)).rejects.toThrow();
  await expect(
    sam.query(api.board.requests, {
      view: "history",
      day: today(),
      paginationOpts: args.paginationOpts,
    }),
  ).rejects.toThrow();
  await admin.mutation(api.board.trust, { id: tool, trusted: true });
  expect((await sam.query(api.board.catalog, args)).page[0]).toMatchObject({ trusted: true });
});
test("duplicate creation, competing approvals and return after removal", async () => {
  const { owner, sam, jo, admin, tool, dates } = await setup();
  const id = await sam.mutation(api.board.borrow, dates);
  expect(await sam.mutation(api.board.borrow, dates)).toBe(id);
  const other = await jo.mutation(api.board.borrow, dates);
  const approve = { id, status: "approved" as const };
  await expect(sam.mutation(api.board.decide, approve)).rejects.toThrow();
  await owner.mutation(api.board.decide, approve);
  await expect(owner.mutation(api.board.decide, { ...approve, id: other })).rejects.toThrow();
  await admin.mutation(api.board.remove, { id: tool });
  await expect(jo.mutation(api.board.decide, { id, status: "returned" })).rejects.toThrow();
  await sam.mutation(api.board.decide, { id, status: "returned" });
  await expect(owner.mutation(api.board.decide, approve)).rejects.toThrow();
});
test("back-to-back date and time bookings do not overlap", async () => {
  const { owner, sam, jo, tool } = await setup();
  const base = Date.parse(`${today()}T00:00:00Z`);
  const d = (offset: number) => new Date(base + offset * 86400000).toISOString().slice(0, 10);
  const first = await sam.mutation(api.board.borrow, { tool, start: d(1), end: d(2) });
  await owner.mutation(api.board.decide, { id: first, status: "approved" });
  const next = await jo.mutation(api.board.borrow, { tool, start: d(2), end: d(3) });
  await owner.mutation(api.board.decide, { id: next, status: "approved" });
  const timed1 = await sam.mutation(api.board.borrow, {
    tool,
    start: `${d(4)}T09:00`,
    end: `${d(4)}T11:30`,
  });
  await owner.mutation(api.board.decide, { id: timed1, status: "approved" });
  await expect(
    jo.mutation(api.board.borrow, { tool, start: `${d(4)}T11:00`, end: `${d(4)}T13:00` }),
  ).rejects.toThrow();
  const timed2 = await jo.mutation(api.board.borrow, {
    tool,
    start: `${d(4)}T11:30`,
    end: `${d(4)}T13:00`,
  });
  await owner.mutation(api.board.decide, { id: timed2, status: "approved" });
});
test("a retry cannot overwrite a receipt or repeat a reminder", async () => {
  const { t, owner, sam, dates } = await setup();
  const id = await sam.mutation(api.board.borrow, dates);
  const event = await t.run((ctx) => ctx.db.query("events").first());
  if (!event) throw Error();
  const claim = await t.mutation(internal.automation.claim, { id: event._id });
  if (!claim) throw Error();
  await t.mutation(internal.automation.receipt, { ...claim, execution: "first" });
  await t.mutation(internal.automation.receipt, { ...claim, execution: "second" });
  expect((await t.run((ctx) => ctx.db.get(event._id)))?.execution).toBe("first");
  await owner.mutation(api.board.decide, { id, status: "approved" });
  vi.setSystemTime(Date.now() + 86400000);
  const page = () => t.query(internal.automation.overdue, { cursor: null });
  expect((await page()).ids).toEqual([id]);
  for (let i = 0; i < 2; i++)
    await t.mutation(internal.automation.remind, { ids: [id], day: today(), execution: String(i) });
  expect((await page()).ids).toEqual([]);
});

test("calendar at high density", async () => {
  const { sam, owner, jo, tool } = await setup();
  const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const slot = (n: number) => `${day}T09:${String(n).padStart(2, "0")}`;
  for (let i = 0; i < 51; i++) {
    const id = await sam.mutation(api.board.borrow, { tool, start: slot(i), end: slot(i + 1) });
    await owner.mutation(api.board.decide, { id, status: "approved" });
  }
  for (const i of [49, 50])
    await expect(
      jo.mutation(api.board.borrow, { tool, start: slot(i), end: slot(i + 1) }),
    ).rejects.toThrow(/Unavailable/);
});
test("timed loan boundaries", async () => {
  const { owner, sam, tool, t } = await setup();
  const clock = (time: string) => vi.setSystemTime(new Date(`2028-02-01T${time}:00Z`));
  clock("08:00");
  const args = { tool, start: `${today()}T14:00`, end: `${today()}T15:00` };
  const id = await sam.mutation(api.board.borrow, args);
  await owner.mutation(api.board.decide, { id, status: "approved" });
  const ret = { id, status: "returned" as const };
  clock("13:59");
  await expect(sam.mutation(api.board.decide, ret)).rejects.toThrow();
  const due = async () => (await t.query(internal.automation.overdue, { cursor: null })).ids;
  clock("14:59");
  expect(await due()).toEqual([]);
  clock("15:00");
  expect(await due()).toEqual([id]);
  await sam.mutation(api.board.decide, ret);
  await expect(sam.mutation(api.board.borrow, args)).rejects.toThrow();
});
test("signed HTTP roundtrip and private reminder", async () => {
  const { t, owner, sam, dates, admin } = await setup();
  const keys = { CONVEX_TO_N8N_KEY: "x".repeat(32), N8N_TO_CONVEX_KEY: "y".repeat(32) };
  vi.stubEnv("N8N_TO_CONVEX_KEY", keys.N8N_TO_CONVEX_KEY);
  const post = (x: unknown) => t.fetch("/automation", { method: "POST", body: JSON.stringify(x) });
  const execute = (file: string, name: string, input: unknown) => {
    const node = JSON.parse(readFileSync(`n8n/${file}.json`, "utf8")).nodes.find(
      (n: { name: string }) => n.name === name,
    );
    return new Function("require", "$env", "$input", "$execution", node.parameters.jsCode)(
      createRequire(import.meta.url),
      keys,
      { first: () => ({ json: input }) },
      { id: "test" },
    )[0].json;
  };
  const id = await sam.mutation(api.board.borrow, dates);
  const e = await t.run((ctx) => ctx.db.query("events").first());
  if (!e) throw Error();
  const payload = await t.mutation(internal.automation.claim, { id: e._id });
  if (!payload) throw Error();
  const packet = execute("requests", "Verify and log notification", {
    body: await sign(keys.CONVEX_TO_N8N_KEY, payload),
  });
  expect((await post({ ...packet, body: `${packet.body} ` })).status).toBe(401);
  for (let i = 0; i < 2; i++) expect((await post(packet)).status).toBe(200);
  await owner.mutation(api.board.decide, { id, status: "approved" });
  vi.setSystemTime(Date.now() + 86400000);
  for (let i = 0; i < 2; i++) {
    const page = await (await post(execute("overdue", "Sign page", {}))).json();
    expect(page.ids).toEqual(i === 0 ? [id] : []);
    expect((await post(execute("overdue", "Prepare reminders", page))).status).toBe(200);
  }
  const args = { day: today(), paginationOpts: { cursor: null, numItems: 10 } };
  expect((await sam.query(api.board.requests, { view: "outgoing", ...args })).page[0].reminder).toBe(
    today(),
  );
  expect(
    (await owner.query(api.board.requests, { view: "incoming", ...args })).page[0].reminder,
  ).toBeUndefined();
  expect(
    (await admin.query(api.board.requests, { view: "history", ...args })).page[0].reminder,
  ).toBeUndefined();
});
test("pending request closes on replacement", async () => {
  const { owner, sam, data, tool, dates } = await setup();
  const id = await sam.mutation(api.board.borrow, dates);
  await owner.mutation(api.board.save, { ...data, id: tool, name: "Rake" });
  await expect(owner.mutation(api.board.decide, { id, status: "approved" })).rejects.toThrow();
  await expect(sam.mutation(api.board.borrow, dates)).rejects.toThrow();
  const args = { day: today(), paginationOpts: { cursor: null, numItems: 10 } };
  expect((await sam.query(api.board.requests, { view: "outgoing", ...args })).page[0]).toMatchObject({
    name: "Drill",
    status: "closed",
  });
  await sam.mutation(api.board.borrow, { ...dates, revision: 1 });
});
test("final attempt waits for the deadline and stale receipts are harmless", async () => {
  const { sam, t, dates } = await setup();
  await sam.mutation(api.board.borrow, dates);
  const id = (await t.run((ctx) => ctx.db.query("events").first()))?._id;
  if (!id) throw Error();
  const read = () => t.run((ctx) => ctx.db.get(id));
  for (const n of [1, 2, 3, 4]) {
    const due = (await read())?.due;
    if (!due) throw Error();
    vi.setSystemTime(due);
    expect((await t.mutation(internal.automation.claim, { id }))?.attempt).toBe(n);
  }
  const receipt = { id, kind: "pending", execution: "late", attempt: 3 };
  expect(await t.mutation(internal.automation.receipt, receipt)).toBe("stale");
  const deadline = (await read())?.due;
  if (!deadline) throw Error();
  expect(deadline - Date.now()).toBe(300000);
  vi.setSystemTime(deadline);
  expect(await t.mutation(internal.automation.claim, { id })).toBeNull();
  expect((await read())?.due).toBeUndefined();
  await t.mutation(internal.automation.receipt, { ...receipt, attempt: 4 });
  expect((await read())?.logged).toBeTruthy();
});
test("oversized callback is rejected before verification", async () => {
  const { t } = await setup();
  expect((await t.fetch("/automation", { method: "POST", body: "é".repeat(9000) })).status).toBe(413);
});
test("archive sends one closure and leaves historical names stable", async () => {
  const { owner, sam, jo, tool, t, dates, data } = await setup();
  const id = await sam.mutation(api.board.borrow, dates);
  await jo.mutation(api.board.borrow, dates);
  await owner.mutation(api.board.decide, { id, status: "approved" });
  await sam.mutation(api.board.decide, { id, status: "returned" });
  await owner.mutation(api.board.save, { id: tool, ...data, name: "Updated" });
  await owner.mutation(api.board.remove, { id: tool });
  const args = {
    day: today(),
    view: "incoming" as const,
    paginationOpts: { numItems: 10, cursor: null },
  };
  const { page } = await owner.query(api.board.requests, args);
  expect(page.map((l) => l.name)).toEqual(["Drill", "Drill"]);
  expect(page.map((l) => l.status).sort()).toEqual(["closed", "returned"]);
  expect(
    (await t.run((ctx) => ctx.db.query("events").collect())).filter((e) => e.kind === "declined"),
  ).toHaveLength(1);
});
test("actor write budget resets and does not affect other owners", async () => {
  const { sam, jo, data } = await setup();
  for (let i = 0; i < 60; i++) await sam.mutation(api.board.save, data);
  await expect(sam.mutation(api.board.save, data)).rejects.toThrow(/Too many/);
  await jo.mutation(api.board.save, data);
  vi.setSystemTime(Date.now() + 60000);
  await sam.mutation(api.board.save, data);
});
test("http automation rejects malformed envelopes and invalid fields cleanly", async () => {
  const { t } = await setup();
  const key = "y".repeat(32);
  vi.stubEnv("N8N_TO_CONVEX_KEY", key);
  const post = (raw: string) => t.fetch("/automation", { method: "POST", body: raw });
  expect((await post("null")).status).toBe(401);
  expect((await post("[]")).status).toBe(401);
  const sendSigned = async (msg: object) => post(JSON.stringify(await sign(key, msg)));
  expect((await sendSigned({ op: "overdue", execution: "1", cursor: 123 })).status).toBe(400);
  expect((await sendSigned({ op: "receipt", execution: "1", id: "", kind: "pending", attempt: 1 })).status).toBe(400);
  expect((await sendSigned({ op: "receipt", execution: "1", id: "evt", kind: "unknown", attempt: 1 })).status).toBe(400);
  expect((await sendSigned({ op: "receipt", execution: "1", id: "evt", kind: "pending", attempt: 0 })).status).toBe(400);
  expect((await sendSigned({ op: "remind", execution: "1", ids: ["a"], day: "not-a-day" })).status).toBe(400);
  expect((await sendSigned({ op: "unknown", execution: "1" })).status).toBe(400);
  expect((await sendSigned({ op: "overdue", execution: "bad id!" })).status).toBe(400);
});
test("outbound webhook send uses AbortSignal timeout and handles failures safely", async () => {
  const { t, sam, dates } = await setup();
  vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://example.test/webhook/lendloop-request");
  vi.stubEnv("CONVEX_TO_N8N_KEY", "x".repeat(32));
  await sam.mutation(api.board.borrow, dates);
  const event = await t.run((ctx) => ctx.db.query("events").first());
  if (!event) throw Error();
  let seenSignal: AbortSignal | undefined;
  const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    seenSignal = init?.signal ?? undefined;
    return new Response(null, { status: 500 });
  });
  vi.stubGlobal("fetch", fetchMock);
  try {
    await t.action(internal.automation.send, { id: event._id });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(seenSignal).toBeInstanceOf(AbortSignal);
  } finally {
    vi.unstubAllGlobals();
  }
});
test("member availability, nav counts, competing flag, closeReason, and admin trust scope", async () => {
  const { t, owner, sam, jo, admin, data, tool, dates } = await setup();
  const r1 = await sam.mutation(api.board.borrow, dates);
  await jo.mutation(api.board.borrow, dates);
  const counts = await owner.query(api.board.counts, { day: today() });
  expect(counts).toMatchObject({ incomingPending: 2, incomingOverdue: 0, outgoingOverdue: 0 });
  const incoming = await owner.query(api.board.requests, {
    view: "incoming",
    day: today(),
    paginationOpts: { numItems: 10, cursor: null },
  });
  expect(incoming.page.every((r) => r.competing)).toBe(true);
  const ownerCard = (
    await owner.query(api.board.catalog, {
      day: today(),
      category: "",
      mine: true,
      paginationOpts: { numItems: 10, cursor: null },
    })
  ).page[0];
  expect(ownerCard).toMatchObject({ hasApproved: false, pendingCount: 2 });
  const adminCard = (
    await admin.query(api.board.catalog, {
      day: today(),
      category: "",
      mine: false,
      paginationOpts: { numItems: 10, cursor: null },
    })
  ).page[0];
  expect(adminCard).toMatchObject({ lenderListingCount: 1 });
  await owner.mutation(api.board.decide, { id: r1, status: "approved" });
  const avail = await jo.query(api.board.availability, { tool, day: today() });
  expect(avail.slots).toHaveLength(1);
  expect(avail.hasOverdue).toBe(false);
  await expect(t.query(api.board.availability, { tool, day: today() })).rejects.toThrow();
  await admin.mutation(api.board.remove, { id: tool });
  const closed = await jo.query(api.board.requests, {
    view: "outgoing",
    day: today(),
    paginationOpts: { numItems: 10, cursor: null },
  });
  expect(closed.page[0]).toMatchObject({ status: "closed", closeReason: "removed" });
  await owner.mutation(api.board.save, { ...data, name: "Saw" });
});
