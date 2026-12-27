import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { drill, makeAdmin, setup, signIn } from "./helpers";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-10T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

const dates = { startDate: "2026-06-11", endDate: "2026-06-13" };
const today = "2026-06-10";

async function scenario() {
  const t = setup();
  const [olga, ben, mia] = [
    await signIn(t, "olga"),
    await signIn(t, "ben"),
    await signIn(t, "mia"),
  ];
  const toolId = await olga.mutation(api.tools.create, drill);
  return { t, olga, ben, mia, toolId };
}

describe("signed-out visitors", () => {
  it("see names and categories only", async () => {
    const { t } = await scenario();
    expect(await t.query(api.tools.listPublic)).toEqual([
      { name: "Cordless drill", category: "power-tools" },
    ]);
  });

  it("do not see a tool while it is on loan or overdue", async () => {
    const { t, olga, ben, toolId } = await scenario();
    const loanId = await ben.mutation(api.loans.request, { toolId, ...dates });
    await olga.mutation(api.loans.approve, { loanId });
    expect(await t.query(api.tools.listPublic)).toHaveLength(1);
    vi.setSystemTime(new Date("2026-06-11T12:00:00Z"));
    expect(await t.query(api.tools.listPublic)).toEqual([]);
    vi.setSystemTime(new Date("2026-06-20T12:00:00Z"));
    expect(await t.query(api.tools.listPublic)).toEqual([]);
    await olga.mutation(api.loans.markReturned, { loanId });
    expect(await t.query(api.tools.listPublic)).toHaveLength(1);
  });

  it("cannot use anything else", async () => {
    const { t, toolId } = await scenario();
    await expect(t.query(api.tools.list, { today })).rejects.toThrow("sign in");
    await expect(t.query(api.loans.listIncoming)).rejects.toThrow("sign in");
    await expect(t.mutation(api.tools.create, drill)).rejects.toThrow("sign in");
    await expect(t.mutation(api.loans.request, { toolId, ...dates })).rejects.toThrow("sign in");
    await expect(t.query(api.notifications.automationHealth)).rejects.toThrow("sign in");
  });
});

describe("signing in", () => {
  // Clerk's session token has no name or email until they are added as claims (README, step 2).
  it("is refused when the token has no email, and creates no profile", async () => {
    const t = setup();
    const noEmail = t.withIdentity({
      subject: "noa",
      issuer: "https://clerk.test",
      email: undefined,
    });
    await expect(noEmail.mutation(api.users.ensure)).rejects.toThrow("no email address");
    expect(await noEmail.query(api.users.me)).toBeNull();
  });
});

describe("listings", () => {
  it("can be changed only by their owner", async () => {
    const { olga, ben, toolId } = await scenario();
    await expect(ben.mutation(api.tools.update, { toolId, ...drill })).rejects.toThrow("your own");
    await expect(ben.mutation(api.tools.remove, { toolId })).rejects.toThrow("your own");
    await olga.mutation(api.tools.update, { toolId, ...drill, name: "Hammer drill" });
    expect((await olga.query(api.tools.listMine))[0].name).toBe("Hammer drill");
  });

  it("can be removed by an admin but not edited by one", async () => {
    const { t, mia, toolId } = await scenario();
    await makeAdmin(t, mia.id);
    await expect(mia.mutation(api.tools.update, { toolId, ...drill })).rejects.toThrow("your own");
    await mia.mutation(api.tools.remove, { toolId });
    expect(await t.query(api.tools.listPublic)).toEqual([]);
  });

  it("cannot be removed while on loan", async () => {
    const { olga, ben, toolId } = await scenario();
    const loanId = await ben.mutation(api.loans.request, { toolId, ...dates });
    await olga.mutation(api.loans.approve, { loanId });
    await expect(olga.mutation(api.tools.remove, { toolId })).rejects.toThrow("approved loan");
  });

  it("can be removed by an admin while on loan, and the loan can still be returned", async () => {
    const { t, olga, ben, mia, toolId } = await scenario();
    await makeAdmin(t, mia.id);
    const loanId = await ben.mutation(api.loans.request, { toolId, ...dates });
    await olga.mutation(api.loans.approve, { loanId });
    await mia.mutation(api.tools.remove, { toolId });
    expect(await t.query(api.tools.listPublic)).toEqual([]);
    await olga.mutation(api.loans.markReturned, { loanId });
    expect((await ben.query(api.loans.listMyRequests))[0].status).toBe("returned");
  });

  it("decline their pending requests when removed, and tell the borrower", async () => {
    const { olga, ben, toolId } = await scenario();
    await ben.mutation(api.loans.request, { toolId, ...dates });
    await olga.mutation(api.tools.remove, { toolId });
    const [loan] = await ben.query(api.loans.listMyRequests);
    expect(loan.status).toBe("declined");
    expect(loan.activity.map((a) => a.loanStatus)).toContain("declined");
  });
});

