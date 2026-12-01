import { ConvexError, v } from "convex/values";
import { cardProgress } from "../../lib/card-progress";
import { distanceMeters, isValidCoordinates } from "../../lib/geo";
import { arePushKeys, isPushServiceUrl } from "../../lib/push-subscription";
import { messageValues, renderMessage } from "../../lib/reminders";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { locationOf } from "../customerLocations";
import { isMuted, isWebPushConfigured } from "../notifications";
import { cardOf, isOrganizationActive } from "../organizations";
import { dailyLimitsOff, recentLog, sendToCard } from "../reminderSend";
import { currentClient } from "./currentClient";

// A customer's phones, tablets and computers. Past this, the oldest is dropped.
const deviceLimit = 10;
const testWaitMs = 20_000;
// Long enough to close the app and see the notification arrive.
const testDelayMs = 6_000;
// The app reports at most once a minute. Anything closer, from an older version or a tampered
// client, is ignored: each report can read every followed business.
const locationReportGapMs = 55_000;
// A report from about the same place is only saved, and checked against businesses again, this often.
const locationRefreshMs = 30 * 60_000;
const locationMoveMeters = 50;
// Never flood a user walking past multiple followed businesses in the same mall/neighborhood.
const globalProximityCooldownMs = 2 * 60 * 60_000;
const dayMs = 86_400_000;

async function deviceAt(ctx: QueryCtx, endpoint: string) {
  return ctx.db.query("pushSubscriptions").withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint)).unique();
}

async function ownCard(ctx: QueryCtx, userId: Id<"users">, membershipId: Id<"memberships">) {
  const membership = await ctx.db.get("memberships", membershipId);
  if (!membership || membership.clientId !== userId || membership.leftAt !== undefined) {
    throw new ConvexError("Esa tarjeta no es tuya.");
  }
  return membership;
}

/** This device's notifications, and which of the customer's cards are turned off. */
export const status = query({
  args: { endpoint: v.optional(v.string()) },
  handler: async (ctx, { endpoint }) => {
    const user = await currentClient(ctx);
    const device = endpoint ? await deviceAt(ctx, endpoint) : null;
    const mine = device?.userId === user._id && device.signedOutAt === undefined ? device : null;
    const muted = await ctx.db.query("mutedCards").withIndex("by_user", (q) => q.eq("userId", user._id)).collect();
    return {
      userKey: user._id,
      subscribed: mine !== null,
      lastResult: mine?.lastResult ?? null,
      mutedCards: muted.map((row) => row.membershipId),
      hasLocation: await locationOf(ctx, user._id) !== null,
    };
  },
});

export const subscribe = mutation({
  args: { endpoint: v.string(), p256dh: v.string(), auth: v.string() },
  handler: async (ctx, { endpoint, p256dh, auth }) => {
    const user = await currentClient(ctx);
    if (!isPushServiceUrl(endpoint) || !arePushKeys(p256dh, auth)) {
      throw new ConvexError("Este navegador usa un servicio de avisos que no reconocemos.");
    }
    // A device belongs to whoever turned notifications on last, so a shared phone gets only theirs.
    const existing = await deviceAt(ctx, endpoint);
    if (existing?.userId === user._id) {
      await ctx.db.patch("pushSubscriptions", existing._id, { p256dh, auth, signedOutAt: undefined });
      return null;
    }
    if (existing) await ctx.db.delete("pushSubscriptions", existing._id);
    const devices = await ctx.db.query("pushSubscriptions").withIndex("by_user", (q) => q.eq("userId", user._id)).collect();
    for (const device of devices.slice(0, Math.max(0, devices.length - deviceLimit + 1))) {
      await ctx.db.delete("pushSubscriptions", device._id);
    }
    await ctx.db.insert("pushSubscriptions", { userId: user._id, endpoint, p256dh, auth });
    return null;
  },
});

