"use node";

import { v } from "convex/values";
import webpush from "web-push";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";

const MAX_ATTEMPTS = 3;

function retryDelayMs(attempt: number, retryAfterHeader: string | null) {
  const parsedSeconds = retryAfterHeader ? Number(retryAfterHeader) : Number.NaN;
  if (Number.isFinite(parsedSeconds) && parsedSeconds > 0) {
    return Math.min(5_000, Math.round(parsedSeconds * 1000));
  }
  return Math.min(4_000, 600 * 2 ** attempt);
}

/** Sends one notification to one device through its push service. */
export const deliver = internalAction({
  args: {
    subscriptionId: v.id("pushSubscriptions"),
    // The card it's about, if any: nothing is sent once its notifications are off.
    membershipId: v.optional(v.id("memberships")),
    // The record of a reminder or message, to note whether it got out.
    logId: v.optional(v.id("notificationLog")),
    message: v.object({ title: v.string(), body: v.string(), url: v.string(), tag: v.string() }),
    // How long the push service keeps trying while the phone is off or offline.
    ttlSeconds: v.number(),
  },
  handler: async (ctx, { subscriptionId, membershipId, logId, message, ttlSeconds }): Promise<null> => {
    const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = process.env;
    const lookup = await ctx.runQuery(internal.notifications.device, { subscriptionId, membershipId });
    if (lookup.status !== "ok") {
      // Switched off, signed out, unfollowed, or business deactivated while waiting.
      if (logId) {
        await ctx.runMutation(internal.notifications.recordResult, {
          subscriptionId, logId, ok: false, skipped: true,
        });
      }
      return null;
    }
    const { device } = lookup;

    let status: number | undefined;
    try {
      if (!publicKey || !privateKey || !subject) throw new Error("Web push keys are not set");
      const request = webpush.generateRequestDetails(
        { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
        JSON.stringify(message),
        { vapidDetails: { subject, publicKey, privateKey }, TTL: ttlSeconds },
      );
      const headers = Object.fromEntries(Object.entries(request.headers)
        .filter(([name]) => name.toLowerCase() !== "content-length")
        .map(([name, value]) => [name, String(value)]));
      const body = new Uint8Array(request.body!);

      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        try {
          const response = await fetch(request.endpoint, {
            method: request.method,
            headers,
            body,
            // A push service never redirects, and following one could reach another address.
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
          });
          status = response.status;
          if (response.ok) break;
          const retryable = status === 429 || status === 503 || status === 502;
          if (retryable && attempt + 1 < MAX_ATTEMPTS) {
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs(attempt, response.headers.get("retry-after"))));
            continue;
          }
          console.warn(`Push service answered ${status}: ${(await response.text()).slice(0, 200)}`);
          break;
        } catch (fetchError) {
          status = undefined;
          if (attempt + 1 < MAX_ATTEMPTS) {
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs(attempt, null)));
            continue;
          }
          throw fetchError;
        }
      }
    } catch (error) {
      console.warn("Notification not sent:", error instanceof Error ? error.message : error);
    }
    await ctx.runMutation(internal.notifications.recordResult, {
      subscriptionId, logId, status, ok: status !== undefined && status >= 200 && status < 300,
    });
    return null;
  },
});
