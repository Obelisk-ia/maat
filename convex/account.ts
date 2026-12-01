import {
  getAuthSessionId, getAuthUserId, invalidateSessions, modifyAccountCredentials, retrieveAccount,
} from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { maximumPasswordLength, minimumPasswordLength, normalizePhone } from "../lib/registration";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalMutation, internalQuery, mutation, query, type MutationCtx } from "./_generated/server";
import { currentClient } from "./clients/currentClient";

export const RESET_CODE_TTL_MS = 15 * 60_000;
const DAY_MS = 24 * 3_600_000;
const MAX_RESET_ATTEMPTS = 5;
// Wrong codes of any kind, per account, before code resets pause for an hour. Covers the recovery kit's
// codes too, which aren't tied to a request and would otherwise allow unlimited guesses.
const MAX_FAILED_RESETS = 10;
const FAILED_RESET_WINDOW_MS = 60 * 60_000;
const RECOVERY_CODE_COUNT = 6;
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function normalizeRecoveryCode(raw: string) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export async function sha256Hex(input: string) {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function generateSixDigitCode() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

function generateBackupCode() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let raw = "";
  for (const byte of bytes) {
    raw += RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

/** Shared helper for admin and owner->staff code issuance. Stores only a SHA-256 hash. */
export async function createResetCodeForUser(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    source: "admin" | "owner";
    issuedBy?: Id<"users">;
  },
) {
  const now = Date.now();
  const existing = await ctx.db.query("passwordResetCodes")
    .withIndex("by_user", (q) => q.eq("userId", args.userId))
    .collect();
  for (const row of existing) {
    // Kept for a day after they expire, then they go.
    if (row.expiresAt < now - DAY_MS) {
      await ctx.db.delete("passwordResetCodes", row._id);
    } else if (row.source === args.source && row.usedAt === undefined) {
      await ctx.db.patch("passwordResetCodes", row._id, { usedAt: now });
    }
  }
  const code = generateSixDigitCode();
  const codeHash = await sha256Hex(normalizeRecoveryCode(code));
  const expiresAt = now + RESET_CODE_TTL_MS;
  await ctx.db.insert("passwordResetCodes", {
    userId: args.userId,
    codeHash,
    source: args.source,
    ...(args.issuedBy ? { issuedBy: args.issuedBy } : {}),
    expiresAt,
    attempts: 0,
  });
  return { code, expiresAt };
}

// Codes emailed to one address in a day: to confirm it and to reset its password.
const AUTH_EMAILS_PER_DAY = 8;
const AUTH_EMAIL_COOLDOWN_MS = 45_000;

export const passwordAccountState = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const account = await ctx.db.query("authAccounts")
      .withIndex("providerAndAccountId", (q) => q.eq("provider", "password").eq("providerAccountId", email))
      .unique();
    if (account) {
      return { exists: true, emailVerified: Boolean(account.emailVerified) };
    }
    const user = await ctx.db.query("users").withIndex("email", (q) => q.eq("email", email)).first();
    return { exists: user !== null, emailVerified: false };
  },
});

/** Records a code email before it's sent, refusing it past the cooldown or daily limit. */
export const noteAuthEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const now = Date.now();
    const sent = await ctx.db.query("resetEmails").withIndex("by_email", (q) => q.eq("email", email)).collect();
    for (const row of sent) if (now - row._creationTime >= DAY_MS) await ctx.db.delete("resetEmails", row._id);
    const recent = sent.filter((row) => now - row._creationTime < DAY_MS);
    if (recent.some((row) => now - row._creationTime < AUTH_EMAIL_COOLDOWN_MS)) {
      throw new ConvexError("Espera un minuto antes de pedir otro código.");
    }
    if (recent.length >= AUTH_EMAILS_PER_DAY) {
      throw new ConvexError("Ya te enviamos varios códigos hoy. Usa el último que te llegó o intenta mañana.");
    }
    await ctx.db.insert("resetEmails", { email });
    return null;
  },
});

export const clearPasswordRateLimit = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const account = await ctx.db.query("authAccounts")
      .withIndex("providerAndAccountId", (q) => q.eq("provider", "password").eq("providerAccountId", email))
      .unique();
    if (!account) return null;
    const limit = await ctx.db.query("authRateLimits")
      .withIndex("identifier", (q) => q.eq("identifier", account._id))
      .unique();
    if (limit) await ctx.db.delete("authRateLimits", limit._id);
    return null;
  },
});

