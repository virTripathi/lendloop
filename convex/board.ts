import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query, type QueryCtx, type MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { fields } from "./schema";
import {
  canReturn,
  categories,
  conditions,
  intervalLabel,
  isPastStart,
  nowUTC,
  endPoint,
  nextDay,
  rangeError,
  toPoint,
} from "./rules";

function requireThat(ok: unknown, message = "This action is unavailable."): asserts ok {
  if (!ok) throw new ConvexError(message);
}
async function actor(ctx: QueryCtx) {
  const id = (await ctx.auth.getUserIdentity())?.subject;
  requireThat(id);
  return { id, admin: id === process.env.ADMIN_CLERK_ID };
}
async function quota(ctx: MutationCtx, actor: string) {
  const minute = Math.floor(Date.now() / 60000);
  const usage = await ctx.db
    .query("usage")
    .withIndex("actor", (q) => q.eq("actor", actor))
    .unique();
  const writes = usage?.minute === minute ? usage.writes + 1 : 1;
  requireThat(writes <= 60, "Too many changes. Try again next minute.");
  if (usage) await ctx.db.patch(usage._id, { minute, writes });
  else await ctx.db.insert("usage", { actor, minute, writes });
}
export const isAdmin = query({
  returns: v.boolean(),
  args: {},
  handler: async (ctx) => (await actor(ctx)).admin,
});
const badge = (ctx: QueryCtx, owner: string) =>
  ctx.db
    .query("trusted")
    .withIndex("owner", (q) => q.eq("owner", owner))
    .unique();
const bookings = (ctx: QueryCtx, tool: Id<"tools">) =>
  ctx.db.query("loans").withIndex("calendar", (q) => q.eq("tool", tool).eq("status", "approved"));
async function busy(ctx: QueryCtx, tool: Id<"tools">, start: string, end: string, now = nowUTC()) {
  const first = await bookings(ctx, tool).first();
  if (!first) return null;
  // Legacy rows sort first. Never approve against an incomplete calendar.
  if (!first.endsAt || first.endsAt <= now) return first;
  const point = toPoint(start);
  // Disjoint approved intervals are ordered identically by start and end.
  const next =
    first.endsAt > point
      ? first
      : await ctx.db
          .query("loans")
          .withIndex("calendar", (q) => q.eq("tool", tool).eq("status", "approved").gt("endsAt", point))
          .first();
  return next && toPoint(next.start) < endPoint(start, end) ? next : null;
}

