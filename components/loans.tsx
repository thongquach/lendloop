"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useAction, useNow } from "./hooks";
import { LoanCard, type Loan } from "./loan-card";
import { Button, CardList, Empty, ErrorText, Loading } from "./ui";

export function MyRequests() {
  const loans = useQuery(api.loans.listMyRequests);
  const now = useNow();
  if (!loans) return <Loading />;
  if (loans.length === 0) return <Empty>You have not asked to borrow anything yet.</Empty>;
  return (
    <CardList>
      {loans.map((loan) => (
        <LoanCard key={loan._id} loan={loan} now={now} people={`From ${loan.counterpartName}`}>
          {loan.status === "pending" && <CancelAction loanId={loan._id} />}
        </LoanCard>
      ))}
    </CardList>
  );
}

function CancelAction({ loanId }: { loanId: Loan["_id"] }) {
  const cancel = useMutation(api.loans.cancel);
  const { pending, error, run } = useAction();
  return (
    <>
      <Button variant="secondary" disabled={pending} onClick={() => run(() => cancel({ loanId }))}>
        Cancel request
      </Button>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

export function IncomingRequests() {
  const loans = useQuery(api.loans.listIncoming);
  const now = useNow();
  if (!loans) return <Loading />;
  if (loans.length === 0) return <Empty>Nobody has asked to borrow your tools yet.</Empty>;
  return (
    <CardList>
      {loans.map((loan) => (
        <LoanCard
          key={loan._id}
          loan={loan}
          now={now}
          people={`Requested by ${loan.counterpartName}`}
        >
          <OwnerActions loan={loan} />
        </LoanCard>
      ))}
    </CardList>
  );
}

function OwnerActions({ loan }: { loan: Loan }) {
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  const { pending, error, run } = useAction();
  const args = { loanId: loan._id };

  if (loan.status !== "pending" && loan.status !== "approved") return null;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {loan.status === "pending" ? (
          <>
            <Button disabled={pending} onClick={() => run(() => approve(args))}>
              Approve
            </Button>
            <Button variant="secondary" disabled={pending} onClick={() => run(() => decline(args))}>
              Decline
            </Button>
          </>
        ) : (
          <Button disabled={pending} onClick={() => run(() => markReturned(args))}>
            Mark as returned
          </Button>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
    </>
  );
}
