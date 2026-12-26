import { httpRouter } from "convex/server";
import { z } from "zod";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";
import { verifySignature } from "./lib/signing";

const MAX_BODY = 10_000;

const http = httpRouter();

/** Registers a POST route that checks the signature before parsing anything. */
function signedRoute<Schema extends z.ZodType>(
  path: string,
  schema: Schema,
  handle: (ctx: ActionCtx, input: z.infer<Schema>) => Promise<Response>,
) {
  http.route({
    path,
    method: "POST",
    handler: httpAction(async (ctx, request) => {
      const secret = process.env.N8N_TO_CONVEX_SECRET;
      if (!secret) return Response.json({ error: "Not configured" }, { status: 503 });

      const body = await request.text();
      if (body.length > MAX_BODY) return Response.json({ error: "Too large" }, { status: 413 });
      const signed = { headers: request.headers, method: "POST", path, body };
      if (!(await verifySignature(secret, signed, Date.now()))) {
        return Response.json({ error: "Invalid signature" }, { status: 401 });
      }

      let json: unknown;
      try {
        json = JSON.parse(body);
      } catch {
        return Response.json({ error: "Invalid JSON" }, { status: 400 });
      }
      const input = schema.safeParse(json);
      if (!input.success) return Response.json({ error: "Invalid body" }, { status: 400 });
      return await handle(ctx, input.data);
    }),
  });
}

signedRoute(
  "/n8n/overdue-loans/claim",
  z.object({ runId: z.string().min(1).max(100) }),
  async (ctx, input) => {
    const reminders = await ctx.runMutation(internal.notifications.claimOverdue, input);
    return Response.json({ reminders });
  },
);

signedRoute(
  "/n8n/notifications/result",
  z.object({
    key: z.string().min(1).max(200),
    status: z.enum(["sent", "failed"]),
    error: z.string().max(500).optional(),
  }),
  async (ctx, input) => {
    const result = await ctx.runMutation(internal.notifications.recordResult, input);
    return Response.json({ result }, { status: result === "not-found" ? 404 : 200 });
  },
);

signedRoute(
  "/n8n/workflow-failures",
  z.object({
    executionId: z.string().min(1).max(100),
    workflowName: z.string().min(1).max(200),
    failedNode: z.string().max(200),
    message: z.string().max(500),
  }),
  async (ctx, input) => {
    const result = await ctx.runMutation(internal.notifications.recordWorkflowFailure, input);
    return Response.json({ result });
  },
);

export default http;