const paging = { paginationOpts: paginationOptsValidator, day: v.string() };
export const catalog = query({
  returns: paginationResultValidator(
    v.union(
      v.object({ name: v.string(), category: v.string() }),
      v.object({
        ...fields,
        id: v.id("tools"),
        mine: v.boolean(),
        revision: v.number(),
        taken: v.boolean(),
        reserved: v.boolean(),
        busyStart: v.optional(v.string()),
        busyEnd: v.optional(v.string()),
        hasApproved: v.boolean(),
        pendingCount: v.number(),
        trusted: v.boolean(),
        lenderRef: v.optional(v.string()),
        lenderListingCount: v.optional(v.number()),
      }),
    ),
  ),
  args: { ...paging, category: v.string(), mine: v.boolean() },
  handler: async (ctx, { paginationOpts, category, mine }) => {
    const identity = (await ctx.auth.getUserIdentity())?.subject;
    const isAdmin = !!identity && identity === process.env.ADMIN_CLERK_ID;
    // Server time decides availability; the client day arg only triggers UTC rollover refreshes.
    const now = nowUTC();
    const tomorrow = nextDay(now);
    requireThat(
      Number.isInteger(paginationOpts.numItems) &&
        paginationOpts.numItems > 0 &&
        paginationOpts.numItems <= 40,
    );
    requireThat(!mine || identity);
    const tools = ctx.db.query("tools");
    const result = await (
      mine && identity
        ? tools.withIndex("mine", (q) => q.eq("owner", identity).eq("active", true))
        : tools.withIndex("catalog", (q) =>
            category ? q.eq("active", true).eq("category", category) : q.eq("active", true),
          )
    )
      .order("desc")
      .paginate({ ...paginationOpts, maximumRowsRead: 80, maximumBytesRead: 256000 });
    const rows = await Promise.all(
      result.page.map(async (t) => {
        const booking = await busy(ctx, t._id, now, tomorrow, now);
        const taken = !!booking;
        const summary = { name: t.name, category: t.category };
        if (!identity) return taken ? null : summary;
        const isMine = t.owner === identity;
        const revision = t.revision ?? 0;
        const hasApproved = isMine ? !!(await bookings(ctx, t._id).first()) : false;
        const pendingRows = isMine
          ? await ctx.db
              .query("loans")
              .withIndex("pendingRevision", (q) =>
                q.eq("tool", t._id).eq("status", "pending").eq("revision", revision),
              )
              .take(21)
          : [];
        let lenderRef: string | undefined;
        let lenderListingCount: number | undefined;
        if (isAdmin) {
          const owned = await ctx.db
            .query("tools")
            .withIndex("mine", (q) => q.eq("owner", t.owner).eq("active", true))
            .take(51);
          lenderRef = (owned[0] ?? t)._id.slice(0, 6);
          lenderListingCount = owned.length;
        }
        return {
          ...summary,
          id: t._id,
          condition: t.condition,
          description: t.description,
          mine: isMine,
          taken,
          revision,
          reserved: !!booking && toPoint(booking.start) > now,
          busyStart: booking ? toPoint(booking.start) : undefined,
          busyEnd: booking ? (booking.endsAt ?? endPoint(booking.start, booking.end)) : undefined,
          hasApproved,
          pendingCount: pendingRows.length,
          trusted: !!(await badge(ctx, t.owner)),
          lenderRef,
          lenderListingCount,
        };
      }),
    );
    return { ...result, page: rows.filter((r) => r !== null) };
  },
});
export const availability = query({
  returns: v.object({
    hasOverdue: v.boolean(),
    revision: v.number(),
    slots: v.array(v.object({ start: v.string(), end: v.string() })),
  }),
  args: { tool: v.id("tools"), day: v.string() },
  handler: async (ctx, { tool }) => {
    await actor(ctx);
    const item = await ctx.db.get(tool);
    requireThat(item?.active);
    const now = nowUTC();
    const first = await bookings(ctx, tool).first();
    const hasOverdue = !!first && (!first.endsAt || first.endsAt <= now);
    const upcoming = await ctx.db
      .query("loans")
      .withIndex("calendar", (q) => q.eq("tool", tool).eq("status", "approved").gt("endsAt", now))
      .take(20);
    return {
      hasOverdue,
      revision: item.revision ?? 0,
      slots: upcoming.map((l) => ({ start: toPoint(l.start), end: l.endsAt ?? endPoint(l.start, l.end) })),
    };
  },
});
export const counts = query({
  returns: v.object({
    incomingPending: v.number(),
    incomingOverdue: v.number(),
    outgoingOverdue: v.number(),
    capped: v.boolean(),
  }),
  args: { day: v.string() },
  handler: async (ctx) => {
    const { id } = await actor(ctx);
    const now = nowUTC();
    const [incoming, outgoing] = await Promise.all([
      ctx.db.query("loans").withIndex("incoming", (q) => q.eq("lender", id)).order("desc").take(50),
      ctx.db.query("loans").withIndex("outgoing", (q) => q.eq("borrower", id)).order("desc").take(50),
    ]);
    const incomingPending = incoming.filter(
      (l) => l.status === "pending" && !l.closed && !isPastStart(l.start, now) && endPoint(l.start, l.end) > now,
    ).length;
    const incomingOverdue = incoming.filter(
      (l) => l.status === "approved" && endPoint(l.start, l.end) <= now,
    ).length;
    const outgoingOverdue = outgoing.filter(
      (l) => l.status === "approved" && endPoint(l.start, l.end) <= now,
    ).length;
    return {
      incomingPending,
      incomingOverdue,
      outgoingOverdue,
      capped: incoming.length === 50 || outgoing.length === 50,
    };
  },
});

