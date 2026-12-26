import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Admin } from "@/components/admin";
import { Loading } from "@/components/ui";

export const metadata: Metadata = { title: "Admin" };

export default function AdminPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Protected />
    </Suspense>
  );
}

async function Protected() {
  await auth.protect();
  return <Admin />;
}
