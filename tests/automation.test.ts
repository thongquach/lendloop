import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { signedHeaders, verifySignature } from "../convex/lib/signing";
import { drill, makeAdmin, setup, signIn, type TestApp } from "./helpers";

const OUT = "convex-to-n8n";
const IN = "n8n-to-convex";
const HOOK = "https://n8n.test/webhook/lendloop/loan-status";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-10T12:00:00Z"));
  vi.stubEnv("CONVEX_TO_N8N_SECRET", OUT);
  vi.stubEnv("N8N_TO_CONVEX_SECRET", IN);
  vi.stubEnv("N8N_WEBHOOK_URL", HOOK);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function post(t: TestApp, path: string, input: unknown, secret = IN, signedPath = path) {
  const body = JSON.stringify(input);
  const headers = await signedHeaders(secret, "POST", signedPath, body, Date.now());
  return await t.fetch(path, { method: "POST", headers, body });
}

const settle = (t: TestApp) => t.finishAllScheduledFunctions(vi.runAllTimers);
const allNotifications = (t: TestApp) => t.run((ctx) => ctx.db.query("notifications").collect());

async function requested(t: TestApp, borrowerEmail?: string) {
  const olga = await signIn(t, "olga");
  const ben = await signIn(t, "ben", borrowerEmail);
  const toolId = await olga.mutation(api.tools.create, drill);
  const loanId = await ben.mutation(api.loans.request, {
    toolId,
    startDate: "2026-06-11",
    endDate: "2026-06-13",
  });
  return { olga, ben, loanId };
}

async function overdue(t: TestApp) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response()),
  );
  const people = await requested(t);
  await people.olga.mutation(api.loans.approve, { loanId: people.loanId });
  await settle(t);
  vi.setSystemTime(new Date("2026-06-16T09:00:00Z"));
  return people;
}

describe("signatures", () => {
  const request = { method: "POST", path: "/x", body: "{}" };
  const now = Date.parse("2026-06-10T12:00:00Z");

  it("accept the exact message and nothing else", async () => {
    const headers = new Headers(await signedHeaders(IN, "POST", "/x", "{}", now));
    expect(await verifySignature(IN, { ...request, headers }, now)).toBe(true);
    expect(await verifySignature(OUT, { ...request, headers }, now)).toBe(false);
    expect(await verifySignature(IN, { ...request, headers, body: "{ }" }, now)).toBe(false);
    expect(await verifySignature(IN, { ...request, headers, path: "/y" }, now)).toBe(false);
    expect(await verifySignature(IN, { ...request, headers }, now + 301_000)).toBe(false);
    expect(await verifySignature(IN, { ...request, headers: new Headers() }, now)).toBe(false);
  });
});

describe("status notifications", () => {
  it("send n8n a signed payload with only the needed fields", async () => {
    const t = setup();
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response());
    vi.stubGlobal("fetch", fetchMock);
    const { loanId } = await requested(t);
    await settle(t);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(HOOK);
    const body = init.body as string;
    expect(JSON.parse(body)).toEqual({
      key: `status:${loanId}:pending`,
      loanStatus: "pending",
      toolName: "Cordless drill",
      startDate: "2026-06-11",
      endDate: "2026-06-13",
      recipient: { firstName: "olga", email: "olga@example.com" },
    });
    const signed = {
      headers: new Headers(init.headers),
      method: "POST",
      path: new URL(HOOK).pathname,
      body,
    };
    expect(await verifySignature(OUT, signed, Date.parse("2026-06-10T12:00:00Z"))).toBe(true);
    expect((await allNotifications(t))[0].status).toBe("accepted");
  });

  it("retry when n8n is down, then show as failed", async () => {
    const t = setup();
    const fetchMock = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    await requested(t);
    await settle(t);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect((await allNotifications(t))[0]).toMatchObject({
      status: "failed",
      error: "n8n answered 503",
    });
  });

  it("show admins the messages n8n accepted but never reported on", async () => {
    const t = setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response()),
    );
    const { olga } = await requested(t);
    await settle(t);
    await makeAdmin(t, olga.id);
    const undelivered = async () =>
      (await olga.query(api.notifications.automationHealth)).undelivered;
    expect(await undelivered()).toEqual([]);
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect(await undelivered()).toMatchObject([{ error: "No result from n8n" }]);
  });

  it("show admins a message whose sending was cut off", async () => {
    const t = setup();
    // The scheduled delivery never gets to run, as when the backend stops.
    const { olga } = await requested(t);
    await makeAdmin(t, olga.id);
    vi.setSystemTime(Date.now() + 31 * 60_000);
    expect((await olga.query(api.notifications.automationHealth)).undelivered).toMatchObject([
      { error: "Sending was interrupted" },
    ]);
  });

  it("keep n8n's result if it arrives before the HTTP response", async () => {
    const t = setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const { key } = JSON.parse(init.body as string);
        await t.mutation(internal.notifications.recordResult, { key, status: "sent" });
        return new Response();
      }),
    );
    await requested(t);
    await settle(t);
    expect((await allNotifications(t))[0].status).toBe("sent");
  });
});