export const save = mutation({
  returns: v.id("tools"),
  args: { id: v.optional(v.id("tools")), ...fields },
  handler: async (ctx, { id, name, category, condition, description }) => {
    const { id: owner } = await actor(ctx);
    const data = { name: name.trim(), description: description.trim(), category, condition };
    requireThat(
      data.name &&
        data.name.length <= 80 &&
        data.description &&
        data.description.length <= 400 &&
        categories.includes(category) &&
        conditions.includes(condition),
      "Check the listing details.",
    );
    await quota(ctx, owner);
    if (!id) return ctx.db.insert("tools", { ...data, owner, active: true });
    const tool = await ctx.db.get(id);
    requireThat(tool?.active && tool.owner === owner);
    requireThat(!(await bookings(ctx, id).first()), "This tool has an outstanding reservation.");
    if (Object.entries(data).every(([key, value]) => tool[key as keyof typeof data] === value))
      return id;
    const revision = (tool.revision ?? 0) + 1;
    await ctx.db.patch(id, { ...data, revision });
    await closePending(ctx, id, revision);
    return id;
  },
});
export const remove = mutation({
  returns: v.null(),
  args: { id: v.id("tools") },
  handler: async (ctx, { id }) => {
    const user = await actor(ctx),
      tool = await ctx.db.get(id);
    requireThat(tool?.active && (user.admin || user.id === tool.owner));
    await quota(ctx, user.id);
    await ctx.db.patch(id, { active: false });
    await closePending(ctx, id);
  },
});
export const trust = mutation({
  returns: v.null(),
  args: { id: v.id("tools"), trusted: v.boolean() },
  handler: async (ctx, { id, trusted }) => {
    const user = await actor(ctx);
    requireThat(user.admin);
    await quota(ctx, user.id);
    const tool = await ctx.db.get(id);
    requireThat(tool?.active);
    const existing = await badge(ctx, tool.owner);
    if (existing && !trusted) await ctx.db.delete(existing._id);
    if (!existing && trusted) await ctx.db.insert("trusted", { owner: tool.owner });
  },
});

