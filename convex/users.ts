import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { fail, getCurrentUser, requireAdmin } from "./lib/auth";

export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return {
      _id: user._id,
      name: user.name,
      role: user.role,
      isTrustedLender: user.isTrustedLender,
    };
  },
});

/** Creates or refreshes the caller's profile. Role and trust never come from the client or token. */
export const ensure = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = (await ctx.auth.getUserIdentity()) ?? fail("Please sign in first.");
    const email =
      identity.email ||
      fail("Your sign-in has no email address, so loan updates could not reach you.");
    const profile = { name: identity.name?.trim() || "Neighbor", email };
    const existing = await getCurrentUser(ctx);
    if (!existing) {
      await ctx.db.insert("users", {
        ...profile,
        tokenIdentifier: identity.tokenIdentifier,
        role: "user",
        isTrustedLender: false,
      });
    } else if (existing.name !== profile.name || existing.email !== profile.email) {
      await ctx.db.patch(existing._id, profile);
    }
    return null;
  },
});

export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").order("desc").take(200);
    return users.map((u) => ({
      _id: u._id,
      name: u.name,
      email: u.email,
      role: u.role,
      isTrustedLender: u.isTrustedLender,
    }));
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), isTrustedLender: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get(args.userId))) fail("User not found.");
    await ctx.db.patch(args.userId, { isTrustedLender: args.isTrustedLender });
    return null;
  },
});

/** Internal on purpose: only someone with deployment access can grant the admin role. */
export const setRole = internalMutation({
  args: { email: v.string(), role: v.union(v.literal("user"), v.literal("admin")) },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .unique();
    if (!user) return fail("No user with this email. They must sign in once first.");
    await ctx.db.patch(user._id, { role: args.role });
    return null;
  },
});