export const unsubscribe = mutation({
  args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }) => {
    const user = await currentClient(ctx);
    const device = await deviceAt(ctx, endpoint);
    if (device?.userId === user._id) await ctx.db.delete("pushSubscriptions", device._id);
    return null;
  },
});

/**
 * Signing out: this device stops getting the customer's notifications, and is forgotten. Signing in
 * again registers it again. (It once stayed, to receive password reset codes; those now go by email.)
 */
export const markSignedOut = mutation({
  args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }) => {
    const user = await currentClient(ctx);
    const device = await deviceAt(ctx, endpoint);
    if (device?.userId === user._id) await ctx.db.delete("pushSubscriptions", device._id);
    return null;
  },
});

export const setCardMuted = mutation({
  args: { membershipId: v.id("memberships"), muted: v.boolean() },
  handler: async (ctx, { membershipId, muted }) => {
    const user = await currentClient(ctx);
    await ownCard(ctx, user._id, membershipId);
    const rows = await ctx.db.query("mutedCards")
      .withIndex("by_membership", (q) => q.eq("membershipId", membershipId))
      .collect();
    if (muted && rows.length === 0) await ctx.db.insert("mutedCards", { userId: user._id, membershipId });
    if (!muted) for (const row of rows) await ctx.db.delete("mutedCards", row._id);
    return null;
  },
});

/**
 * Sends the customer a notification on this device, so they can see that it arrives. With
 * notifications switched off, nothing is sent and the answer says why.
 */
export const sendTest = mutation({
  args: { endpoint: v.optional(v.string()), membershipId: v.optional(v.id("memberships")) },
  handler: async (ctx, { endpoint, membershipId }) => {
    const user = await currentClient(ctx);
    const membership = membershipId ? await ownCard(ctx, user._id, membershipId) : null;
    const device = endpoint ? await deviceAt(ctx, endpoint) : null;
    if (!device || device.userId !== user._id || device.signedOutAt !== undefined) {
      return { sent: false as const, reason: "off" as const };
    }
    if (membership && await isMuted(ctx, membership._id)) return { sent: false as const, reason: "muted" as const };
    if (device.lastTestAt !== undefined && Date.now() - device.lastTestAt < testWaitMs) {
      throw new ConvexError("Espera unos segundos antes de pedir otro aviso.");
    }

    let message = { title: "Maat", body: "Aviso de prueba: así te llegarán los avisos.", url: "/cuenta", tag: "maat-test" };
    if (membership) {
      const organization = await ctx.db.get("organizations", membership.organizationId);
      if (!organization || !isOrganizationActive(organization)) throw new ConvexError("Este negocio no está disponible.");
      const name = cardOf(organization).displayName;
      message = {
        title: name,
        body: `Aviso de prueba: así te llegarán los avisos de ${name}.`,
        url: `/cuenta?tarjeta=${membership._id}`,
        tag: `maat-test-${membership._id}`,
      };
    }

    await ctx.db.patch("pushSubscriptions", device._id, { lastTestAt: Date.now(), lastResult: undefined });
    await ctx.scheduler.runAfter(testDelayMs, internal.pushSender.deliver, {
      subscriptionId: device._id, membershipId: membership?._id, message, ttlSeconds: 300,
    });
    return { sent: true as const };
  },
});

/**
 * Updates the customer's last known location and sends any eligible proximity push notification
 * for businesses they follow whose radius they are currently inside.
 */
