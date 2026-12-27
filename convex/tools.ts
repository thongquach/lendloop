import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { fail, firstName, requireUser } from "./lib/auth";
import { assertDay, toDay } from "./lib/dates";
import { setStatus } from "./loans";
import { category, condition } from "./schema";

const MAX_LISTINGS = 50;
const PAGE = 200;

const fields = { name: v.string(), category, condition, description: v.string() };

function clean<T extends { name: string; description: string }>(input: T): T {
  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < 2 || name.length > 80) fail("The name must be 2 to 80 characters.");
  if (description.length > 500) fail("The description can be at most 500 characters.");
  return { ...input, name, description };
}

async function getListed(ctx: QueryCtx, toolId: Id<"tools">): Promise<Doc<"tools">> {
  const tool = await ctx.db.get(toolId);
  return tool?.isListed ? tool : fail("This tool is no longer listed.");
}

async function activeLoans(ctx: QueryCtx, toolId: Id<"tools">) {
  return await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .take(PAGE);
}

/** Overdue loans count too: they stay approved until the owner marks them returned. */
function isOnLoan(approvedLoans: Doc<"loans">[], today: string) {
  return approvedLoans.some((l) => l.startDate <= today);
}

/** Pending requests can no longer be approved, so they are declined and the borrowers are told. */
async function unlist(ctx: MutationCtx, toolId: Id<"tools">) {
  await ctx.db.patch(toolId, { isListed: false });
  const pending = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
    .collect();
  for (const loan of pending) await setStatus(ctx, loan, "pending", "declined");
}

/**
 * The only query that works signed out. Returns no ids and nothing about owners.
 * Leaves out tools that are on loan today, by UTC date.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_listed", (q) => q.eq("isListed", true))
      .order("desc")
      .take(PAGE);
    const today = toDay(Date.now());
    const loans = await Promise.all(tools.map((t) => activeLoans(ctx, t._id)));
    return tools
      .filter((_, i) => !isOnLoan(loans[i], today))
      .slice(0, 60)
      .map((t) => ({ name: t.name, category: t.category }));
  },
});

export const list = query({
  args: { category: v.optional(category), today: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    assertDay(args.today);
    const { category } = args;
    const tools = await (
      category
        ? ctx.db
            .query("tools")
            .withIndex("by_listed_category", (q) => q.eq("isListed", true).eq("category", category))
        : ctx.db.query("tools").withIndex("by_listed", (q) => q.eq("isListed", true))
    )
      .order("desc")
      .take(PAGE);

    return await Promise.all(
      tools.map(async (tool) => {
        const [owner, loans] = await Promise.all([
          ctx.db.get(tool.ownerId),
          activeLoans(ctx, tool._id),
        ]);
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          ownerName: firstName(owner?.name ?? ""),
          ownerIsTrusted: owner?.isTrustedLender ?? false,
          isMine: tool.ownerId === user._id,
          isAvailable: !isOnLoan(loans, args.today),
          bookedPeriods: loans
            .map((l) => ({ startDate: l.startDate, endDate: l.endDate }))
            .sort((a, b) => a.startDate.localeCompare(b.startDate)),
        };
      }),
    );
  },
});

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id).eq("isListed", true))
      .order("desc")
      .take(MAX_LISTINGS);
    return tools.map(({ _id, name, category, condition, description }) => ({
      _id,
      name,
      category,
      condition,
      description,
    }));
  },
});

export const create = mutation({
  args: fields,
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const mine = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id).eq("isListed", true))
      .take(MAX_LISTINGS);
    if (mine.length >= MAX_LISTINGS) fail(`You can list at most ${MAX_LISTINGS} tools.`);
    return await ctx.db.insert("tools", { ...clean(args), ownerId: user._id, isListed: true });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...fields },
  handler: async (ctx, { toolId, ...input }) => {
    const user = await requireUser(ctx);
    const tool = await getListed(ctx, toolId);
    if (tool.ownerId !== user._id) fail("You can only edit your own listings.");
    await ctx.db.patch(toolId, clean(input));
    return null;
  },
});

/** Admins can remove any listing, even one on loan: the loan stays open until it is returned. */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const user = await requireUser(ctx);
    const tool = await getListed(ctx, toolId);
    const isAdmin = user.role === "admin";
    if (tool.ownerId !== user._id && !isAdmin) fail("You can only delete your own listings.");
    if (!isAdmin && (await activeLoans(ctx, toolId)).length > 0) {
      fail("This tool has an approved loan. Mark it as returned first.");
    }
    await unlist(ctx, toolId);
    return null;
  },
});
