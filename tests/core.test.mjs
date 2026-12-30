import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  rangeError,
  endPoint,
  canReturn,
  buildRequestRange,
  zonedToUTC,
  durationLabel,
} from "../convex/rules.ts";
import { sign, verify } from "../convex/signing.ts";

test("calendar dates and optional times are real and bounded", () => {
  const day = "2028-02-01";
  assert.equal(rangeError(day, "2028-02-29", day), undefined);
  assert.equal(rangeError(day, day, day), undefined);
  assert.equal(rangeError("2028-02-01T09:30", "2028-02-01T11:45", day), undefined);
  assert.equal(rangeError("2028-02-01T09:30", "2028-02-02", day), undefined);
  for (const [start, end] of [
    [day, "2028-02-30"],
    ["2028-01-31", day],
    ["2028-02-02", day],
    [day, "2028-03-03"],
    ["2029-01-01", "2029-01-01"],
    ["2028-02-01T12:00", "2028-02-01T12:00"],
    ["2028-02-01T12:30", "2028-02-01T12:00"],
    ["2028-02-01T24:00", "2028-02-02T01:00"],
    ["2028-02-01T09:60", "2028-02-02T01:00"],
  ])
    assert.ok(rangeError(start, end, day), `expected error for ${start} -> ${end}`);
});
test("exclusive ends and 30 elapsed days", () => {
  assert.equal(endPoint("2028-02-29", "2028-02-29"), "2028-03-01T00:00");
  assert.equal(rangeError("2028-02-01", "2028-03-02", "2028-02-01"), undefined);
});
test("timezone conversion handles local full days, inclusive ranges, and DST gaps", () => {
  assert.equal(zonedToUTC("2028-05-05", "00:00", "Asia/Kolkata"), "2028-05-04T18:30");
  assert.equal(zonedToUTC("2028-03-12", "02:30", "America/New_York"), null);
  const utcSingle = buildRequestRange("single", {
    start: "2028-05-05",
    end: "",
    startTime: "",
    endTime: "",
    timeZone: "UTC",
  });
  assert.deepEqual(utcSingle, { start: "2028-05-05", end: "2028-05-05" });
  const utcRange = buildRequestRange("range", {
    start: "2028-05-05",
    end: "2028-05-07",
    startTime: "",
    endTime: "",
    timeZone: "UTC",
  });
  assert.deepEqual(utcRange, { start: "2028-05-05", end: "2028-05-08" });
  assert.equal(durationLabel(utcRange.start, utcRange.end), "3 days");
  const istSingle = buildRequestRange("single", {
    start: "2028-05-05",
    end: "",
    startTime: "",
    endTime: "",
    timeZone: "Asia/Kolkata",
  });
  assert.deepEqual(istSingle, { start: "2028-05-04T18:30", end: "2028-05-05T18:30" });
  assert.equal(durationLabel(istSingle.start, istSingle.end), "1 day");
});
test("only participants can return an active loan", () => {
  assert.ok(canReturn("approved", "2028-01-01", "2028-01-01", true));
  assert.ok(!canReturn("approved", "2028-01-01", "2028-01-01", false));
  assert.ok(!canReturn("pending", "2028-01-01", "2028-01-01", true));
  assert.ok(!canReturn("approved", "2028-02-01", "2028-01-01", true));
});
const env = { CONVEX_TO_N8N_KEY: "a".repeat(32), N8N_TO_CONVEX_KEY: "b".repeat(32) };
function execute(file, name, input) {
  const workflow = JSON.parse(readFileSync(new URL(`../n8n/${file}.json`, import.meta.url)));
  const script = workflow.nodes.find((node) => node.name === name).parameters.jsCode;
  const run = new Function("require", "$env", "$input", "$execution", script);
  return run(createRequire(import.meta.url), env, { first: () => ({ json: input }) }, { id: "123" })[0]
    .json;
}
test("actual n8n code accepts signed requests and signs receipts with a distinct key", async () => {
  const data = { id: "evt", kind: "approved", attempt: 1 };
  const packet = await sign(env.CONVEX_TO_N8N_KEY, data);
  const run = (body) => execute("requests", "Verify and log notification", { body });
  const receipt = run(packet);
  const { at, ...result } = await verify(env.N8N_TO_CONVEX_KEY, receipt);
  assert.deepEqual(result, { ...data, op: "receipt", execution: "123" });
  await assert.rejects(verify(env.CONVEX_TO_N8N_KEY, receipt));
  await assert.rejects(verify(env.N8N_TO_CONVEX_KEY, { ...receipt, body: `${receipt.body} ` }));
  assert.throws(() => run({ ...packet, body: `${packet.body} ` }));
  const stale = await sign(env.CONVEX_TO_N8N_KEY, { ...data, at: Date.now() - 310000 });
  assert.throws(() => run(stale));
  await assert.rejects(verify(env.CONVEX_TO_N8N_KEY, stale));
});
test("daily workflow carries the cursor and loan IDs through signed batches", async () => {
  const read = async (name, input) => verify(env.N8N_TO_CONVEX_KEY, execute("overdue", name, input));
  assert.equal((await read("Sign page", {})).cursor, null);
  const page = { day: "2028-04-01", ids: ["loan"], next: "cursor" };
  const batch = await read("Prepare reminders", page);
  assert.deepEqual(batch.ids, page.ids);
  assert.equal(batch.op, "remind");
  assert.equal((await read("Sign page", batch)).cursor, page.next);
  assert.throws(() => execute("overdue", "Prepare reminders", { ids: ["loan"], next: null }));
});
test("failure log workflow emits a restricted summary without payloads or secrets", () => {
  const out = execute("errors", "Safe error summary", {
    workflow: { name: "LendLoop · Request notifications" },
    execution: { id: "99", lastNodeExecuted: "Record mock", data: { secret: "should-not-appear" } },
  });
  assert.deepEqual(out, {
    workflow: "LendLoop · Request notifications",
    execution: "99",
    stage: "Record mock",
  });
});
test("signing and request workflow reject malformed envelopes and future timestamps", async () => {
  await assert.rejects(verify(env.CONVEX_TO_N8N_KEY, null));
  await assert.rejects(verify(env.CONVEX_TO_N8N_KEY, []));
  await assert.rejects(verify("short", await sign(env.CONVEX_TO_N8N_KEY, { id: "x" })));
  const future = await sign(env.CONVEX_TO_N8N_KEY, { at: Date.now() + 310000, id: "evt" });
  await assert.rejects(verify(env.CONVEX_TO_N8N_KEY, future));
  assert.throws(() => execute("requests", "Verify and log notification", {}));
  const badAttempt = await sign(env.CONVEX_TO_N8N_KEY, { id: "evt", kind: "approved", attempt: 0 });
  assert.throws(() => execute("requests", "Verify and log notification", { body: badAttempt }));
});