async function notify(ctx: MutationCtx, loan: Id<"loans">, kind: string, recipient: string) {
  const id = await ctx.db.insert("events", { loan, recipient, kind, attempts: 0, due: Date.now() });
  await ctx.scheduler.runAfter(0, internal.automation.send, { id });
}
// Closing uses the existing declined receipt contract, with a distinct UI status.
async function closePending(ctx: MutationCtx, tool: Id<"tools">, revision?: number) {
  const rows = await ctx.db
    .query("loans")
    .withIndex("pendingRevision", (q) => {
      const pending = q.eq("tool", tool).eq("status", "pending");
      return revision === undefined ? pending : pending.lt("revision", revision);
    })
    .take(20);
  for (const loan of rows) {
    await ctx.db.patch(loan._id, { status: "declined", closed: true });
    await notify(ctx, loan._id, "declined", loan.borrower);
  }
  if (rows.length === 20) await ctx.scheduler.runAfter(0, internal.board.closeBatch, { tool, revision });
}
export const closeBatch = internalMutation({
  args: { tool: v.id("tools"), revision: v.optional(v.number()) },
  handler: async (ctx, { tool, revision }) => closePending(ctx, tool, revision),
});
async function checkDates(ctx: QueryCtx, tool: Id<"tools">, start: string, end: string) {
  const error = rangeError(start, end, nowUTC());
  requireThat(!error, error);
  const clash = await busy(ctx, tool, start, end);
  if (clash)
    throw new ConvexError(
      clash.endsAt && clash.endsAt > nowUTC()
        ? `Unavailable during ${intervalLabel(clash.start, clash.end)}. Choose different dates.`
        : "Unavailable until the outstanding loan is returned.",
    );
}
// Invalidate subscriptions at time boundaries without resetting loaded pages.
export const refresh = internalMutation({
  args: { id: v.id("loans") },
  handler: async (ctx, { id }) => {
    const loan = await ctx.db.get(id);
    if (loan && (loan.status === "approved" || loan.status === "pending"))
      await ctx.db.patch(id, { refreshedAt: Date.now() });
  },
});
export async function scheduleRefresh(ctx: MutationCtx, id: Id<"loans">, point: string) {
  const at = Date.parse(`${toPoint(point)}:00Z`);
  if (at > Date.now()) await ctx.scheduler.runAt(at, internal.board.refresh, { id });
}
export const borrow = mutation({
  returns: v.id("loans"),
  args: { tool: v.id("tools"), revision: v.optional(v.number()), start: v.string(), end: v.string() },
  handler: async (ctx, { tool, start, end, revision }) => {
    const { id: borrower } = await actor(ctx),
      item = await ctx.db.get(tool);
    requireThat(item?.active && item.owner !== borrower);
    requireThat(
      (revision ?? 0) === (item.revision ?? 0),
      "Listing changed. Close and reopen to review it.",
    );
    await checkDates(ctx, tool, start, end);
    const duplicate = await ctx.db
      .query("loans")
      .withIndex("duplicate", (q) =>
        q
          .eq("borrower", borrower)
          .eq("tool", tool)
          .eq("status", "pending")
          .eq("start", start)
          .eq("end", end),
      )
      .order("desc")
      .first();
    if (duplicate && duplicate.revision === (item.revision ?? 0)) return duplicate._id;
    await quota(ctx, borrower);
    const loan = await ctx.db.insert("loans", {
      tool,
      borrower,
      lender: item.owner,
      toolName: item.name,
      revision: item.revision ?? 0,
      endsAt: endPoint(start, end),
      start,
      end,
      status: "pending",
      booked: false,
    });
    if (start.length === 16)
      await ctx.scheduler.runAt(Date.parse(`${start}:00Z`) + 60000, internal.board.refresh, {
        id: loan,
      });
    if (start.length === 10 && end.length === 16) await scheduleRefresh(ctx, loan, end);
    await notify(ctx, loan, "pending", item.owner);
    return loan;
  },
});
export const decide = mutation({
  returns: v.null(),
  args: {
    id: v.id("loans"),
    status: v.union(v.literal("approved"), v.literal("declined"), v.literal("returned")),
  },
  handler: async (ctx, { id, status }) => {
    const user = await actor(ctx),
      loan = await ctx.db.get(id);
    requireThat(loan);
    const lender = user.id === loan.lender;
    requireThat(lender || (status === "returned" && user.id === loan.borrower));
    if (loan.status === status) return;
    if (status === "returned") {
      requireThat(canReturn(loan.status, loan.start, nowUTC(), lender || user.id === loan.borrower));
    } else {
      const listing = await ctx.db.get(loan.tool);
      requireThat(
        loan.status === "pending" &&
          !isPastStart(loan.start, nowUTC()) &&
          listing?.active &&
          loan.revision === (listing.revision ?? 0),
      );
      // This indexed read and the following update share a serializable transaction.
      if (status === "approved") {
        await checkDates(ctx, loan.tool, loan.start, loan.end);
        await scheduleRefresh(ctx, id, loan.start);
        await scheduleRefresh(ctx, id, endPoint(loan.start, loan.end));
      }
    }
    await quota(ctx, user.id);
    await ctx.db.patch(id, { status, booked: status !== "declined" });
    await notify(ctx, id, status, lender ? loan.borrower : loan.lender);
  },
});

