import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  query,
  type MutationCtx,
} from "./_generated/server";
import { firstName, requireAdmin } from "./lib/auth";
import { daysBetween, toDay } from "./lib/dates";
import { signedHeaders } from "./lib/signing";

const MAX_ATTEMPTS = 5;
const BASE_DELAY_MS = 15_000;
const TIMEOUT_MS = 10_000;
const CLAIM_MS = 15 * 60_000;
// Longer than the longest wait between two tries (16 minutes).
const INTERRUPTED_MS = 30 * 60_000;
// The reminder workflow fails visibly when it receives a full batch, so keep its limit equal.
const BATCH = 100;
export const REMINDER_WORKFLOW = "LendLoop: overdue reminders";

/**
 * Called inside the mutation that changes the loan, so the row and the change commit together.
 * If n8n is down the row is still here, and delivery is retried.
 */
export async function queueStatusNotification(ctx: MutationCtx, loan: Doc<"loans">) {
  const isForOwner = loan.status === "pending" || loan.status === "cancelled";
  const id = await ctx.db.insert("notifications", {
    // A loan enters each status at most once.
    key: `status:${loan._id}:${loan.status}`,
    loanId: loan._id,
    recipientId: isForOwner ? loan.ownerId : loan.borrowerId,
    kind: "status-change",
    loanStatus: loan.status,
    status: "queued",
    attempts: 0,
    updatedAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.notifications.deliver, { notificationId: id });
}

/** Only what the message needs: no user ids, no other party's name or email. */
export const getPayload = internalQuery({
  args: { notificationId: v.id("notifications") },
  handler: async (ctx, { notificationId }) => {
    const notification = await ctx.db.get(notificationId);
    if (!notification || notification.status !== "queued") return null;
    const [loan, recipient] = await Promise.all([
      ctx.db.get(notification.loanId),
      ctx.db.get(notification.recipientId),
    ]);
    if (!loan || !recipient) return null;
    return {
      key: notification.key,
      loanStatus: notification.loanStatus,
      toolName: loan.toolName,
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipient: { firstName: firstName(recipient.name), email: recipient.email ?? null },
    };
  },
});

export const deliver = internalAction({
  args: { notificationId: v.id("notifications") },
  handler: async (ctx, { notificationId }) => {
    const payload = await ctx.runQuery(internal.notifications.getPayload, { notificationId });
    if (!payload) return null;

    let error: string | undefined;
    let canRetry = true;
    try {
      const url = process.env.N8N_WEBHOOK_URL;
      const secret = process.env.CONVEX_TO_N8N_SECRET;
      if (!url || !secret) throw new Error("N8N_WEBHOOK_URL or CONVEX_TO_N8N_SECRET is not set");
      if (!payload.recipient.email) {
        canRetry = false;
        throw new Error("The recipient has no email address");
      }
      const body = JSON.stringify(payload);
      const headers = await signedHeaders(secret, "POST", new URL(url).pathname, body, Date.now());
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`n8n answered ${response.status}`);
    } catch (e) {
      error = e instanceof Error ? e.message : "Unknown error";
    }
    await ctx.runMutation(internal.notifications.recordAttempt, {
      notificationId,
      error,
      canRetry,
    });
    return null;
  },
});

export const recordAttempt = internalMutation({
  args: {
    notificationId: v.id("notifications"),
    error: v.optional(v.string()),
    canRetry: v.boolean(),
  },
  handler: async (ctx, { notificationId, error, canRetry }) => {
    const notification = await ctx.db.get(notificationId);
    // n8n's write-back can arrive before its HTTP response does; never move backwards.
    if (!notification || notification.status !== "queued") return null;

    const attempts = notification.attempts + 1;
    const willRetry = error !== undefined && canRetry && attempts < MAX_ATTEMPTS;
    await ctx.db.patch(notificationId, {
      attempts,
      error,
      status: error === undefined ? "accepted" : willRetry ? "queued" : "failed",
      updatedAt: Date.now(),
    });
    if (willRetry) {
      await ctx.scheduler.runAfter(
        BASE_DELAY_MS * 4 ** (attempts - 1),
        internal.notifications.deliver,
        { notificationId },
      );
    }
    return null;
  },
});

/**
 * Hands today's unsent overdue reminders to one n8n run. A retry by the same run gets the same
 * reminders back, another run gets none of them, and a crashed run's claim expires.
 */
