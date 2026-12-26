import { internalMutation } from "./_generated/server";
import { fail } from "./lib/auth";
import { toDay } from "./lib/dates";

const DAY_MS = 86_400_000;

/** For trying the reminder workflow: moves the newest approved loan three days past its end date. */
export const makeOverdue = internalMutation({
  args: {},
  handler: async (ctx) => {
    const loan = await ctx.db
      .query("loans")
      .order("desc")
      .filter((q) => q.eq(q.field("status"), "approved"))
      .first();
    if (!loan) return fail("Approve a loan first.");
    const now = Date.now();
    await ctx.db.patch(loan._id, {
      startDate: toDay(now - 5 * DAY_MS),
      endDate: toDay(now - 3 * DAY_MS),
    });
    return `${loan.toolName} is now 3 days overdue.`;
  },
});
