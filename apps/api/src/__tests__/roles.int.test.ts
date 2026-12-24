/* The role matrix (specs/backend/testing.md §3.3), generated from the route contract: every endpoint × owner, editor,
   approver, viewer, a non-member and nobody signed in. Allowed roles never get 401/403; refused ones get exactly
   permission_denied; nobody gets unauthenticated. A new route joins the matrix by being in the contract.
   Also "an editor can't approve", on the real posts.approve route (B6). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeMember } from "@contentbee/db/testing";
import { rolesFor, routes, type RouteDef } from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { can } from "@contentbee/shared/rules/roles";
import { Agent, makeHarness, onboardingDraft, signUp, teamWorkspace, uniqueEmail, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const ROLES: Role[] = ["owner", "editor", "approver", "viewer"];

const DRAFT = onboardingDraft();

/** A body that passes validation for each route (so an allowed role is never stopped before the role check matters). */
const BODY: Record<string, unknown> = {
  "invites.accept": { token: "t".repeat(43) },
  "members.invite": { email: "", role: "viewer", telegram: false }, // filled per call
  "members.setRole": { role: "viewer" },
  "workspace.update": { city: "Lisbon" },
  "workspace.setMode": { mode: "approval" },
  "workspace.pause": { until: "forever" },
  "clients.create": { name: "New Client", color: "#2F7FE0", category: "food", country: "United Kingdom" },
  "products.create": { name: "Mug", category: "Home", price: 5, sizes: "", stock: 3, color: "#000000", shape: "box", tags: [] },
  "products.update": { name: "Mug" },
  "products.analysePhoto": { n: 0 },
  "settings.setCountry": { country: "United Kingdom" },
  "settings.setNotify": { key: "published", channel: "email", on: true },
  "settings.setQuietHours": { on: true, from: "22:00", to: "07:00" },
  "settings.deleteWorkspace": { confirmName: "not the name" },
  "onboarding.analysePhotos": { starterId: "fashion" },
  "onboarding.readWebsite": { url: "shop.example" },
  "onboarding.saveDraft": DRAFT,
  "onboarding.firstPlan": DRAFT,
  "onboarding.finish": DRAFT,
  "media.start": { kind: "image", name: "shirt.jpg", mime: "image/jpeg", bytes: 1000 },
  "posts.create": { start: "blank" },
  "posts.approveMany": { ids: ["0190f0f0-0000-7000-8000-000000000000"] },
  "posts.reschedule": { at: "2026-04-09T12:00" },
  "posts.generateWeek": { date: "2026-04-13" },
  "posts.rewrite": { text: "Hello", kind: "shorter", productId: null },
  "posts.generate": {},
  "posts.useOption": { platform: "facebook", lang: "en", index: 0 },
  "campaigns.propose": { type: "Sale", name: "Spring", goal: "", start: "2026-04-10", end: "2026-04-12", productIds: [], platforms: ["facebook"] },
  "campaigns.update": { paused: true },
  "research.toggleIdea": { idea: "not in the research" },
  "automation.update": { minScore: 80 },
  "video.make": { template: F.video.templates[0].key },
  "video.update": { subtitles: true },
  "accounts.connect": { platform: "facebook" },
  "accounts.completeConnect": { platform: "facebook", state: "s".repeat(20), code: "ok" },
  "accounts.add": { platform: "facebook", pendingId: "0190f0f0-0000-7000-8000-000000000000", externalId: "x" },
  "publishing.retry": {},
};
/** GET routes that need a query. */
const QUERY: Record<string, string> = { "onboarding.toneSamples": "?starter=fashion&country=Spain" };

