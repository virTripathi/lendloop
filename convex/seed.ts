import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

// Disposable dev deployment only. Refuse to mix fixtures with existing listings.
export const demo = internalMutation({
  args: { owner: v.string(), borrower: v.string() },
  handler: async (ctx, { owner, borrower }) => {
    if (
      process.env.ALLOW_DEMO_SEED !== "true" ||
      !owner ||
      !borrower ||
      owner === borrower ||
      (await ctx.db.query("tools").first())
    )
      throw Error("Use two accounts and an empty demo deployment with seeding enabled.");
    const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    for (const [name, category, description] of [
      ["Cordless drill", "Power tools", "Two batteries and a set of wood bits."],
      ["Pruning shears", "Garden", "For small branches and rose bushes."],
      ["Two-person tent", "Camping", "Includes a rainfly and six stakes."],
      ["Pasta roller", "Kitchen", "Clamps to a kitchen table."],
    ]) {
      const tool = await ctx.db.insert("tools", {
        owner,
        name,
        category,
        description,
        condition: "Good",
        active: true,
      });
      if (category === "Camping")
        await ctx.db.insert("loans", {
          tool,
          lender: owner,
          borrower,
          start: day(-4),
          end: day(-1),
          endsAt: `${day(-1)}T00:00`,
          toolName: name,
          revision: 0,
          status: "approved",
          booked: true,
        });
    }
  },
});
