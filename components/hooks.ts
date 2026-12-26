"use client";

import { ConvexError } from "convex/values";
import { useEffect, useState } from "react";

export function errorMessage(error: unknown): string {
  if (error instanceof ConvexError && typeof error.data === "string") return error.data;
  return "Something went wrong. Please try again.";
}

/** Tracks one server write at a time, so its button can be disabled and its error shown beside it. */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    setPending(true);
    setError(undefined);
    try {
      await action();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setPending(false);
    }
  }

  return { pending, error, run, reset: () => setError(undefined) };
}

/** The current time, refreshed every minute so "today" and "2 hours ago" stay true. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** For a form that replaces its opening button: `autoFocus` returns focus to the button on close. */
export function useDisclosure() {
  const [isOpen, setIsOpen] = useState(false);
  const [wasOpened, setWasOpened] = useState(false);
  return {
    isOpen,
    open: () => {
      setIsOpen(true);
      setWasOpened(true);
    },
    close: () => setIsOpen(false),
    openerProps: { autoFocus: wasOpened },
  };
}
