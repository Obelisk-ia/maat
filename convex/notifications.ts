import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, query, type QueryCtx } from "./_generated/server";
import { isOrganizationActive } from "./organizations";

export function isWebPushConfigured() {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT);
}

/** The public half of the server's key pair, which a browser needs to subscribe. */
export const config = query({
  args: {},
  handler: async () => ({
    publicKey: isWebPushConfigured() ? process.env.VAPID_PUBLIC_KEY! : null,
  }),
});

export async function isMuted(ctx: QueryCtx, membershipId: Id<"memberships">) {
  return await ctx.db.query("mutedCards")
    .withIndex("by_membership", (q) => q.eq("membershipId", membershipId))
    .first() !== null;
}

/** Where a notification goes, checked at the moment of sending: sign-out, mute, unfollow, or business status may have changed. */
export const device = internalQuery({
  args: { subscriptionId: v.id("pushSubscriptions"), membershipId: v.optional(v.id("memberships")) },
  handler: async (ctx, { subscriptionId, membershipId }) => {
    const subscription = await ctx.db.get("pushSubscriptions", subscriptionId);
    if (!subscription || subscription.signedOutAt !== undefined) {
      return { status: "gone" as const };
    }
    if (membershipId) {
      if (await isMuted(ctx, membershipId)) return { status: "skipped" as const };
      const membership = await ctx.db.get("memberships", membershipId);
      if (!membership || membership.leftAt !== undefined || membership.clientId !== subscription.userId) {
        return { status: "skipped" as const };
      }
      const organization = await ctx.db.get("organizations", membership.organizationId);
      if (!organization || !isOrganizationActive(organization)) {
        return { status: "skipped" as const };
      }
    }
    return { status: "ok" as const, device: subscription };
  },
});

export const recordResult = internalMutation({
  args: {
    subscriptionId: v.id("pushSubscriptions"), logId: v.optional(v.id("notificationLog")),
    ok: v.boolean(), status: v.optional(v.number()),
    skipped: v.optional(v.boolean()),
  },
  handler: async (ctx, { subscriptionId, logId, ok, status, skipped }) => {
    const entry = logId && await ctx.db.get("notificationLog", logId);
    if (entry) {
      const prevAccepted = entry.accepted;
      const devices = skipped ? Math.max(0, entry.devices - 1) : entry.devices;
      const failures = entry.failures + (ok || skipped ? 0 : 1);
      // One phone taking it is enough; it failed only once every active phone has failed.
      const accepted =
        ok || prevAccepted === true
          ? true
          : devices === 0 || failures >= devices
            ? false
            : undefined;
      await ctx.db.patch("notificationLog", entry._id, { devices, failures, accepted });
      if (entry.campaignId && prevAccepted === undefined && accepted !== undefined) {
        const campaign = await ctx.db.get("campaigns", entry.campaignId);
        if (campaign && campaign.sent !== undefined && campaign.failed !== undefined) {
          await ctx.db.patch("campaigns", campaign._id, accepted
            ? { sent: campaign.sent + 1 }
            : { failed: campaign.failed + 1 });
        }
      }
    }
    if (skipped) return null;
    if (!await ctx.db.get("pushSubscriptions", subscriptionId)) return null;
    // The push service says the device is gone: the app was removed or permission withdrawn.
    if (status === 404 || status === 410) await ctx.db.delete("pushSubscriptions", subscriptionId);
    else await ctx.db.patch("pushSubscriptions", subscriptionId, { lastResult: { at: Date.now(), ok, status } });
    return null;
  },
});
