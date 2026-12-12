/* The minimal seed (fast API tests): one active workspace, its owner, one product and one draft post.
   The region comes from the first fixture region option; nothing here is a product default. */
import { inArray } from "drizzle-orm";
import { regionOptions, workspace as demoWorkspace } from "@contentbee/shared/fixtures";
import * as t from "../schema";
import type { SystemTx } from "../scope";
import { seedId } from "./ids";
import { seedPlans } from "./plans";
import { addSignIn } from "./sign-in";

const NS = "minimal";
export const MINIMAL = {
  workspaceId: seedId(NS, "workspace"),
  userId: seedId(NS, "user:owner"),
  memberId: seedId(NS, "member:owner"),
  productId: seedId(NS, "product"),
  postId: seedId(NS, "post"),
};

export async function seedMinimal(s: SystemTx): Promise<typeof MINIMAL> {
  const tx = s.tx;
  await seedPlans(s);
  await tx.delete(t.workspaces).where(inArray(t.workspaces.id, [MINIMAL.workspaceId]));
  await tx.delete(t.users).where(inArray(t.users.id, [MINIMAL.userId]));
  const r = regionOptions[0];
  const lang = demoWorkspace.languages.default;
  await tx.insert(t.users).values({ id: MINIMAL.userId, name: "Owner", email: "owner@minimal.example", emailVerified: true });
  await addSignIn(s, [MINIMAL.userId]);
  await tx.insert(t.workspaces).values({
    id: MINIMAL.workspaceId,
    name: "Minimal Shop",
    planId: demoWorkspace.plan,
    status: "active",
    createdBy: MINIMAL.userId,
    regionMarket: r.market,
    regionCountry: r.country,
    timezone: r.timezone,
    currency: r.currency,
    locale: r.locale,
    timeFormat: r.timeFormat,
    weekStart: r.weekStart,
    captionLanguages: [lang],
    defaultLanguage: lang,
    markets: [r.market],
  });
  await tx.insert(t.members).values({ id: MINIMAL.memberId, workspaceId: MINIMAL.workspaceId, userId: MINIMAL.userId, email: "owner@minimal.example", name: "Owner", role: "owner", status: "active" });
  await tx.insert(t.products).values({ id: MINIMAL.productId, workspaceId: MINIMAL.workspaceId, name: "Product", price: 10, priceKnown: true, stock: 5 });
  await tx.insert(t.posts).values({ id: MINIMAL.postId, workspaceId: MINIMAL.workspaceId, title: "Draft", format: "image", status: "draft", productId: MINIMAL.productId });
  await tx.insert(t.postVersions).values({ workspaceId: MINIMAL.workspaceId, postId: MINIMAL.postId, platform: "mock", captions: { [lang]: "Hello" } });
  return MINIMAL;
}
