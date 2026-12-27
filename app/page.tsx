import { Show, SignInButton } from "@clerk/nextjs";
import { fetchQuery } from "convex/nextjs";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { CATEGORIES } from "@/components/format";
import { Badge, buttonClass, CardList, Card, Empty, Loading, Page } from "@/components/ui";
import { api } from "@/convex/_generated/api";

export default function Home() {
  return (
    <Page>
      <div className="py-8 text-center">
        <h1 className="text-4xl font-bold tracking-tight">LendLoop</h1>
        <p className="mt-2 mb-6 text-lg text-zinc-600 dark:text-zinc-400">
          Borrow what you need. Lend what you don&apos;t.
        </p>
        <Suspense fallback={<div className="min-h-10" />}>
          <Show
            when="signed-in"
            fallback={
              <SignInButton mode="modal" forceRedirectUrl="/dashboard">
                <button type="button" className={buttonClass()}>
                  Sign in to lend or borrow
                </button>
              </SignInButton>
            }
          >
            <Link href="/dashboard" className={buttonClass()}>
              Go to your dashboard
            </Link>
          </Show>
        </Suspense>
      </div>
      <h2 className="mb-3 text-xl font-semibold">Tools in the neighborhood</h2>
      <Suspense fallback={<Loading label="Loading tools…" />}>
        <PublicTools />
      </Suspense>
    </Page>
  );
}

async function PublicTools() {
  // Outside the try: during prerendering this interrupts by throwing.
  await connection();
  let tools;
  try {
    tools = await fetchQuery(api.tools.listPublic);
  } catch (error) {
    console.error("Could not load the public tool list", error);
    return <Empty>The tool list is unavailable right now. Please try again in a moment.</Empty>;
  }
  if (tools.length === 0)
    return <Empty>No tools are available right now. Sign in to list one.</Empty>;
  return (
    <CardList>
      {tools.map((tool, index) => (
        <Card key={index}>
          <h3 className="font-medium">{tool.name}</h3>
          <div>
            <Badge>{CATEGORIES[tool.category]}</Badge>
          </div>
        </Card>
      ))}
    </CardList>
  );
}
