/* The empty seed: what sign-up creates. A user and a workspace in status 'setup' (no region yet) with an empty onboarding draft. */
import { inArray } from "drizzle-orm";
import { workspace as demoWorkspace } from "@contentbee/shared/fixtures";
import * as t from "../schema";
import type { SystemTx } from "../scope";
import { seedId } from "./ids";
import { seedPlans } from "./plans";
import { addSignIn } from "./sign-in";

const NS = "empty";
export const EMPTY = { workspaceId: seedId(NS, "workspace"), userId: seedId(NS, "user"), memberId: seedId(NS, "member") };

export async function seedEmpty(s: SystemTx): Promise<typeof EMPTY> {
  const tx = s.tx;
  await seedPlans(s);
  await tx.delete(t.workspaces).where(inArray(t.workspaces.id, [EMPTY.workspaceId]));
  await tx.delete(t.users).where(inArray(t.users.id, [EMPTY.userId]));
  await tx.insert(t.users).values({ id: EMPTY.userId, name: "New Owner", email: "new@empty.example" });
  await addSignIn(s, [EMPTY.userId]);
  await tx.insert(t.workspaces).values({ id: EMPTY.workspaceId, name: "", planId: demoWorkspace.plan, status: "setup", createdBy: EMPTY.userId });
  await tx.insert(t.members).values({ id: EMPTY.memberId, workspaceId: EMPTY.workspaceId, userId: EMPTY.userId, email: "new@empty.example", name: "New Owner", role: "owner", status: "active" });
  await tx.insert(t.onboardingDrafts).values({ workspaceId: EMPTY.workspaceId, step: 0, data: {} });
  return EMPTY;
}
