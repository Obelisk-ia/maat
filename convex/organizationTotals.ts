// Running totals per business, so a list of every business doesn't have to read every card.
// A table of its own, apart from the business: changing a count then reruns only what reads counts.
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

export function totalsOf(ctx: QueryCtx, organizationId: Id<"organizations">) {
  return ctx.db.query("organizationTotals")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .unique();
}

/** Customers following the business: up when one follows or comes back, down when one leaves. */
export async function countCustomers(ctx: MutationCtx, organizationId: Id<"organizations">, change: 1 | -1) {
  const row = await totalsOf(ctx, organizationId);
  if (row) await ctx.db.patch("organizationTotals", row._id, { customers: Math.max(0, row.customers + change) });
  else await ctx.db.insert("organizationTotals", { organizationId, customers: Math.max(0, change) });
}
