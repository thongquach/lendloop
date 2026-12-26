"use client";

import { useEffect } from "react";
import { errorMessage } from "@/components/hooks";
import { Button, ErrorText, Page } from "@/components/ui";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <Page>
      <div className="space-y-3 py-8">
        <h1 className="text-2xl font-bold">This page could not be loaded</h1>
        <ErrorText>{errorMessage(error)}</ErrorText>
        <Button onClick={() => retry()}>Try again</Button>
      </div>
    </Page>
  );
}
