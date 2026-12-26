import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { fail, firstName, requireAdmin, requireUser } from "./lib/auth";
import { assertLoanDates, isPast, toDay } from "./lib/dates";
import { queueStatusNotification } from "./notifications";

const PAGE = 200;
const MAX_PENDING = 20;

type Period = { startDate: string; endDate: string };

/** A tool that is overdue is still out, so it blocks every later period too. */
function conflicts(approved: Period, wanted: Period, today: string): boolean {
  const isOverdue = approved.endDate < today;
  return (
    approved.startDate <= wanted.endDate && (isOverdue || approved.endDate >= wanted.startDate)
  );
}

async function assertFree(ctx: QueryCtx, toolId: Id<"tools">, wanted: Period) {
  const today = toDay(Date.now());
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  const conflict = approved.find((loan) => conflicts(loan, wanted, today));
  if (!conflict) return;
  if (conflict.endDate < today) fail("This tool is overdue and has not been returned yet.");
  fail("This tool is already booked for those dates.");
}

async function getLoan(ctx: QueryCtx, loanId: Id<"loans">): Promise<Doc<"loans">> {
  return (await ctx.db.get(loanId)) ?? fail("Request not found.");
}

async function getOwnersLoan(ctx: MutationCtx, loanId: Id<"loans">): Promise<Doc<"loans">> {
  const user = await requireUser(ctx);
  const loan = await getLoan(ctx, loanId);
  if (loan.ownerId !== user._id) fail("Only the tool's owner can do this.");
  return loan;
}

export async function setStatus(
  ctx: MutationCtx,
  loan: Doc<"loans">,
  from: Doc<"loans">["status"],
  to: Doc<"loans">["status"],
) {
  if (loan.status !== from) fail(`This request is already ${loan.status}.`);
  await ctx.db.patch(loan._id, { status: to });
  await queueStatusNotification(ctx, { ...loan, status: to });
}

async function present(ctx: QueryCtx, loan: Doc<"loans">, counterpartId: Id<"users">) {
  const [counterpart, notifications] = await Promise.all([
    ctx.db.get(counterpartId),
    ctx.db
      .query("notifications")
      .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
      .order("desc")
      .take(5),
  ]);
  return {
    _id: loan._id,
    toolName: loan.toolName,
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    counterpartName: firstName(counterpart?.name ?? ""),
    activity: notifications.map((n) => ({
      _id: n._id,
      kind: n.kind,
      loanStatus: n.loanStatus,
      status: n.status,
      at: n.updatedAt,
    })),
  };
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const tool = await ctx.db.get(args.toolId);
    if (!tool?.isListed) return fail("This tool is no longer listed.");
    if (tool.ownerId === user._id) fail("You cannot borrow your own tool.");
    assertLoanDates(args.startDate, args.endDate, Date.now());
    await assertFree(ctx, tool._id, args);

    const pending = await ctx.db
      .query("loans")
      .withIndex("by_borrower_status", (q) => q.eq("borrowerId", user._id).eq("status", "pending"))
      .take(MAX_PENDING);
    if (pending.some((l) => l.toolId === tool._id)) {
      fail("You already have a pending request for this tool.");
    }
    if (pending.length >= MAX_PENDING)
      fail(`You can have at most ${MAX_PENDING} pending requests.`);

    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      toolName: tool.name,
      ownerId: tool.ownerId,
      borrowerId: user._id,
      startDate: args.startDate,
      endDate: args.endDate,
      status: "pending",
    });
    await queueStatusNotification(ctx, await getLoan(ctx, loanId));
    return loanId;
  },
});

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await getOwnersLoan(ctx, loanId);
    const tool = await ctx.db.get(loan.toolId);
    if (!tool?.isListed) fail("This tool is no longer listed.");
    if (isPast(loan.endDate, Date.now())) fail("These dates have already passed.");
    await assertFree(ctx, loan.toolId, loan);
    await setStatus(ctx, loan, "pending", "approved");
    return null;
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    await setStatus(ctx, await getOwnersLoan(ctx, loanId), "pending", "declined");
    return null;
  },
});

/** Only the owner can confirm a return: they are the one who has the tool back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    await setStatus(ctx, await getOwnersLoan(ctx, loanId), "approved", "returned");
    return null;
  },
});

export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const user = await requireUser(ctx);
    const loan = await getLoan(ctx, loanId);
    if (loan.borrowerId !== user._id) fail("You can only cancel your own requests.");
    await setStatus(ctx, loan, "pending", "cancelled");
    return null;
  },
});

export const listMyRequests = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", user._id))
      .order("desc")
      .take(PAGE);
    return await Promise.all(loans.map((l) => present(ctx, l, l.ownerId)));
  },
});

export const listIncoming = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .order("desc")
      .take(PAGE);
    return await Promise.all(loans.map((l) => present(ctx, l, l.borrowerId)));
  },
});

export const listAllForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(PAGE);
    return await Promise.all(
      loans.map(async (loan) => ({
        ...(await present(ctx, loan, loan.borrowerId)),
        ownerName: firstName((await ctx.db.get(loan.ownerId))?.name ?? ""),
      })),
    );
  },
});