describe("loans", () => {
  it("can be decided and returned only by the tool's owner", async () => {
    const { olga, ben, mia, toolId } = await scenario();
    const loanId = await ben.mutation(api.loans.request, { toolId, ...dates });
    for (const other of [ben, mia]) {
      await expect(other.mutation(api.loans.approve, { loanId })).rejects.toThrow("owner");
      await expect(other.mutation(api.loans.decline, { loanId })).rejects.toThrow("owner");
      await expect(other.mutation(api.loans.markReturned, { loanId })).rejects.toThrow("owner");
    }
    await olga.mutation(api.loans.approve, { loanId });
    await olga.mutation(api.loans.markReturned, { loanId });
    expect((await ben.query(api.loans.listMyRequests))[0].status).toBe("returned");
  });

  it("can be cancelled only by the borrower, while pending", async () => {
    const { olga, ben, toolId } = await scenario();
    const loanId = await ben.mutation(api.loans.request, { toolId, ...dates });
    await expect(olga.mutation(api.loans.cancel, { loanId })).rejects.toThrow("your own");
    await olga.mutation(api.loans.approve, { loanId });
    await expect(ben.mutation(api.loans.cancel, { loanId })).rejects.toThrow("already approved");
  });

  it("are visible only to the two people involved", async () => {
    const { olga, ben, mia, toolId } = await scenario();
    await ben.mutation(api.loans.request, { toolId, ...dates });
    expect(await olga.query(api.loans.listIncoming)).toHaveLength(1);
    expect(await ben.query(api.loans.listMyRequests)).toHaveLength(1);
    expect(await mia.query(api.loans.listIncoming)).toEqual([]);
    expect(await mia.query(api.loans.listMyRequests)).toEqual([]);
    expect(JSON.stringify(await olga.query(api.loans.listIncoming))).not.toContain("@");
  });

  it("cannot overlap for the same tool", async () => {
    const { olga, ben, mia, toolId } = await scenario();
    const first = await ben.mutation(api.loans.request, { toolId, ...dates });
    const second = await mia.mutation(api.loans.request, { toolId, ...dates });
    await olga.mutation(api.loans.approve, { loanId: first });
    await expect(olga.mutation(api.loans.approve, { loanId: second })).rejects.toThrow("booked");
  });

  it("can be approved on the last day west of UTC, when UTC is already a day ahead", async () => {
    const { olga, ben, toolId } = await scenario();
    vi.setSystemTime(new Date("2026-06-11T01:00:00Z"));
    const sameDay = { startDate: "2026-06-10", endDate: "2026-06-10" };
    const loanId = await ben.mutation(api.loans.request, { toolId, ...sameDay });
    await olga.mutation(api.loans.approve, { loanId });
    expect((await ben.query(api.loans.listMyRequests))[0].status).toBe("approved");
  });

  it("stay blocked while an earlier loan is overdue", async () => {
    const { olga, ben, mia, toolId } = await scenario();
    const loanId = await ben.mutation(api.loans.request, { toolId, ...dates });
    await olga.mutation(api.loans.approve, { loanId });
    vi.setSystemTime(new Date("2026-06-20T12:00:00Z"));
    const later = { startDate: "2026-06-25", endDate: "2026-06-26" };
    await expect(mia.mutation(api.loans.request, { toolId, ...later })).rejects.toThrow("overdue");
    const [tool] = await mia.query(api.tools.list, { today: "2026-06-20" });
    expect(tool.isAvailable).toBe(false);
  });

  it.each([
    ["2026-06-13", "2026-06-11", "on or after"],
    ["2026-06-01", "2026-06-11", "in the past"],
    ["2026-06-11", "2026-09-11", "at most 60 days"],
    ["2026-02-30", "2026-06-11", "valid date"],
  ])("reject bad dates %s to %s", async (startDate, endDate, error) => {
    const { ben, toolId } = await scenario();
    await expect(ben.mutation(api.loans.request, { toolId, startDate, endDate })).rejects.toThrow(
      error,
    );
  });

  it("cannot be requested for your own tool, or twice while pending", async () => {
    const { olga, ben, toolId } = await scenario();
    await expect(olga.mutation(api.loans.request, { toolId, ...dates })).rejects.toThrow(
      "your own",
    );
    await ben.mutation(api.loans.request, { toolId, ...dates });
    await expect(ben.mutation(api.loans.request, { toolId, ...dates })).rejects.toThrow(
      "already have",
    );
  });
});

describe("admin", () => {
  it("functions refuse normal users", async () => {
    const { ben, olga } = await scenario();
    await expect(ben.query(api.users.listForAdmin)).rejects.toThrow("Only admins");
    await expect(ben.query(api.loans.listAllForAdmin)).rejects.toThrow("Only admins");
    await expect(ben.query(api.notifications.automationHealth)).rejects.toThrow("Only admins");
    await expect(
      ben.mutation(api.users.setTrustedLender, { userId: olga.id, isTrustedLender: true }),
    ).rejects.toThrow("Only admins");
  });

  it("can mark a trusted lender, which borrowers then see", async () => {
    const { t, olga, ben, mia } = await scenario();
    await makeAdmin(t, mia.id);
    await mia.mutation(api.users.setTrustedLender, { userId: olga.id, isTrustedLender: true });
    expect((await ben.query(api.tools.list, { today }))[0].ownerIsTrusted).toBe(true);
  });

  it("role survives signing in again and cannot come from the token", async () => {
    const t = setup();
    const eve = t.withIdentity({
      subject: "eve",
      issuer: "https://clerk.test",
      name: "Eve",
      email: "eve@example.com",
      role: "admin",
    });
    await eve.mutation(api.users.ensure);
    expect((await eve.query(api.users.me))?.role).toBe("user");
  });
});