describe.skipIf(!run)("role matrix", () => {
  let h: Harness;
  let people: Record<Role | "outsider", Awaited<ReturnType<typeof signUp>>>;

  beforeAll(async () => {
    // (V1) every contract route, the video maker's too (off by default: own-videos.int.test.ts); (B11a) the fake
    // provider's checkout and the billing test tools too (sign-up without a card here: the workspaces are unbilled)
    h = await makeHarness({ videoMaker: true, billing: { requireCard: false, devTools: true } });
    people = {
      owner: await signUp(h.app),
      editor: await signUp(h.app),
      approver: await signUp(h.app),
      viewer: await signUp(h.app),
      outsider: await signUp(h.app),
    };
  });
  afterAll(async () => h?.close());

  const table = routes.filter((r) => !r.external && r.access !== "public");
  const open = routes.filter((r) => !r.external && r.access === "public");

  it("public routes answer anyone, signed in or not", async () => {
    expect(open.length).toBeGreaterThan(0);
    for (const r of open) {
      const res = await new Agent(h.app).call(r.method, r.path.replace(":token", "x".repeat(43)));
      // A public media link that doesn't exist (or expired) is not_found for everyone alike; so is a fake checkout
      // (paying one without a body is refused before that).
      expect(res.statusCode, `${r.id}: ${res.body}`).toBe(r.id === "billing.fakePay" ? 422 : ["media.publicFile", "billing.fakeSession"].includes(r.id) ? 404 : 200);
    }
  });

  async function call(route: RouteDef, who: Role | "outsider" | "nobody") {
    // A fresh team per call: some routes change roles or remove people.
    const t = await teamWorkspace(h.db.db, people, { planId: "agency" });
    const target = await makeMember(h.db.db, t.ws.id, "viewer", { userId: null, status: "invited", email: uniqueEmail("target") });
    const a = new Agent(h.app);
    if (who !== "nobody") a.cookies = new Map(people[who].agent.cookies);
    a.workspace = t.ws.id;
    // Unlinking Telegram is "your own, or the owner's call": each role calls it on themself here.
    const self = who === "owner" || who === "editor" || who === "approver" || who === "viewer" ? t.members[who] : target.id;
    const id = route.id === "members.setTelegram" ? self : target.id;
    const path = route.path.replace(":id", id).replace(":platform", "facebook") + (QUERY[route.id] ?? "");
    const body = route.id === "members.invite" ? { ...(BODY[route.id] as object), email: uniqueEmail("inv") } : BODY[route.id];
    const hasBody = route.method === "POST" || route.method === "PUT" || route.method === "PATCH";
    return a.call(route.method, path, hasBody ? (body ?? {}) : undefined);
  }

  it("every non-public route in the contract is covered", () => {
    expect(table.length).toBeGreaterThan(10);
    for (const r of table) expect(r.access, r.id).not.toBe("public");
  });

  for (const route of table) {
    describe(`${route.method} ${route.path} (${route.access}${route.scope ? `, ${route.scope}` : ""})`, () => {
      const allowed = rolesFor(route.access, can, ROLES);

      for (const role of ROLES) {
        const ok = allowed.includes(role);
        it(`${role}: ${ok ? "allowed" : "permission_denied"}`, async () => {
          const res = await call(route, role);
          if (ok) {
            expect([401, 403], `${route.id} as ${role}: ${res.body}`).not.toContain(res.statusCode);
            expect(res.statusCode, res.body).toBeLessThan(500);
          } else {
            expect(res.statusCode, res.body).toBe(403);
            expect(res.json().error.code).toBe("permission_denied");
          }
        });
      }

      it("not a member: refused (account routes: answered for the person's own workspaces)", async () => {
        const res = await call(route, "outsider");
        if (route.scope === "account") expect([401, 403]).not.toContain(res.statusCode);
        else expect(res.statusCode).toBe(403);
      });

      it("nobody signed in: unauthenticated", async () => {
        const res = await call(route, "nobody");
        expect(res.statusCode).toBe(401);
        expect(res.json().error.code).toBe("unauthenticated");
      });
    });
  }

  describe("an editor can't approve", () => {
    for (const role of ROLES) {
      const ok = can(role, "approve");
      it(`${role} ${ok ? "can" : "can't"} approve`, async () => {
        // the post doesn't exist: an approver hears not_found, an editor never gets that far
        const res = await call(routes.find((r) => r.id === "posts.approve")!, role);
        expect(res.statusCode).toBe(ok ? 404 : 403);
        if (!ok) expect(res.json().error.message).toMatch(/can't approve or reject posts/);
      });
    }
  });
});
