import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const category = v.union(
  v.literal("power-tools"),
  v.literal("hand-tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("other"),
);

export const condition = v.union(
  v.literal("like-new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("well-used"),
);

export const loanStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export const deliveryStatus = v.union(
  v.literal("queued"),
  v.literal("accepted"),
  v.literal("sent"),
  v.literal("failed"),
);

export default defineSchema({
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role: v.union(v.literal("user"), v.literal("admin")),
    isTrustedLender: v.boolean(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
    // Listings are hidden, not erased, so past loans keep their history.
    isListed: v.boolean(),
  })
    .index("by_listed", ["isListed"])
    .index("by_listed_category", ["isListed", "category"])
    .index("by_owner", ["ownerId", "isListed"]),

  // Dates are calendar days ("YYYY-MM-DD"), so string order is date order.
  loans: defineTable({
    toolId: v.id("tools"),
    toolName: v.string(),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatus,
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_owner", ["ownerId"])
    .index("by_borrower", ["borrowerId"])
    .index("by_borrower_status", ["borrowerId", "status"])
    .index("by_status_end", ["status", "endDate"]),

  // One row per message we intend to send. `key` makes every write idempotent.
  notifications: defineTable({
    key: v.string(),
    loanId: v.id("loans"),
    recipientId: v.id("users"),
    kind: v.union(v.literal("status-change"), v.literal("overdue-reminder")),
    loanStatus,
    status: deliveryStatus,
    attempts: v.number(),
    // Overdue reminders only: which n8n run holds the reminder, and until when.
    claimedBy: v.optional(v.string()),
    claimExpiresAt: v.optional(v.number()),
    error: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_loan", ["loanId"])
    .index("by_status", ["status"]),

  workflowFailures: defineTable({
    executionId: v.string(),
    workflowName: v.string(),
    failedNode: v.string(),
    message: v.string(),
  }).index("by_execution", ["executionId"]),

  // Shows admins that a scheduled workflow is still running at all.
  workflowHeartbeats: defineTable({
    workflowName: v.string(),
    lastRunAt: v.number(),
  }).index("by_name", ["workflowName"]),
});