describe("n8n endpoints", () => {
  it("reject unsigned, wrongly signed and malformed calls", async () => {
    const t = setup();
    const path = "/n8n/overdue-loans/claim";
    expect((await t.fetch(path, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await post(t, path, { runId: "1" }, OUT)).status).toBe(401);
    expect((await post(t, path, { runId: "1" }, IN, "/n8n/workflow-failures")).status).toBe(401);
    expect((await post(t, path, {})).status).toBe(400);
  });

  it("hand each overdue reminder to one run, once a day", async () => {
    const t = setup();
    const { loanId } = await overdue(t);
    const claim = async (runId: string) =>
      (await (await post(t, "/n8n/overdue-loans/claim", { runId })).json()).reminders;

    const first = await claim("run-1");
    expect(first).toEqual([
      {
        key: `reminder:${loanId}:2026-06-16`,
        toolName: "Cordless drill",
        endDate: "2026-06-13",
        daysOverdue: 3,
        recipient: { firstName: "ben", email: "ben@example.com" },
      },
    ]);
    expect(await claim("run-1")).toEqual(first);
    expect(await claim("run-2")).toEqual([]);

    vi.advanceTimersByTime(16 * 60_000);
    expect(await claim("run-3")).toHaveLength(1);

    const result = { key: first[0].key, status: "sent" };
    expect(await (await post(t, "/n8n/notifications/result", result)).json()).toEqual({
      result: "updated",
    });
    expect(await (await post(t, "/n8n/notifications/result", result)).json()).toEqual({
      result: "unchanged",
    });
    expect(await claim("run-4")).toEqual([]);

    vi.setSystemTime(new Date("2026-06-17T09:00:00Z"));
    expect(await claim("run-5")).toHaveLength(1);
    const reminders = (await allNotifications(t)).filter((n) => n.kind === "overdue-reminder");
    expect(reminders).toHaveLength(2);
  });

  it("stop reminding once the tool is returned", async () => {
    const t = setup();
    const { olga, loanId } = await overdue(t);
    await olga.mutation(api.loans.markReturned, { loanId });
    const response = await post(t, "/n8n/overdue-loans/claim", { runId: "1" });
    expect(await response.json()).toEqual({ reminders: [] });
  });

  it("never turn a sent message back into a failed one", async () => {
    const t = setup();
    const { loanId } = await overdue(t);
    const key = `status:${loanId}:approved`;
    await post(t, "/n8n/notifications/result", { key, status: "sent" });
    await post(t, "/n8n/notifications/result", { key, status: "failed" });
    const row = (await allNotifications(t)).find((n) => n.key === key);
    expect(row?.status).toBe("sent");
    expect(
      (await post(t, "/n8n/notifications/result", { key: "nope", status: "sent" })).status,
    ).toBe(404);
  });

  it("record each failed execution once", async () => {
    const t = setup();
    const failure = {
      executionId: "7",
      workflowName: "W",
      failedNode: "Send email",
      message: "SMTP down",
    };
    await post(t, "/n8n/workflow-failures", failure);
    await post(t, "/n8n/workflow-failures", failure);
    expect(await t.run((ctx) => ctx.db.query("workflowFailures").collect())).toHaveLength(1);
  });
});
