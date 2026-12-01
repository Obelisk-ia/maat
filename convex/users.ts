import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mediaUrl } from "../lib/media-url";
import { withPrizeIds } from "../lib/prizes";
import { normalizePhone } from "../lib/registration";
import { TERMS_VERSION } from "../lib/terms";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, query } from "./_generated/server";
import { findByInviteCode, formatInviteCode, generateInviteCode, isOrganizationActive } from "./organizations";

export const createAdminUser = internalMutation({
  args: {
    email: v.string(),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const name = args.name.trim();
    if (name.length < 2 || name.length > 100) {
      throw new ConvexError("Escribe un nombre de 2 a 100 caracteres.");
    }
    const existing = await ctx.db.query("users").withIndex("email", (q) => q.eq("email", args.email)).first();
    if (existing) {
      throw new ConvexError("Ese correo ya tiene una cuenta.");
    }
    return await ctx.db.insert("users", {
      name,
      email: args.email,
      account: { role: "admin" },
    });
  },
});

export const createUser = internalMutation({
  args: {
    email: v.string(),
    name: v.string(),
    role: v.string(),
    businessName: v.optional(v.string()),
    inviteCode: v.optional(v.string()),
    phone: v.optional(v.string()),
    termsAccepted: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    if (!args.termsAccepted) {
      throw new ConvexError("Debes aceptar los términos y condiciones para crear la cuenta.");
    }
    const name = args.name.trim();
    if (name.length < 2 || name.length > 100) {
      throw new ConvexError("Escribe un nombre de 2 a 100 caracteres.");
    }

    let account: Doc<"users">["account"];
    switch (args.role) {
      case "owner": {
        const businessName = args.businessName?.trim() ?? "";
        if (businessName.length < 2 || businessName.length > 100) {
          throw new ConvexError("Escribe un nombre de negocio de 2 a 100 caracteres.");
        }
        const organizationId = await ctx.db.insert("organizations", {
          name: businessName,
          inviteCode: await generateInviteCode(ctx),
          active: false,
        });
        account = { role: "owner", organizationId };
        break;
      }
      case "staff": {
        const inviteCode = formatInviteCode(args.inviteCode ?? "");
        const organization = inviteCode && await findByInviteCode(ctx, inviteCode);
        if (!organization) throw new ConvexError("El código de invitación no es válido.");
        if (!isOrganizationActive(organization)) {
          throw new ConvexError("Este negocio todavía no está activo. Pídele al dueño que espere su activación.");
        }
        account = { role: "staff", organizationId: organization._id };
        break;
      }
      case "client": {
        const phone = normalizePhone(args.phone ?? "");
        if (!phone) throw new ConvexError("Escribe un número de celular válido.");
        // Staff register visits by phone number, so each number belongs to one customer.
        if (await ctx.db.query("users").withIndex("by_client_phone", (q) => q.eq("account.phone", phone)).first()) {
          throw new ConvexError("Ese número de celular ya tiene una cuenta. Inicia sesión.");
        }
        account = { role: "client", phone };
        break;
      }
      default:
        throw new ConvexError("Selecciona un tipo de cuenta.");
    }

    return await ctx.db.insert("users", {
      name,
      email: args.email,
      account,
      termsAcceptedAt: Date.now(),
      termsAcceptedVersion: TERMS_VERSION,
    });
  },
});

export const viewer = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get("users", userId);
    if (!user) return null;

    const { name, email, account } = user;
    if (account.role === "admin") {
      return { name, email, role: account.role };
    }
    if (account.role === "client") {
      return { name, email, role: account.role, phone: account.phone };
    }

    const organization = await ctx.db.get("organizations", account.organizationId);
    if (!organization) throw new ConvexError("No se encontró el negocio de tu cuenta.");
    const active = isOrganizationActive(organization);
    if (account.role === "staff") {
      return { name, email, role: account.role, businessName: organization.name, active };
    }
    return {
      name, email, role: account.role, businessName: organization.name,
      active,
      organizationId: organization._id,
      inviteCode: active ? organization.inviteCode : "",
      card: organization.card ? withPrizeIds(organization.card.details) : null,
      logoUrl: mediaUrl(organization.card?.logoId),
      backgroundUrl: mediaUrl(organization.card?.backgroundId),
      stampLogoUrl: mediaUrl(organization.card?.stampLogoId),
      coverUrl: mediaUrl(organization.card?.coverId),
    };
  },
});