export const reportLocation = mutation({
  args: { lat: v.number(), lng: v.number() },
  handler: async (ctx, { lat, lng }) => {
    const user = await currentClient(ctx);
    if (!isValidCoordinates(lat, lng)) {
      throw new ConvexError("Ubicación no válida.");
    }
    const now = Date.now();
    const coords = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    const saved = await locationOf(ctx, user._id);
    if (saved) {
      const age = now - saved.updatedAt;
      // Too soon, or still in the same place: it was already saved and checked.
      if (age < locationReportGapMs || (age < locationRefreshMs && distanceMeters(saved, coords) < locationMoveMeters)) {
        return { checked: 0, triggered: [] as string[] };
      }
      await ctx.db.patch("customerLocations", saved._id, { ...coords, updatedAt: now });
    } else {
      await ctx.db.insert("customerLocations", { userId: user._id, ...coords, updatedAt: now });
    }

    if (!isWebPushConfigured()) {
      return { checked: 0, triggered: [] as string[] };
    }

    // Load active push devices and muted cards once outside the business loop.
    const activeDevices = (await ctx.db.query("pushSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .take(deviceLimit))
      .filter((device) => device.signedOutAt === undefined);
    if (activeDevices.length === 0) {
      return { checked: 0, triggered: [] as string[] };
    }
    const mutedIds = new Set(
      (await ctx.db.query("mutedCards").withIndex("by_user", (q) => q.eq("userId", user._id)).take(200))
        .map((row) => row.membershipId),
    );

    const memberships = await ctx.db.query("memberships")
      .withIndex("by_client_and_organization", (q) => q.eq("clientId", user._id))
      .take(200);
    const followed = memberships.filter((membership) => membership.leftAt === undefined);

    const candidates: {
      membership: Doc<"memberships">;
      organization: Doc<"organizations">;
      distance: number;
      cooldownDays: number;
      message: string;
    }[] = [];

    for (const membership of followed) {
      if (mutedIds.has(membership._id)) continue;
      const organization = await ctx.db.get("organizations", membership.organizationId);
      if (!organization || !isOrganizationActive(organization)) continue;
      if (!organization.location || !organization.proximityAlert?.enabled) continue;

      const { radiusMeters, cooldownDays, message } = organization.proximityAlert;
      if (!message.trim()) continue;
      const distance = distanceMeters(organization.location, coords);
      if (distance > radiusMeters) continue;

      candidates.push({ membership, organization, distance, cooldownDays, message });
    }

    // Closest business wins; cap to 1 proximity push per report plus a global cooldown across restaurants.
    candidates.sort((a, b) => a.distance - b.distance);
    const triggered: string[] = [];
    const logs = new Map<Id<"memberships">, Doc<"notificationLog">[]>();

    for (const candidate of candidates) {
      const log = await recentLog(ctx, candidate.membership._id);
      logs.set(candidate.membership._id, log);
      if (!dailyLimitsOff()) {
        const recentGlobal = log.find(
          (entry) => entry.proximity === true && entry.accepted !== false && now - entry._creationTime < globalProximityCooldownMs,
        );
        if (recentGlobal) {
          return { checked: followed.length, triggered };
        }
      }
    }

    for (const candidate of candidates) {
      const log = logs.get(candidate.membership._id) ?? [];
      if (!dailyLimitsOff()) {
        const recentProximity = log.find(
          (entry) =>
            entry.proximity === true &&
            entry.accepted !== false &&
            now - entry._creationTime < candidate.cooldownDays * dayMs,
        );
        if (recentProximity) continue;
      }

      const card = cardOf(candidate.organization);
      const progress = cardProgress(card, candidate.membership.stamps, candidate.membership.redeemedPrizes);
      const sent = await sendToCard(
        ctx,
        candidate.membership,
        {
          title: card.displayName,
          body: renderMessage(candidate.message, messageValues("nearby", progress, user.name, card.displayName)),
        },
        { proximity: true },
        log,
        activeDevices,
      );
      if (sent) {
        triggered.push(card.displayName);
        if (!dailyLimitsOff()) break;
      }
    }

    return { checked: followed.length, triggered };
  },
});

/** Stops sharing the customer's location and deletes their last stored coordinates. */
export const clearLocation = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await currentClient(ctx);
    const saved = await locationOf(ctx, user._id);
    if (saved) await ctx.db.delete("customerLocations", saved._id);
    if (user.lastLocation !== undefined) {
      await ctx.db.patch("users", user._id, { lastLocation: undefined });
    }
    return null;
  },
});
