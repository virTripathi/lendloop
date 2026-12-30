import { v } from "convex/values";
import { internalMutation, internalAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { sign } from "./signing";
import { today, nowUTC, endPoint } from "./rules";

const event = { id: v.id("events") };
export const claim = internalMutation({
  args: event,
  handler: async (ctx, { id }) => {
    const e = await ctx.db.get(id);
    if (!e?.due || e.due > Date.now()) return null;
    if (e.attempts >= 4) {
      await ctx.db.patch(id, { due: undefined });
      return null;
    }
    const attempt = e.attempts + 1;
    const delay = [60, 300, 1800, 300][attempt - 1];
    await ctx.db.patch(id, { attempts: attempt, due: Date.now() + delay * 1000 });
    return { id, kind: e.kind, attempt };
  },
});
export const send = internalAction({
  args: event,
  handler: async (ctx, { id }): Promise<void> => {
    const payload = await ctx.runMutation(internal.automation.claim, { id });
    if (!payload) return;
    try {
      const url = process.env.N8N_REQUEST_WEBHOOK_URL;
      if (!url || new URL(url).protocol !== "https:") {
        console.error({ stage: "missing-https-webhook", id, attempt: payload.attempt });
        return;
      }
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify(await sign(process.env.CONVEX_TO_N8N_KEY ?? "", payload)),
      });
      if (!response.ok) throw Error();
      console.info({ stage: "webhook", id, attempt: payload.attempt });
    } catch {
      console.error({ stage: "webhook-failed", id, attempt: payload.attempt });
    }
  },
});
// A due time is both the retry schedule and recovery from a lost callback.
export const retry = internalMutation({
  args: {},
  handler: async (ctx) => {
    const due = await ctx.db
      .query("events")
      .withIndex("due", (q) => q.gt("due", 0).lte("due", Date.now()))
      .take(25);
    for (const row of due) await ctx.scheduler.runAfter(0, internal.automation.send, { id: row._id });
  },
});
export const receipt = internalMutation({
  args: { ...event, attempt: v.number(), execution: v.string(), kind: v.string() },
  handler: async (ctx, { id, attempt, execution, kind }) => {
    const e = await ctx.db.get(id);
    if (!e || e.kind !== kind || !attempt || attempt > e.attempts) throw Error();
    if (attempt < e.attempts) return "stale";
    if (e.logged) return;
    await ctx.db.patch(id, { logged: Date.now(), execution, due: undefined });
    console.info({ stage: "mock-logged", id, kind, execution });
  },
});
export const overdue = internalQuery({
  args: { cursor: v.union(v.null(), v.string()) },
  handler: async (ctx, { cursor }) => {
    const day = today();
    const result = await ctx.db
      .query("loans")
      .withIndex("overdue", (q) => q.eq("status", "approved").lte("endsAt", nowUTC()))
      .paginate({ cursor, numItems: 25 });
    return {
      day,
      ids: result.page
        .filter((l) => l.reminded !== day && endPoint(l.start, l.end) <= nowUTC())
        .map((l) => l._id),
      next: result.isDone ? null : result.continueCursor,
    };
  },
});
export const remind = internalMutation({
  args: { ids: v.array(v.id("loans")), day: v.string(), execution: v.string() },
  handler: async (ctx, { ids, day, execution }) => {
    if (ids.length > 25 || day !== today()) throw Error();
    for (const id of ids) {
      const loan = await ctx.db.get(id);
      if (
        loan?.status !== "approved" ||
        endPoint(loan.start, loan.end) > nowUTC() ||
        loan.reminded === day
      )
        continue;
      // The in-app delivery and its receipt are the same write.
      await ctx.db.patch(id, { reminded: day });
      console.info({ stage: "reminded", id, day, execution });
    }
  },
});
