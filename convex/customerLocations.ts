// Where customers who share their location last were. A table of its own, apart from the account:
// a report then reruns only what reads locations, not everything that reads the customer's account.
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

export function locationOf(ctx: QueryCtx, userId: Id<"users">) {
  return ctx.db.query("customerLocations").withIndex("by_user", (q) => q.eq("userId", userId)).unique();
}
