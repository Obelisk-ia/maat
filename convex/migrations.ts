import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { dayKey, sameStampDay } from "../lib/stamp-day";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { locationOf } from "./customerLocations";
import { totalsOf } from "./organizationTotals";

/**
 * Rebuilds the dashboard's totals from the cards, stamp records and delivered prizes. Needed once for data created
 * before the dashboard. It recalculates everything, so running it again changes nothing.
 * It runs in one transaction, which suits a small database; a large one would need batches.
 *
 *   npx convex run migrations:rebuildDashboard
 */
export const rebuildDashboard = internalMutation({
  args: {},
  handler: async (ctx) => {
    const totals = new Map<string, {
      organizationId: Id<"organizations">; day: string;
      newCustomers: number; firstVisits: number; returnVisits: number; sameDayVisits: number; rewards: number;
    }>();
    function on(organizationId: Id<"organizations">, time: number) {
      const day = dayKey(time);
      const key = `${organizationId}:${day}`;
      let row = totals.get(key);
      if (!row) {
        totals.set(key, row = {
          organizationId, day, newCustomers: 0, firstVisits: 0, returnVisits: 0, sameDayVisits: 0, rewards: 0,
        });
      }
      return row;
    }

    const memberships = await ctx.db.query("memberships").collect();
    let stamps = 0;
    for (const membership of memberships) {
      const events = await ctx.db.query("stampEvents")
        .withIndex("by_membership", (q) => q.eq("membershipId", membership._id))
        .collect();
      stamps += events.length;
      on(membership.organizationId, membership._creationTime).newCustomers++;
      let sameDayVisits = 0;
      events.forEach((event, index) => {
        const sameDay = index > 0 && sameStampDay(events[index - 1]._creationTime, event._creationTime);
        if (sameDay) sameDayVisits++;
        on(event.organizationId, event._creationTime)[index === 0 ? "firstVisits" : sameDay ? "sameDayVisits" : "returnVisits"]++;
      });
      await ctx.db.patch("memberships", membership._id, {
        visits: events.length, sameDayVisits, lastVisitAt: events.at(-1)?._creationTime,
      });
    }

    for (const redemption of await ctx.db.query("redemptions").collect()) {
      on(redemption.organizationId, redemption._creationTime).rewards++;
    }

    for (const row of await ctx.db.query("dailyStats").collect()) await ctx.db.delete("dailyStats", row._id);
    for (const row of totals.values()) await ctx.db.insert("dailyStats", row);
    return { cards: memberships.length, stamps, days: totals.size };
  },
});

/**
 * Moves locations customers shared from their account to customerLocations. Needed once; running it
 * again changes nothing. Goes through the accounts in batches, each its own transaction.
 *
 *   npx convex run migrations:moveCustomerLocations '{"paginationOpts":{"numItems":200,"cursor":null}}'
 */
export const moveCustomerLocations = internalMutation({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const page = await ctx.db.query("users").paginate(paginationOpts);
    let moved = 0;
    for (const user of page.page) {
      if (!user.lastLocation) continue;
      const { lat, lng, updatedAt } = user.lastLocation;
      const saved = await locationOf(ctx, user._id);
      if (!saved) await ctx.db.insert("customerLocations", { userId: user._id, lat, lng, updatedAt });
      else if (saved.updatedAt < updatedAt) await ctx.db.patch("customerLocations", saved._id, { lat, lng, updatedAt });
      await ctx.db.patch("users", user._id, { lastLocation: undefined });
      moved++;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.moveCustomerLocations, {
        paginationOpts: { numItems: paginationOpts.numItems, cursor: page.continueCursor },
      });
    }
    return { moved, done: page.isDone };
  },
});

/**
 * Counts each business's following customers into organizationTotals in paginated batches so it
 * never exceeds Convex's scheduled-function or document-read limits.
 *
 *   npx convex run migrations:backfillOrganizationTotals
 */
export const backfillOrganizationTotals = internalMutation({
  args: { paginationOpts: v.optional(paginationOptsValidator) },
  handler: async (ctx, { paginationOpts }) => {
    const page = await ctx.db.query("organizations").paginate(paginationOpts ?? { numItems: 100, cursor: null });
    for (const organization of page.page) {
      await ctx.scheduler.runAfter(0, internal.migrations.countOrganizationCustomers, {
        organizationId: organization._id,
        paginationOpts: { numItems: 500, cursor: null },
        counted: 0,
      });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.backfillOrganizationTotals, {
        paginationOpts: { numItems: paginationOpts?.numItems ?? 100, cursor: page.continueCursor },
      });
    }
    return { businesses: page.page.length, done: page.isDone };
  },
});

export const countOrganizationCustomers = internalMutation({
  args: {
    organizationId: v.id("organizations"),
    paginationOpts: v.optional(paginationOptsValidator),
    counted: v.optional(v.number()),
  },
  handler: async (ctx, { organizationId, paginationOpts, counted }) => {
    const page = await ctx.db.query("memberships")
      .withIndex("by_organization_and_leftAt", (q) => q.eq("organizationId", organizationId).eq("leftAt", undefined))
      .paginate(paginationOpts ?? { numItems: 500, cursor: null });
    const customers = (counted ?? 0) + page.page.length;
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.countOrganizationCustomers, {
        organizationId,
        paginationOpts: { numItems: paginationOpts?.numItems ?? 500, cursor: page.continueCursor },
        counted: customers,
      });
      return { customers, done: false };
    }
    const row = await totalsOf(ctx, organizationId);
    if (row) await ctx.db.patch("organizationTotals", row._id, { customers });
    else await ctx.db.insert("organizationTotals", { organizationId, customers });
    return { customers, done: true };
  },
});

/**
 * Marks the email of every password account created before `before` as confirmed. Run once right after
 * email confirmation is deployed: accounts from before it never confirmed their email, and without this
 * each would be asked for a code at its next sign-in (a mistyped address would lock its owner out).
 * `before` defaults to now; pass the deploy time instead if new accounts may have signed up since.
 *
 *   npx convex run migrations:markExistingEmailsVerified '{"paginationOpts":{"numItems":200,"cursor":null}}'
 */
export const markExistingEmailsVerified = internalMutation({
  args: { paginationOpts: paginationOptsValidator, before: v.optional(v.number()) },
  handler: async (ctx, { paginationOpts, before }) => {
    const cutoff = before ?? Date.now();
    const page = await ctx.db.query("authAccounts").paginate(paginationOpts);
    let marked = 0;
    for (const account of page.page) {
      if (account.provider !== "password" || account.emailVerified || account._creationTime >= cutoff) continue;
      await ctx.db.patch("authAccounts", account._id, { emailVerified: account.providerAccountId });
      marked++;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.markExistingEmailsVerified, {
        paginationOpts: { numItems: paginationOpts.numItems, cursor: page.continueCursor }, before: cutoff,
      });
    }
    return { marked, done: page.isDone };
  },
});
