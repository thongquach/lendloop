import { convexTest } from "convex-test";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.*s");

export function setup() {
  return convexTest(schema, modules);
}

export type TestApp = ReturnType<typeof setup>;

export async function signIn(
  t: TestApp,
  name: string,
  email: string | undefined = `${name}@example.com`,
) {
  const as = t.withIdentity({
    subject: name,
    issuer: "https://clerk.test",
    name: `${name} Lastname`,
    email,
  });
  await as.mutation(api.users.ensure);
  const me = await as.query(api.users.me);
  return { ...as, id: me!._id as Id<"users"> };
}

export async function makeAdmin(t: TestApp, id: Id<"users">) {
  await t.run((ctx) => ctx.db.patch(id, { role: "admin" }));
}

export const drill = {
  name: "Cordless drill",
  category: "power-tools" as const,
  condition: "good" as const,
  description: "18V with two batteries",
};
