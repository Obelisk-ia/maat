import { Email } from "@convex-dev/auth/providers/Email";
import { Password } from "@convex-dev/auth/providers/Password";
import { convexAuth } from "@convex-dev/auth/server";
import { ConvexError, type Value } from "convex/values";
import { maximumPasswordLength, minimumPasswordLength } from "../lib/registration";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

/** An 8-digit code. Convex Auth allows 10 wrong ones an hour, so guessing one isn't practical. */
function eightDigitCode() {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(10_000_000 + (bytes[0] % 90_000_000));
}

/**
 * Emails a code through Resend, from AUTH_EMAIL_FROM: an address on the domain verified in Resend.
 * Phones and Mac offer to fill the code in from Mail because the field asks for a one-time code
 * and the subject and text call it a code.
 *
 *   npx convex env set AUTH_RESEND_KEY re_...
 *   npx convex env set AUTH_EMAIL_FROM "Maat <maat@donotreply.maat.cards>"
 */
async function sendCode(ctx: unknown, address: string, code: string, purpose: { subject: string; lead: string; ignore: string }) {
  const apiKey = process.env.AUTH_RESEND_KEY;
  const from = process.env.AUTH_EMAIL_FROM;
  if (!apiKey || !from) throw new ConvexError("El envío de correos no está configurado. Avísale al administrador.");
  const email = address.trim().toLowerCase();
  // Sending costs and lands in someone's inbox, so each address gets only a few a day. Convex Auth
  // hands the action's context to the provider; see convex/account.ts:noteAuthEmail.
  const runner = ctx as { runMutation?: (fn: typeof internal.account.noteAuthEmail, args: { email: string }) => Promise<null> };
  if (!runner?.runMutation) throw new ConvexError("No pudimos enviar el correo. Intenta de nuevo.");
  await runner.runMutation(internal.account.noteAuthEmail, { email });

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [email],
      subject: `${purpose.subject} en Maat: tu código es ${code}`,
      html: `<p>${purpose.lead}</p><p>Tu código es:</p><p style="font-size:28px;font-weight:800;letter-spacing:4px;">${code}</p><p>Vence en 15 minutos. ${purpose.ignore}</p>`,
      text: `${purpose.lead}\n\nTu código es: ${code}\n\nVence en 15 minutos. ${purpose.ignore}`,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    console.warn(`Resend answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
    throw new ConvexError("No pudimos enviar el correo. Intenta de nuevo.");
  }
}

/** Resets a password. It can also be reset with an admin or owner code or the recovery kit (convex/account.ts). */
const PasswordResetEmail = Email({
  id: "password-reset",
  maxAge: 60 * 15,
  generateVerificationToken: async () => eightDigitCode(),
  async sendVerificationRequest({ identifier, token }, ctx?: unknown) {
    await sendCode(ctx, identifier, token, {
      subject: "Cambiar tu contraseña",
      lead: "Recibimos una solicitud para cambiar tu contraseña en Maat.",
      ignore: "Si no lo pediste, ignora este correo: tu contraseña no cambia.",
    });
  },
});

/**
 * Confirms the email of a new owner or staff account before its first sign-in, so the address can be
 * trusted to reset the password. Customers skip it (see profile below). Accounts from before this were
 * marked confirmed (migrations:markExistingEmailsVerified).
 */
const ConfirmEmail = Email({
  id: "confirm-email",
  maxAge: 60 * 15,
  generateVerificationToken: async () => eightDigitCode(),
  async sendVerificationRequest({ identifier, token }, ctx?: unknown) {
    await sendCode(ctx, identifier, token, {
      subject: "Confirmar tu correo",
      lead: "Escribe este código en Maat para confirmar tu correo y entrar a tu cuenta.",
      ignore: "Si no creaste una cuenta en Maat, ignora este correo.",
    });
  },
});

const BasePassword = Password({
  reset: PasswordResetEmail,
  verify: ConfirmEmail,
  profile(params): Record<string, Value> & { email: string } {
    const email = text(params.email).trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ConvexError("Escribe un correo electrónico válido.");
    }
    if (params.flow !== "signUp") return { email };
    const role = text(params.role);
    // Sign-up without explicit acceptance of the terms is never allowed.
    if (params.termsAccepted !== true && text(params.termsAccepted) !== "true") {
      throw new ConvexError("Debes aceptar los términos y condiciones para crear la cuenta.");
    }
    return {
      email,
      termsAccepted: true,
      // Customers sign up at the counter and go straight in: their account starts out "confirmed",
      // so Convex Auth doesn't ask for a code. Owners and staff confirm, since their accounts run a
      // business. A customer's email is still how they reset the password: someone with another
      // person's address only makes an account that person can take over with a reset.
      ...(role === "client" ? { emailVerified: true } : {}),
      name: text(params.name),
      role,
      businessName: text(params.businessName),
      inviteCode: text(params.inviteCode),
      phone: text(params.phone),
    };
  },
  validatePasswordRequirements(password) {
    if (typeof password !== "string" || password.length < minimumPasswordLength ||
        password.length > maximumPasswordLength) {
      throw new ConvexError(`Usa entre ${minimumPasswordLength} y ${maximumPasswordLength} caracteres para la contraseña.`);
    }
  },
});

const HardenedPassword: typeof BasePassword = {
  ...BasePassword,
  async authorize(params, ctx) {
    const flow = text(params.flow);
    const email = text(params.email).trim().toLowerCase();
    if (flow === "signUp" && email) {
      // Stock Password's signUp calls createAccount, which verifies an existing account's password
      // without rate-limiting and signs the caller in if it matches. Block existing emails up front.
      const existing = await ctx.runQuery(internal.account.passwordAccountState, { email });
      if (existing.exists) {
        throw new ConvexError("Ese correo ya tiene una cuenta. Inicia sesión.");
      }
    }
    if (flow === "email-verification") {
      // Only unverified accounts may trigger or complete email-verification (prevents OTP login,
      // reset-code overwrites, and daily email quota exhaustion on already-verified accounts).
      if (!email) throw new ConvexError("Escribe un correo electrónico válido.");
      const existing = await ctx.runQuery(internal.account.passwordAccountState, { email });
      if (!existing.exists || existing.emailVerified) {
        throw new ConvexError("No pudimos confirmar este correo. Inicia sesión o revisa tu correo.");
      }
    }
    return await BasePassword.authorize(params, ctx);
  },
};

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [HardenedPassword],
  callbacks: {
    async createOrUpdateUser(ctx, { existingUserId, profile }): Promise<Id<"users">> {
      if (existingUserId) return existingUserId;
      // Password.profile never emits an `account` property, so this branch is only reachable
      // from internal server code (convex/admin.ts:createAdmin) calling createAccount directly.
      const account = profile.account;
      if (account && typeof account === "object" && "role" in account && account.role === "admin") {
        return await ctx.runMutation(internal.users.createAdminUser, {
          email: text(profile.email),
          name: text(profile.name),
        });
      }
      return await ctx.runMutation(internal.users.createUser, {
        email: text(profile.email),
        name: text(profile.name),
        role: text(profile.role),
        businessName: text(profile.businessName),
        inviteCode: text(profile.inviteCode),
        phone: text(profile.phone),
        termsAccepted: profile.termsAccepted === true,
      });
    },
  },
});