export const viewerEmail = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get("users", userId);
    return user ? user.email : null;
  },
});

/** Lets any signed-in user (client, staff, owner, or admin) change their password. */
export const changePassword = action({
  args: {
    currentPassword: v.string(),
    newPassword: v.string(),
  },
  handler: async (ctx, { currentPassword, newPassword }): Promise<null> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError("Inicia sesión para cambiar tu contraseña.");
    }
    if (!currentPassword) {
      throw new ConvexError("Escribe tu contraseña actual.");
    }
    if (newPassword.length < minimumPasswordLength || newPassword.length > maximumPasswordLength) {
      throw new ConvexError(`Usa entre ${minimumPasswordLength} y ${maximumPasswordLength} caracteres para la nueva contraseña.`);
    }
    if (newPassword === currentPassword) {
      throw new ConvexError("La nueva contraseña debe ser diferente a la actual.");
    }

    const email = await ctx.runQuery(internal.account.viewerEmail, { userId });
    if (!email) {
      throw new ConvexError("No encontramos tu cuenta.");
    }

    try {
      const verified = await retrieveAccount(ctx, {
        provider: "password",
        account: { id: email, secret: currentPassword },
      });
      if (!verified) {
        throw new ConvexError("Tu contraseña actual es incorrecta.");
      }
    } catch (error) {
      if (error instanceof ConvexError) throw error;
      if (error instanceof Error && /TooManyFailedAttempts/i.test(error.message)) {
        throw new ConvexError("Demasiados intentos. Intenta más tarde.");
      }
      throw new ConvexError("Tu contraseña actual es incorrecta.");
    }

    await modifyAccountCredentials(ctx, {
      provider: "password",
      account: { id: email, secret: newPassword },
    });

    const sessionId = await getAuthSessionId(ctx);
    await invalidateSessions(ctx, {
      userId,
      except: sessionId ? [sessionId] : [],
    });

    return null;
  },
});

/** Lets a signed-in client update their phone number (unique across all clients). */
export const updateClientPhone = mutation({
  args: { phone: v.string() },
  handler: async (ctx, { phone: rawPhone }) => {
    const user = await currentClient(ctx);
    const phone = normalizePhone(rawPhone);
    if (!phone) {
      throw new ConvexError("Escribe un número válido de 10 dígitos o incluye el prefijo internacional.");
    }
    if (user.account.role === "client" && user.account.phone === phone) {
      return { phone };
    }
    const existing = await ctx.db.query("users")
      .withIndex("by_client_phone", (q) => q.eq("account.phone", phone))
      .first();
    if (existing && existing._id !== user._id) {
      throw new ConvexError("Ese número de celular ya está registrado en otra cuenta.");
    }
    await ctx.db.patch("users", user._id, {
      account: { role: "client", phone },
    });
    return { phone };
  },
});

/** How many unused backup recovery codes the signed-in user has left. */
export const recoveryCodeStatus = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const rows = await ctx.db.query("recoveryCodes")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const remaining = rows.filter((row) => row.usedAt === undefined).length;
    return { remaining, total: rows.length };
  },
});

/** Generates 6 fresh single-use backup recovery codes and returns them once for PDF download. */
export const generateRecoveryCodes = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Inicia sesión para generar tus códigos de respaldo.");
    const user = await ctx.db.get("users", userId);
    if (!user) throw new ConvexError("No encontramos tu cuenta.");

    const existing = await ctx.db.query("recoveryCodes")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const row of existing) {
      await ctx.db.delete("recoveryCodes", row._id);
    }

    const codes: string[] = [];
    for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
      const code = generateBackupCode();
      codes.push(code);
      await ctx.db.insert("recoveryCodes", {
        userId,
        codeHash: await sha256Hex(normalizeRecoveryCode(code)),
      });
    }

    return {
      codes,
      name: user.name,
      email: user.email,
      role: user.account.role,
      generatedAt: Date.now(),
    };
  },
});