export const claimOverdue = internalMutation({
  args: { runId: v.string() },
  handler: async (ctx, { runId }) => {
    const now = Date.now();
    const today = toDay(now);

    const heartbeat = await ctx.db
      .query("workflowHeartbeats")
      .withIndex("by_name", (q) => q.eq("workflowName", REMINDER_WORKFLOW))
      .unique();
    if (heartbeat) await ctx.db.patch(heartbeat._id, { lastRunAt: now });
    else
      await ctx.db.insert("workflowHeartbeats", {
        workflowName: REMINDER_WORKFLOW,
        lastRunAt: now,
      });

    const reminders = [];
    const overdue = ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today));
    for await (const loan of overdue) {
      if (reminders.length === BATCH) break;
      const borrower = await ctx.db.get(loan.borrowerId);
      const key = `reminder:${loan._id}:${today}`;
      const existing = await ctx.db
        .query("notifications")
        .withIndex("by_key", (q) => q.eq("key", key))
        .unique();
      if (existing?.status === "sent") continue;
      if (!borrower?.email) {
        // Recorded as failed so admins see it, instead of the borrower silently getting nothing.
        if (!existing) {
          await ctx.db.insert("notifications", {
            key,
            loanId: loan._id,
            recipientId: loan.borrowerId,
            kind: "overdue-reminder",
            loanStatus: loan.status,
            status: "failed",
            attempts: 0,
            error: "The borrower has no email address",
            updatedAt: now,
          });
        }
        continue;
      }
      const isHeld = (existing?.claimExpiresAt ?? 0) > now && existing?.claimedBy !== runId;
      if (existing && isHeld && existing.status !== "failed") continue;

      const claim = {
        status: "accepted" as const,
        attempts: (existing?.attempts ?? 0) + 1,
        claimedBy: runId,
        claimExpiresAt: now + CLAIM_MS,
        error: undefined,
        updatedAt: now,
      };
      if (existing) await ctx.db.patch(existing._id, claim);
      else {
        await ctx.db.insert("notifications", {
          ...claim,
          key,
          loanId: loan._id,
          recipientId: loan.borrowerId,
          kind: "overdue-reminder",
          loanStatus: loan.status,
        });
      }
      reminders.push({
        key,
        toolName: loan.toolName,
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, today),
        recipient: { firstName: firstName(borrower.name), email: borrower.email },
      });
    }
    return reminders;
  },
});

/** Idempotent: repeating a result changes nothing, and "sent" is final. */
export const recordResult = internalMutation({
  args: {
    key: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { key, status, error }) => {
    const notification = await ctx.db
      .query("notifications")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    if (!notification) return "not-found" as const;
    if (notification.status === "sent" || notification.status === status)
      return "unchanged" as const;
    await ctx.db.patch(notification._id, { status, error, updatedAt: Date.now() });
    return "updated" as const;
  },
});

export const recordWorkflowFailure = internalMutation({
  args: {
    executionId: v.string(),
    workflowName: v.string(),
    failedNode: v.string(),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("workflowFailures")
      .withIndex("by_execution", (q) => q.eq("executionId", args.executionId))
      .unique();
    if (!existing) await ctx.db.insert("workflowFailures", args);
    return existing ? ("unchanged" as const) : ("updated" as const);
  },
});

export const automationHealth = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const [heartbeat, failures, failed, unreported, interrupted] = await Promise.all([
      ctx.db
        .query("workflowHeartbeats")
        .withIndex("by_name", (q) => q.eq("workflowName", REMINDER_WORKFLOW))
        .unique(),
      ctx.db.query("workflowFailures").order("desc").take(20),
      ctx.db
        .query("notifications")
        .withIndex("by_status", (q) => q.eq("status", "failed"))
        .order("desc")
        .take(20),
      // n8n took these but never reported back. Not resent, because the email may have gone out.
      ctx.db
        .query("notifications")
        .withIndex("by_status", (q) => q.eq("status", "accepted"))
        .order("desc")
        .filter((q) => q.lt(q.field("updatedAt"), Date.now() - CLAIM_MS))
        .take(20),
      // Convex does not rerun an action that was cut off, so no further try is coming.
      ctx.db
        .query("notifications")
        .withIndex("by_status", (q) => q.eq("status", "queued"))
        .order("desc")
        .filter((q) => q.lt(q.field("updatedAt"), Date.now() - INTERRUPTED_MS))
        .take(20),
    ]);
    return {
      remindersLastRanAt: heartbeat?.lastRunAt ?? null,
      failures: failures.map((f) => ({
        _id: f._id,
        workflowName: f.workflowName,
        failedNode: f.failedNode,
        message: f.message,
        at: f._creationTime,
      })),
      undelivered: [...failed, ...unreported, ...interrupted].map((n) => ({
        _id: n._id,
        kind: n.kind,
        error:
          n.error ??
          (n.status === "failed"
            ? "Unknown error"
            : n.status === "queued"
              ? "Sending was interrupted"
              : "No result from n8n"),
        attempts: n.attempts,
        at: n.updatedAt,
      })),
    };
  },
});
