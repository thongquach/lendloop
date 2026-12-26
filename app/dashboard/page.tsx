import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Dashboard } from "@/components/dashboard";
import { Loading } from "@/components/ui";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Protected />
    </Suspense>
  );
}

async function Protected() {
  await auth.protect();
  return <Dashboard />;
}
