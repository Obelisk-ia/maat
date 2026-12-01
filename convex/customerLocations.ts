// Where customers who share their location last were. A table of its own, apart from the account:
// a report then reruns only what reads locations, not everything that reads the customer's account.
import { locationFreshMs } from "../lib/geo";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, type QueryCtx } from "./_generated/server";

const STALE_PURGE_MS = 24 * 60 * 60_000;

export function locationOf(ctx: QueryCtx, userId: Id<"users">) {
  return ctx.db.query("customerLocations").withIndex("by_user", (q) => q.eq("userId", userId)).unique();
}

export function isFreshLocation(location: { updatedAt: number } | null | undefined, now = Date.now()) {
  return Boolean(location && now - location.updatedAt <= locationFreshMs);
}

/** Deletes stored locations older than 24h in batches so stale coordinates never linger. */
export const pruneStale = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - STALE_PURGE_MS;
    const stale = await ctx.db.query("customerLocations")
      .withIndex("by_updatedAt", (q) => q.lt("updatedAt", cutoff))
      .take(200);
    for (const row of stale) await ctx.db.delete("customerLocations", row._id);
    if (stale.length === 200) {
      await ctx.scheduler.runAfter(0, internal.customerLocations.pruneStale, {});
    }
    return { deleted: stale.length };
  },
});
