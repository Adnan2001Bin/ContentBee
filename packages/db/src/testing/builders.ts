/* Builders: valid rows with sensible defaults; override what the test cares about. They write with the
   system role (bypassing RLS) like a seed would, so tests can set up several workspaces. */
import { uuidv7 } from "@contentbee/config";
import { regionOptions } from "@contentbee/shared/fixtures";
import type { Db } from "../client";
import * as t from "../schema";
import { withSystem } from "../scope";
import { seedPlans } from "../seed/plans";

type Insert<T extends { $inferInsert: unknown }> = Partial<T["$inferInsert"]>;
let n = 0;
const next = () => ++n;

export async function makeWorkspace(db: Db, over: Insert<typeof t.workspaces> = {}) {
  const r = regionOptions[0];
  return withSystem(db, async (s) => {
    await seedPlans(s);
    const [row] = await s.tx
      .insert(t.workspaces)
      .values({
        id: uuidv7(),
        name: `Shop ${next()}`,
        planId: "starter",
        status: "active",
        regionMarket: r.market,
        regionCountry: r.country,
        timezone: r.timezone,
        currency: r.currency,
        locale: r.locale,
        timeFormat: r.timeFormat,
        weekStart: r.weekStart,
        captionLanguages: ["en"],
        defaultLanguage: "en",
        markets: [r.market],
        ...over,
      })
      .returning();
    return row;
  });
}

export async function makeUser(db: Db, over: Insert<typeof t.users> = {}) {
  const i = next();
  return withSystem(db, async (s) => (await s.tx.insert(t.users).values({ id: uuidv7(), name: `User ${i}`, email: `user${i}-${uuidv7().slice(-6)}@test.example`, ...over }).returning())[0]);
}

export async function makeMember(db: Db, workspaceId: string, role: (typeof t.ROLES)[number] = "editor", over: Insert<typeof t.members> = {}) {
  const user = over.userId === undefined ? await makeUser(db) : null;
  return withSystem(db, async (s) =>
    (
      await s.tx
        .insert(t.members)
        .values({ id: uuidv7(), workspaceId, userId: user?.id ?? over.userId, email: user?.email ?? `m${next()}@test.example`, name: user?.name ?? "", role, status: "active", ...over })
        .returning()
    )[0],
  );
}

export async function makeProduct(db: Db, workspaceId: string, over: Insert<typeof t.products> = {}) {
  return withSystem(db, async (s) =>
    (await s.tx.insert(t.products).values({ id: uuidv7(), workspaceId, name: `Product ${next()}`, price: 10, priceKnown: true, stock: 3, ...over }).returning())[0],
  );
}

export async function makePost(db: Db, workspaceId: string, status: (typeof t.POST_STATUSES)[number] = "draft", over: Insert<typeof t.posts> & { platforms?: string[] } = {}) {
  const { platforms = ["mock"], ...rest } = over;
  return withSystem(db, async (s) => {
    const [post] = await s.tx.insert(t.posts).values({ id: uuidv7(), workspaceId, title: `Post ${next()}`, format: "image", status, ...rest }).returning();
    await s.tx.insert(t.postVersions).values(platforms.map((platform, position) => ({ workspaceId, postId: post.id, platform, position, captions: { en: post.title } })));
    return post;
  });
}

export async function makeAccount(db: Db, workspaceId: string, platform = "mock", over: Insert<typeof t.socialAccounts> = {}) {
  return withSystem(db, async (s) =>
    (await s.tx.insert(t.socialAccounts).values({ id: uuidv7(), workspaceId, platform, externalId: `ext-${next()}`, name: `${platform} account`, ...over }).returning())[0],
  );
}