export const requests = query({
  returns: paginationResultValidator(
    v.object({
      id: v.id("loans"),
      name: v.optional(v.string()),
      borrowerRef: v.string(),
      start: v.string(),
      end: v.string(),
      status: v.string(),
      closeReason: v.optional(v.string()),
      competing: v.boolean(),
      overdue: v.boolean(),
      reminder: v.optional(v.string()),
      activity: v.string(),
      canDecide: v.boolean(),
      canReturn: v.boolean(),
    }),
  ),
  args: { ...paging, view: v.union(v.literal("incoming"), v.literal("outgoing"), v.literal("history")) },
  handler: async (ctx, { view, paginationOpts }) => {
    const { id, admin } = await actor(ctx);
    requireThat(
      (view !== "history" || admin) &&
        Number.isInteger(paginationOpts.numItems) &&
        paginationOpts.numItems > 0 &&
        paginationOpts.numItems <= 40,
    );
    const all = ctx.db.query("loans");
    const selected =
      view === "history"
        ? all.withIndex("history", (q) => q.eq("booked", true))
        : view === "incoming"
          ? all.withIndex("incoming", (q) => q.eq("lender", id))
          : all.withIndex("outgoing", (q) => q.eq("borrower", id));
    const result = await selected
      .order("desc")
      .paginate({ ...paginationOpts, maximumRowsRead: 80, maximumBytesRead: 256000 });
    const now = nowUTC();
    const page = await Promise.all(
      result.page.map(async (loan) => {
        const tool = await ctx.db.get(loan.tool);
        const events = await ctx.db
          .query("events")
          .withIndex("loan", (q) => q.eq("loan", loan._id))
          .order("desc")
          .take(3);
        const recent = events[0];
        const priorFailure = events.slice(1).some((e) => !e.logged && !e.due);
        const first = await ctx.db
          .query("loans")
          .withIndex("pair", (q) => q.eq("lender", loan.lender).eq("borrower", loan.borrower))
          .first();
        const overdue = loan.status === "approved" && endPoint(loan.start, loan.end) <= now;
        const removedTool = !tool?.active;
        const editedTool = !!tool?.active && loan.revision !== (tool.revision ?? 0);
        const status = loan.closed
          ? "closed"
          : loan.status !== "pending"
            ? loan.status
            : removedTool || editedTool
              ? "closed"
              : isPastStart(loan.start, now) || endPoint(loan.start, loan.end) <= now
                ? "expired"
                : "pending";
        const closeReason =
          status === "closed" ? (removedTool ? "removed" : "edited") : undefined;
        let competing = false;
        if (view === "incoming" && status === "pending") {
          const peers = await ctx.db
            .query("loans")
            .withIndex("pendingRevision", (q) =>
              q.eq("tool", loan.tool).eq("status", "pending").eq("revision", loan.revision ?? 0),
            )
            .take(20);
          const myStart = toPoint(loan.start);
          const myEnd = endPoint(loan.start, loan.end);
          competing = peers.some(
            (p) =>
              p._id !== loan._id &&
              !p.closed &&
              !isPastStart(p.start, now) &&
              toPoint(p.start) < myEnd &&
              endPoint(p.start, p.end) > myStart,
          );
        }
        return {
          id: loan._id,
          borrowerRef: (first ?? loan)._id.slice(0, 6),
          name: loan.toolName ?? tool?.name,
          start: loan.start,
          end: loan.end,
          status,
          closeReason,
          competing,
          overdue,
          reminder: overdue && loan.borrower === id ? loan.reminded : undefined,
          activity:
            (priorFailure ? "Earlier alert didn’t go through. " : "") +
            (!recent
              ? ""
              : recent.logged
                ? `Update sent ${new Date(recent.logged).toISOString().slice(0, 10)}`
                : recent.due
                  ? "Update pending"
                  : "Couldn’t send alert"),
          canDecide: status === "pending" && loan.lender === id,
          canReturn: canReturn(status, loan.start, now, loan.lender === id || loan.borrower === id),
        };
      }),
    );
    return { ...result, page };
  },
});
