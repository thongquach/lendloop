import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import type { api } from "@/convex/_generated/api";
import { formatPeriod, localDay, timeAgo } from "./format";
import { Badge, Card, Muted, type Tone } from "./ui";

export type Loan = FunctionReturnType<typeof api.loans.listMyRequests>[number];
type Activity = Loan["activity"][number];

const STATUS: Record<Loan["status"], [string, Tone]> = {
  pending: ["Pending", "warn"],
  approved: ["Approved", "good"],
  declined: ["Declined", "bad"],
  cancelled: ["Cancelled", "neutral"],
  returned: ["Returned", "neutral"],
};

const NOTICES: Record<Loan["status"], string> = {
  pending: "Request notice to the owner",
  approved: "Approval notice to the borrower",
  declined: "Decline notice to the borrower",
  cancelled: "Cancellation notice to the owner",
  returned: "Return notice to the borrower",
};

const DELIVERY: Record<Activity["status"], string> = {
  queued: "queued",
  accepted: "handed to the mail service",
  sent: "sent",
  failed: "could not be delivered",
};

function describe({ kind, loanStatus, status, at }: Activity, now: number) {
  const subject = kind === "overdue-reminder" ? "Reminder" : NOTICES[loanStatus];
  return `${subject} ${DELIVERY[status]} ${timeAgo(at, now)}`;
}

export function LoanCard({
  loan,
  people,
  now,
  children,
}: {
  loan: Loan;
  people: string;
  now: number;
  children?: ReactNode;
}) {
  const [label, tone] = STATUS[loan.status];
  const isOverdue = loan.status === "approved" && loan.endDate < localDay(now);

  return (
    <Card>
      <h3 className="font-medium">{loan.toolName}</h3>
      <div className="flex flex-wrap gap-1">
        <Badge tone={tone}>{label}</Badge>
        {isOverdue && <Badge tone="bad">Overdue</Badge>}
      </div>
      <Muted>
        {people}
        <br />
        {formatPeriod(loan)}
      </Muted>
      {loan.activity.length > 0 && (
        <ul aria-label="Recent activity" className="text-xs text-zinc-500 dark:text-zinc-400">
          {loan.activity.map((item) => (
            <li key={item._id}>{describe(item, now)}</li>
          ))}
        </ul>
      )}
      {children}
    </Card>
  );
}
