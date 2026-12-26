"use client";

import { SignOutButton, UserButton } from "@clerk/nextjs";
import { Authenticated, AuthLoading, Unauthenticated, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "./hooks";
import { Button, buttonClass, ErrorText, Loading, Muted, Page } from "./ui";

export type Me = NonNullable<FunctionReturnType<typeof api.users.me>>;

/** Header plus a gate: children render only once Convex accepts the session and has a profile. */
export function AppShell({ title, children }: { title: string; children: (me: Me) => ReactNode }) {
  const me = useQuery(api.users.me);
  return (
    <Page>
      <header className="mb-6 flex items-center justify-between gap-3">
        <Link href="/" className="text-lg font-bold">
          LendLoop
        </Link>
        <nav aria-label="Main" className="flex items-center gap-4 text-sm">
          <Link href="/dashboard" className="hover:underline">
            Dashboard
          </Link>
          {me?.role === "admin" && (
            <Link href="/admin" className="hover:underline">
              Admin
            </Link>
          )}
          <UserButton />
        </nav>
      </header>
      <h1 className="mb-4 text-2xl font-bold">{title}</h1>
      <AuthLoading>
        <Connecting />
      </AuthLoading>
      <Unauthenticated>
        <div className="space-y-3 text-center">
          <Muted>
            The server could not confirm your sign-in. Reload the page, or sign out and try again.
          </Muted>
          <SignOutButton redirectUrl="/">
            <button type="button" className={buttonClass()}>
              Sign out and try again
            </button>
          </SignOutButton>
        </div>
      </Unauthenticated>
      <Authenticated>
        <Profile me={me}>{children}</Profile>
      </Authenticated>
    </Page>
  );
}

function Connecting() {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), 8_000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="text-center">
      <Loading label="Signing you in…" />
      {isSlow && <Muted>This is taking longer than usual. Check your connection and reload.</Muted>}
    </div>
  );
}

function Profile({ me, children }: { me: Me | null | undefined; children: (me: Me) => ReactNode }) {
  const ensure = useMutation(api.users.ensure);
  const [isSynced, setIsSynced] = useState(false);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    ensure().then(
      () => setIsSynced(true),
      (e) => setError(errorMessage(e)),
    );
  }, [ensure, attempt]);

  if (error) {
    return (
      <div className="space-y-3">
        <ErrorText>Your profile could not be loaded. {error}</ErrorText>
        <Button
          onClick={() => {
            setError(undefined);
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  if (!isSynced || !me) return <Loading label="Loading your profile…" />;
  return children(me);
}