export const consumeResetCode = internalMutation({
  args: { email: v.string(), codeHash: v.string() },
  handler: async (ctx, { email, codeHash }): Promise<{ ok: true; userId: Id<"users"> } | { ok: false; locked?: true }> => {
    const user = await ctx.db.query("users").withIndex("email", (q) => q.eq("email", email)).first();
    if (!user) return { ok: false };
    // Ensure the password credentials account exists before consuming any single-use code.
    const passwordAccount = await ctx.db.query("authAccounts")
      .withIndex("providerAndAccountId", (q) => q.eq("provider", "password").eq("providerAccountId", email))
      .unique();
    if (!passwordAccount) return { ok: false };
    const now = Date.now();
    const failures = await ctx.db.query("passwordResetFailures")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .unique();
    const recentFailures = failures && now - failures.since < FAILED_RESET_WINDOW_MS ? failures.count : 0;
    if (recentFailures >= MAX_FAILED_RESETS) return { ok: false, locked: true };
    const succeed = async () => {
      if (failures) await ctx.db.delete("passwordResetFailures", failures._id);
      return { ok: true as const, userId: user._id };
    };

    // 1. Check active short-lived reset codes (push, admin, owner->staff).
    const resetRows = await ctx.db.query("passwordResetCodes")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .collect();
    const activeResetRows = resetRows.filter(
      (row) => row.usedAt === undefined && row.expiresAt > now && row.attempts < MAX_RESET_ATTEMPTS,
    );
    const matchedReset = activeResetRows.find((row) => row.codeHash === codeHash);
    if (matchedReset) {
      await ctx.db.patch("passwordResetCodes", matchedReset._id, { usedAt: now });
      return await succeed();
    }

    // 2. Check unused backup recovery codes (from the user's recovery PDF).
    const backupRows = await ctx.db.query("recoveryCodes")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .collect();
    const matchedBackup = backupRows.find((row) => row.usedAt === undefined && row.codeHash === codeHash);
    if (matchedBackup) {
      await ctx.db.patch("recoveryCodes", matchedBackup._id, { usedAt: now });
      return await succeed();
    }

    // Failed attempt: increment attempt counter on active short-lived reset codes to prevent brute force.
    for (const row of activeResetRows) {
      await ctx.db.patch("passwordResetCodes", row._id, { attempts: row.attempts + 1 });
    }
    if (failures && recentFailures > 0) {
      await ctx.db.patch("passwordResetFailures", failures._id, { count: recentFailures + 1 });
    } else if (failures) {
      await ctx.db.patch("passwordResetFailures", failures._id, { count: 1, since: now });
    } else {
      await ctx.db.insert("passwordResetFailures", { userId: user._id, count: 1, since: now });
    }
    return { ok: false };
  },
});

/**
 * Resets a user's password using ANY valid code:
 * - A 6-digit Push notification OTP
 * - A 6-digit Admin or Owner-issued one-time code
 * - An 8-character Backup recovery code from their recovery PDF
 */
export const resetPasswordWithCode = action({
  args: {
    email: v.string(),
    code: v.string(),
    newPassword: v.string(),
  },
  handler: async (ctx, { email: rawEmail, code: rawCode, newPassword }): Promise<{ ok: true }> => {
    const email = rawEmail.trim().toLowerCase();
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ConvexError("Escribe un correo electrónico válido.");
    }
    const normalized = normalizeRecoveryCode(rawCode);
    if (normalized.length < 6 || normalized.length > 12) {
      throw new ConvexError("Escribe un código de recuperación válido.");
    }
    if (newPassword.length < minimumPasswordLength || newPassword.length > maximumPasswordLength) {
      throw new ConvexError(`Usa entre ${minimumPasswordLength} y ${maximumPasswordLength} caracteres para la nueva contraseña.`);
    }

    const codeHash = await sha256Hex(normalized);
    const result = await ctx.runMutation(internal.account.consumeResetCode, { email, codeHash });
    if (!result.ok) {
      // Same error for unknown emails, wrong/expired codes, and temporary lockouts so emails aren't enumerable.
      throw new ConvexError("El código es incorrecto, ya fue usado, venció o excediste los intentos.");
    }

    await modifyAccountCredentials(ctx, {
      provider: "password",
      account: { id: email, secret: newPassword },
    });
    await ctx.runMutation(internal.account.clearPasswordRateLimit, { email });
    await invalidateSessions(ctx, { userId: result.userId });
    return { ok: true };
  },
});
