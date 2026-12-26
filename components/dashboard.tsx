"use client";

import { useState } from "react";
import { AppShell } from "./app-shell";
import { Browse } from "./browse";
import { MyListings } from "./listings";
import { IncomingRequests, MyRequests } from "./loans";
import { Button } from "./ui";

const VIEWS = {
  all: ["All tools", Browse],
  listings: ["My listings", MyListings],
  requests: ["My requests", MyRequests],
  incoming: ["Incoming requests", IncomingRequests],
} as const;

export function Dashboard() {
  return <AppShell title="Dashboard">{() => <Views />}</AppShell>;
}

function Views() {
  const [view, setView] = useState<keyof typeof VIEWS>("all");
  const View = VIEWS[view][1];
  return (
    <>
      <nav aria-label="Dashboard views" className="mb-4 grid grid-cols-2 gap-2 sm:flex">
        {Object.entries(VIEWS).map(([key, [label]]) => (
          <Button
            key={key}
            variant={key === view ? "primary" : "secondary"}
            aria-current={key === view ? "page" : undefined}
            onClick={() => setView(key as keyof typeof VIEWS)}
          >
            {label}
          </Button>
        ))}
      </nav>
      <View />
    </>
  );
}
