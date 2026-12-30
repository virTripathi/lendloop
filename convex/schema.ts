import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const fields = {
  name: v.string(),
  category: v.string(),
  condition: v.string(),
  description: v.string(),
};
export default defineSchema({
  usage: defineTable({ actor: v.string(), minute: v.number(), writes: v.number() }).index("actor", [
    "actor",
  ]),
  tools: defineTable({
    ...fields,
    revision: v.optional(v.number()),
    owner: v.string(),
    active: v.boolean(),
  })
    .index("catalog", ["active", "category"])
    .index("mine", ["owner", "active"]),
  trusted: defineTable({ owner: v.string() }).index("owner", ["owner"]),
  loans: defineTable({
    tool: v.id("tools"),
    lender: v.string(),
    borrower: v.string(),
    start: v.string(),
    end: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("declined"),
      v.literal("returned"),
    ),
    refreshedAt: v.optional(v.number()),
    endsAt: v.optional(v.string()),
    revision: v.optional(v.number()),
    toolName: v.optional(v.string()),
    closed: v.optional(v.boolean()),
    booked: v.boolean(),
    reminded: v.optional(v.string()),
  })
    .index("calendar", ["tool", "status", "endsAt"])
    .index("pendingRevision", ["tool", "status", "revision"])
    .index("overdue", ["status", "endsAt"])
    .index("pair", ["lender", "borrower"])
    .index("incoming", ["lender"])
    .index("outgoing", ["borrower"])
    .index("history", ["booked"])
    .index("duplicate", ["borrower", "tool", "status", "start", "end"]),
  events: defineTable({
    loan: v.id("loans"),
    recipient: v.string(),
    kind: v.string(),
    attempts: v.number(),
    due: v.optional(v.number()),
    logged: v.optional(v.number()),
    execution: v.optional(v.string()),
  })
    .index("due", ["due"])
    .index("loan", ["loan"]),
});
