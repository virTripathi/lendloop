import { scheduleRefresh } from "./board";
import { internalMutation } from "./_generated/server";
import { endPoint } from "./rules";

// Run until zero on upgrades, before accepting bookings. New records already have endsAt.
export const intervals = internalMutation({
  args: {},
  handler: async (ctx) => {
    let count = 0;
    for (const status of ["approved", "pending", "returned", "declined"] as const) {
      const rows = await ctx.db
        .query("loans")
        .withIndex("overdue", (q) => q.eq("status", status).eq("endsAt", undefined))
        .take(25);
      for (const l of rows) {
        const tool = await ctx.db.get(l.tool);
        if (!tool) throw Error("Missing listing");
        await ctx.db.patch(l._id, {
          toolName: tool.name,
          revision: tool.revision ?? 0,
          endsAt: endPoint(l.start, l.end),
        });
        if (status === "approved") {
          await scheduleRefresh(ctx, l._id, l.start);
          await scheduleRefresh(ctx, l._id, endPoint(l.start, l.end));
        }
        count++;
      }
    }
    return count;
  },
});
