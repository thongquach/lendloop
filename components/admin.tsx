"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import { AppShell } from "./app-shell";
import { ConfirmButton } from "./confirm-button";
import { CATEGORIES, localDay, timeAgo } from "./format";
import { useAction, useNow } from "./hooks";
import { LoanCard } from "./loan-card";
import { Badge, Card, CardList, Empty, ErrorText, Loading, Muted } from "./ui";

const STALE_AFTER_MS = 26 * 60 * 60_000;

export function Admin() {
  return (
    <AppShell title="Admin">
      {(me) =>
        me.role === "admin" ? (
          <div className="space-y-8">
            <Health />
            <Users />
            <Loans />
            <Listings />
          </div>
        ) : (
          <Empty>You are not allowed to see this page. It is for admins only.</Empty>
        )
      }
    </AppShell>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Health() {
  const health = useQuery(api.notifications.automationHealth);
  const now = useNow();
  return (
    <Section title="Automation health">
      {!health ? (
        <Loading />
      ) : (
        <div className="space-y-3">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            Last overdue reminder run:{" "}
            {health.remindersLastRanAt ? timeAgo(health.remindersLastRanAt, now) : "never"}
            {!health.remindersLastRanAt || now - health.remindersLastRanAt > STALE_AFTER_MS ? (
              <Badge tone="bad">Warning: no run in the last 26 hours</Badge>
            ) : (
              <Badge tone="good">Healthy</Badge>
            )}
          </p>
          <h3 className="font-medium">Undelivered messages</h3>
          {health.undelivered.length === 0 ? (
            <Muted>None.</Muted>
          ) : (
            <CardList>
              {health.undelivered.map((message) => (
                <Card key={message._id}>
                  <p className="text-sm font-medium">
                    {message.kind === "overdue-reminder" ? "Overdue reminder" : "Status notice"}
                  </p>
                  <Muted>{message.error}</Muted>
                  <Muted>
                    Attempts: {message.attempts}, last {timeAgo(message.at, now)}
                  </Muted>
                </Card>
              ))}
            </CardList>
          )}
          <h3 className="font-medium">Workflow failures</h3>
          {health.failures.length === 0 ? (
            <Muted>None.</Muted>
          ) : (
            <CardList>
              {health.failures.map((failure) => (
                <Card key={failure._id}>
                  <p className="text-sm font-medium">{failure.workflowName}</p>
                  <Muted>
                    {failure.failedNode}: {failure.message}
                  </Muted>
                  <Muted>{timeAgo(failure.at, now)}</Muted>
                </Card>
              ))}
            </CardList>
          )}
        </div>
      )}
    </Section>
  );
}

type User = FunctionReturnType<typeof api.users.listForAdmin>[number];

function Users() {
  const users = useQuery(api.users.listForAdmin);
  return (
    <Section title="Users">
      {!users ? (
        <Loading />
      ) : (
        <CardList>
          {users.map((user) => (
            <UserCard key={user._id} user={user} />
          ))}
        </CardList>
      )}
    </Section>
  );
}

function UserCard({ user }: { user: User }) {
  const setTrusted = useMutation(api.users.setTrustedLender);
  const { error, run } = useAction();
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{user.name}</h3>
        {user.role === "admin" && <Badge>Admin</Badge>}
      </div>
      {user.email && <Muted>{user.email}</Muted>}
      <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-5 accent-emerald-700"
          checked={user.isTrustedLender}
          onChange={(e) =>
            run(() => setTrusted({ userId: user._id, isTrustedLender: e.target.checked }))
          }
        />
        Trusted Lender
      </label>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

function Loans() {
  const loans = useQuery(api.loans.listAllForAdmin);
  const now = useNow();
  return (
    <Section title="All loans">
      {!loans ? (
        <Loading />
      ) : loans.length === 0 ? (
        <Empty>No loans yet.</Empty>
      ) : (
        <CardList>
          {loans.map((loan) => (
            <LoanCard
              key={loan._id}
              loan={loan}
              now={now}
              people={`${loan.counterpartName} borrowing from ${loan.ownerName}`}
            />
          ))}
        </CardList>
      )}
    </Section>
  );
}

function Listings() {
  const tools = useQuery(api.tools.list, { today: localDay(useNow()) });
  const remove = useMutation(api.tools.remove);
  return (
    <Section title="All listings">
      {!tools ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>No tools listed yet.</Empty>
      ) : (
        <CardList>
          {tools.map((tool) => (
            <Card key={tool._id}>
              <h3 className="font-medium">{tool.name}</h3>
              <Muted>
                {CATEGORIES[tool.category]}, listed by {tool.ownerName}
              </Muted>
              <div>
                <ConfirmButton
                  label="Remove"
                  question={`Remove “${tool.name}”?`}
                  detail="Pending requests will be declined. A loan that is already approved stays open until the owner marks it returned."
                  onConfirm={() => remove({ toolId: tool._id })}
                />
              </div>
            </Card>
          ))}
        </CardList>
      )}
    </Section>
  );
}
