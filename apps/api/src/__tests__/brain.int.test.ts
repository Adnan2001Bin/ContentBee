/* B4 on the real API: products (business brain), settings (alerts, quiet hours, country, region fields, export,
   delete), notifications, the audit log, regions, public plans and onboarding (draft autosave, stand-ins, first plan,
   finish in one transaction). Demo responses are compared with the mock's fixtures (parity). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditRepo, onboardingRepo, productsRepo, runSeed, DEMO, SEED_SIGN_IN, withWorkspace, workspacesRepo } from "@contentbee/db";
import { makeProduct, makeWorkspace } from "@contentbee/db/testing";
import {
  AuditEventSchema, NotificationSchema, OnboardingOutSchema, PlanItemSchema, PlansOutSchema, ProductSchema, SettingsSchema, WorkspaceSchema,
} from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { markets } from "@contentbee/shared/markets/registry";
import { defaultNotify } from "@contentbee/shared/rules/notify";
import { fillRegistryText } from "@contentbee/shared/rules/registry-text";
import { Agent, makeHarness, onboardingDraft, signUp, teamWorkspace, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("business brain, settings, onboarding", () => {
  let h: Harness;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  beforeAll(async () => {
    h = await makeHarness();
    people = { owner: await signUp(h.app, { name: "Olive Owner" }), editor: await signUp(h.app, { name: "Ed Editor" }), approver: await signUp(h.app), viewer: await signUp(h.app) };
  });
  afterAll(async () => h?.close());

  const team = async (over: Parameters<typeof teamWorkspace>[2] = {}) => {
    const t = await teamWorkspace(h.db.db, people, { planId: "growth", ...over });
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as };
  };
  const audits = async (ws: string) => (await withWorkspace(h.db.db, ws, (s) => auditRepo.list(s))).map((e) => (e.detail as { what: string }).what);

  describe("the demo through the real API (parity with the mock's fixtures)", () => {
    let demo: Agent;
    beforeAll(async () => {
      await runSeed(h.db.db, "demo", "test");
      demo = new Agent(h.app);
      expect((await demo.post("/v1/auth/sign-in/email", { email: F.members[0].email, password: SEED_SIGN_IN })).statusCode).toBe(200);
      demo.workspace = DEMO.workspaceId;
    });

    it("products: the fixture catalogue, in the fixture order, field for field", async () => {
      const list = (await demo.get("/v1/products")).json().map((p: unknown) => ProductSchema.parse(p));
      expect(list.map((p: { name: string }) => p.name)).toEqual(F.products.map((p) => p.name));
      const first = F.products[0];
      expect(list[0]).toMatchObject({ name: first.name, category: first.category, price: first.price, sizes: first.sizes, stock: first.stock, color: first.color, shape: first.shape, tags: first.tags });
      expect(list[0].id).toBe(DEMO.productId(first.id));
    });

    it("notifications and the audit log read like the mock (wall times, who, where, what)", async () => {
      const notes = (await demo.get("/v1/notifications")).json().map((n: unknown) => NotificationSchema.parse(n));
      expect(notes.map((n: { text: string }) => n.text).sort()).toEqual(F.notifications.map((n) => n.text).sort());
      const fixtureNote = F.notifications[0];
      expect(notes.find((n: { text: string }) => n.text === fixtureNote.text)).toMatchObject({ at: fixtureNote.at, read: fixtureNote.read, kind: fixtureNote.kind });
      const log = (await demo.get("/v1/audit")).json().map((a: unknown) => AuditEventSchema.parse(a));
      for (const e of F.audit) expect(log).toContainEqual(expect.objectContaining({ at: e.at, who: e.who, via: e.via, what: e.what }));
    });

    it("settings start at the shared defaults", async () => {
      const s = SettingsSchema.parse((await demo.get("/v1/settings")).json());
      expect(s.notify).toEqual(defaultNotify());
      expect(s.quietHours).toEqual({ on: true, from: "23:00", to: "08:00" });
    });

    it("regions come from the market packs; plans from the catalogue with registry text filled in (no sign-in)", async () => {
      const anon = new Agent(h.app);
      expect((await anon.get("/v1/regions")).json()).toEqual(markets.regions());
      const plans = PlansOutSchema.parse((await anon.get("/v1/public/plans")).json());
      expect(plans.plans.map((p) => p.id)).toEqual(F.plans.map((p) => p.id));
      expect(plans.plans[0]).toMatchObject({ name: F.plans[0].name, month: F.plans[0].month, year: F.plans[0].year, seats: F.plans[0].seats, features: F.plans[0].features.map((f) => fillRegistryText(f)) });
      expect(plans.billing).toMatchObject({ currency: F.billing.currency, locale: F.billing.locale });
      expect(JSON.stringify(plans)).not.toContain("{enabledPlatforms}");
    });
  });

  describe("products", () => {
    it("add, change, remove with Undo back in its place; names and prices are checked", async () => {
      const t = await team();
      const ed = t.as("editor");
      expect((await ed.post("/v1/products", { name: "  ", category: "", price: 1, sizes: "", stock: 1, color: "", shape: "box", tags: [] })).json().error.message).toBe("Give the product a name.");
      expect((await ed.post("/v1/products", { name: "Mug", category: "", price: -1, sizes: "", stock: 1, color: "", shape: "box", tags: [] })).json().error.message).toBe("The price must be 0 or more.");
      const a = ProductSchema.parse((await ed.post("/v1/products", { name: "Mug", category: "Home", price: 12.5, sizes: "", stock: 4, color: "#112233", shape: "box", tags: ["clay"] })).json());
      const b = ProductSchema.parse((await ed.post("/v1/products", { name: "Bowl", category: "Home", price: 0, priceKnown: false, sizes: "", stock: 0, color: "#112233", shape: "box", tags: [] })).json());
      expect(a).toMatchObject({ name: "Mug", price: 12.5, priceKnown: true });
      expect(b).toMatchObject({ price: 0, priceKnown: false });
      expect((await ed.get("/v1/products")).json().map((p: { name: string }) => p.name)).toEqual(["Bowl", "Mug"]);

      const changed = ProductSchema.parse((await ed.patch(`/v1/products/${a.id}`, { price: 15, tags: ["clay", "blue"] })).json());
      expect(changed).toMatchObject({ name: "Mug", price: 15, tags: ["clay", "blue"] });
      expect((await ed.patch(`/v1/products/${a.id}`, { name: "" })).statusCode).toBe(422);

      expect((await ed.del(`/v1/products/${b.id}`)).json()).toEqual({ id: b.id });
      expect((await ed.get(`/v1/products/${b.id}`)).statusCode).toBe(404);
      expect((await ed.get("/v1/products")).json().map((p: { name: string }) => p.name)).toEqual(["Mug"]);
      expect(ProductSchema.parse((await ed.post(`/v1/products/${b.id}/restore`)).json()).name).toBe("Bowl");
      expect((await ed.post(`/v1/products/${b.id}/restore`)).statusCode).toBe(200); // a second Undo click is harmless
      expect((await ed.get("/v1/products")).json().map((p: { name: string }) => p.name)).toEqual(["Bowl", "Mug"]);
      expect(await audits(t.ws.id)).toEqual(expect.arrayContaining(["Added product “Mug”", "Removed product “Bowl”", "Restored product “Bowl”"]));
    });

    it("unknown fields are refused; a product of another workspace is not found", async () => {
      const t = await team();
      const other = await makeWorkspace(h.db.db);
      const theirs = await makeProduct(h.db.db, other.id, { name: "Secret" });
      const ed = t.as("editor");
      expect((await ed.get(`/v1/products/${theirs.id}`)).statusCode).toBe(404);
      expect((await ed.patch(`/v1/products/${theirs.id}`, { name: "Mine now" })).statusCode).toBe(404);
      expect((await ed.del(`/v1/products/${theirs.id}`)).statusCode).toBe(404);
      expect((await ed.post(`/v1/products/${theirs.id}/restore`)).statusCode).toBe(404);
      expect((await ed.patch(`/v1/products/${theirs.id}`, { workspaceId: t.ws.id })).statusCode).toBe(422);
      const still = await withWorkspace(h.db.db, other.id, (s) => productsRepo.get(s, theirs.id));
      expect(still?.name).toBe("Secret");
    });

    it("the photo stand-in never returns a price or stock", async () => {
      const t = await team();
      const s = (await t.as("editor").post("/v1/products/analyse-photo", { n: 1 })).json();
      expect(s.name).toBe(F.photoSuggestions[1].name);
      expect(s).not.toHaveProperty("price");
      expect(s).not.toHaveProperty("stock");
    });
  });

  describe("settings", () => {
    it("alerts and quiet hours are each person's own; unknown alerts and bad times are refused", async () => {
      const t = await team();
      const notify = (await t.as("viewer").put("/v1/settings/notify", { key: "published", channel: "email", on: true })).json();
      expect(notify.published.email).toBe(true);
      expect((await t.as("viewer").put("/v1/settings/notify", { key: "nope", channel: "email", on: true })).json().error.message).toBe("Unknown alert.");
      expect((await t.as("viewer").put("/v1/settings/quiet-hours", { on: true, from: "25:00", to: "07:00" })).statusCode).toBe(422);
      expect((await t.as("viewer").put("/v1/settings/quiet-hours", { on: true, from: "22:00", to: "07:00" })).json()).toEqual({ on: true, from: "22:00", to: "07:00" });
      const mine = SettingsSchema.parse((await t.as("viewer").get("/v1/settings")).json());
      expect(mine).toMatchObject({ notify: { published: { email: true } }, quietHours: { from: "22:00" } });
      const owners = SettingsSchema.parse((await t.as("owner").get("/v1/settings")).json());
      expect(owners.notify).toEqual(defaultNotify());
      expect(owners.quietHours.from).toBe("23:00");
    });

    it("a country brings its currency, time zone and formats; single fields save with the page's own words", async () => {
      const t = await team();
      const ow = t.as("owner");
      expect((await ow.put("/v1/workspace/region", { country: "Atlantis" })).json().error.message).toBe("That country isn't available yet.");
      const es = WorkspaceSchema.parse((await ow.put("/v1/workspace/region", { country: "Spain" })).json());
      const spain = markets.regionFor("Spain")!;
      expect(es.region).toMatchObject({ country: "Spain", currency: spain.currency, timezone: spain.timezone, locale: spain.locale });

      expect((await ow.patch("/v1/workspace", { region: { timezone: "Mars/Olympus" } })).json().error.message).toBe("That time zone isn't known.");
      expect((await ow.patch("/v1/workspace", { region: { currency: "XX" } })).statusCode).toBe(422);
      const ws = WorkspaceSchema.parse((await ow.patch("/v1/workspace", { region: { timezone: "UTC", weekStart: "sunday", country: "Ignored" }, what: "the time zone" })).json());
      expect(ws.region).toMatchObject({ country: "Spain", timezone: "UTC", weekStart: "sunday" });
      expect(await audits(t.ws.id)).toEqual(expect.arrayContaining([`Set the region to Spain · ${spain.currency}`, "Changed the time zone"]));
    });

    it("export: one file with the workspace, team, products and log, and no secrets", async () => {
      const t = await team();
      await makeProduct(h.db.db, t.ws.id, { name: "Exported Mug" });
      const res = await t.as("owner").post("/v1/settings/export");
      const r = res.json();
      expect(r.filename).toMatch(/-export\.json$/);
      expect(r.data.products.map((p: { name: string }) => p.name)).toContain("Exported Mug");
      expect(r.data.members).toHaveLength(4);
      expect(res.body).not.toMatch(/password|token|ciphertext|invite_token/i);
    });

    it("delete: the exact name; never the person's only workspace; then everyone loses access at once", async () => {
      const t = await team();
      const ow = t.as("owner");
      expect((await ow.post("/v1/settings/delete-workspace", { confirmName: "wrong" })).json().error.message).toBe(`Type ${t.ws.name} to confirm.`);
      const res = await ow.post("/v1/settings/delete-workspace", { confirmName: t.ws.name });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ deleted: t.ws.name, nowId: expect.any(String) });
      const row = await withWorkspace(h.db.db, t.ws.id, (s) => workspacesRepo.getCurrent(s));
      expect(row?.status).toBe("deletion_pending");
      expect(row!.deletionAt!.getTime() - h.clock.now().getTime()).toBe(14 * 864e5);
      expect((await t.as("editor").get("/v1/workspace")).statusCode).toBe(403);
      const session = (await ow.get("/v1/session")).json();
      expect(session.workspaces.map((w: { id: string }) => w.id)).not.toContain(t.ws.id);

      const loner = await signUp(h.app);
      const only = (await loner.agent.get("/v1/workspace")).json();
      expect((await loner.agent.post("/v1/settings/delete-workspace", { confirmName: only.name })).json().error.code).toBe("conflict");
    });
  });

  describe("notifications", () => {
    it("a person sees the workspace's notifications and their own; mark all read", async () => {
      const t = await team();
      await withWorkspace(h.db.db, t.ws.id, async (s) => {
        const { notifications } = await import("@contentbee/db/schema");
        await s.tx.insert(notifications).values([
          { id: crypto.randomUUID(), workspaceId: t.ws.id, kind: "published", text: "For everyone", at: new Date(h.clock.now().getTime() - 60_000) },
          { id: crypto.randomUUID(), workspaceId: t.ws.id, memberId: t.members.editor, kind: "approval_waiting", text: "Only for the editor", at: h.clock.now() },
        ]);
      });
      expect((await t.as("viewer").get("/v1/notifications")).json().map((n: { text: string }) => n.text)).toEqual(["For everyone"]);
      expect((await t.as("editor").get("/v1/notifications")).json().map((n: { text: string }) => n.text)).toEqual(["Only for the editor", "For everyone"]);
      const read = (await t.as("editor").post("/v1/notifications/read-all")).json();
      expect(read.every((n: { read: boolean }) => n.read)).toBe(true);
    });
  });

  describe("onboarding", () => {
    it("content and starters; the draft autosaves (last write wins); photos are media, so a draft over 1 MB is refused", async () => {
      const me = await signUp(h.app);
      const res0 = await me.agent.get("/v1/onboarding");
      expect(res0.statusCode, res0.body.slice(0, 300)).toBe(200);
      const first = OnboardingOutSchema.parse(res0.json());
      expect(first.draft).toBeNull();
      expect(first.steps).toEqual(F.onboarding.steps);
      expect(first.starters.map((s) => s.id)).toEqual(F.onboarding.starters.map((s) => s.id));
      expect((await me.agent.put("/v1/onboarding/draft", onboardingDraft({ step: 1 }))).json()).toEqual({ saved: true });
      const logo = { name: "logo.png", type: "image/png", width: 10, height: 10, bytes: 1000, src: "/v1/media/x/file", transparent: true, mediaId: "x" };
      expect((await me.agent.put("/v1/onboarding/draft", onboardingDraft({ step: 2, name: "Second write", logo }))).statusCode).toBe(200);
      const again = OnboardingOutSchema.parse((await me.agent.get("/v1/onboarding")).json());
      expect(again.draft).toMatchObject({ step: 2, name: "Second write", logo: { mediaId: "x" } });
      // B5: photos upload as media, so the draft is back to the 1 MB body limit.
      const photo = `data:image/jpeg;base64,${"A".repeat(1_500_000)}`;
      expect((await me.agent.put("/v1/onboarding/draft", onboardingDraft({ logo: { ...logo, src: photo } }))).statusCode).toBe(422); // too large: refused before it is read
      expect((await me.agent.put("/v1/onboarding/draft", { step: 1 })).statusCode).toBe(422);
    });

    it("tone samples in the chosen country's currency; photo stand-ins never guess a price", async () => {
      const me = await signUp(h.app);
      const tones = (await me.agent.get("/v1/onboarding/tone-samples?starter=fashion&country=Spain")).json();
      expect(tones.map((t: { key: string }) => t.key)).toEqual(F.onboarding.tones.map((t) => t.key));
      // A fixed example (not the AI): without a product of the business, a placeholder and no price at all.
      expect(JSON.stringify(tones)).not.toMatch(/€|\d/);
      expect(tones[0].samples.en).toMatch(/our newest product/i);
      // With the business's own first product and its typed price: that product, in the chosen country's currency.
      const own = (await me.agent.get("/v1/onboarding/tone-samples?starter=fashion&country=Spain&product=Linen%20Shirt&price=45")).json();
      expect(JSON.stringify(own)).toContain("€");
      expect(own.every((t: { samples: { en: string } }) => t.samples.en.includes("Linen Shirt"))).toBe(true);
      expect((await me.agent.get("/v1/onboarding/tone-samples?starter=nope&country=Spain")).statusCode).toBe(422);
      const read = (await me.agent.post("/v1/onboarding/analyse-photos", { starterId: "fashion" })).json();
      expect(read.length).toBeGreaterThan(0);
      expect(read.every((p: { price: unknown }) => p.price === null)).toBe(true);
      const groups = (await me.agent.post("/v1/onboarding/analyse-photos", { starterId: "fashion", groups: [{ key: "g1", color: "#123456" }], offset: 0 })).json();
      expect(groups[0]).toMatchObject({ key: "g1", color: "#123456" });
      expect(groups[0]).not.toHaveProperty("price");
      expect(groups[0].ai.fields).not.toContain("price");
      // The AI badge goes only on fields that were filled.
      for (const f of groups[0].ai.fields) expect(groups[0][f]?.length).toBeGreaterThan(0);
    });

    it("first plan: a week from today in the chosen country's time zone, even for a brand-new workspace", async () => {
      const me = await signUp(h.app);
      const items = (await me.agent.post("/v1/onboarding/first-plan", onboardingDraft())).json().map((p: unknown) => PlanItemSchema.parse(p));
      expect(items.length).toBeGreaterThan(5);
      const days = [...new Set(items.map((p: { scheduledAt: string }) => p.scheduledAt.slice(0, 10)))];
      // Today's slots that are already past are left out (the count shown is what finishing creates).
      expect(days.length).toBeGreaterThanOrEqual(6);
      expect(days.length).toBeLessThanOrEqual(7);
    });

    it("finish: workspace, region, languages, brand kit, modes and products in one go; the draft is gone", async () => {
      const me = await signUp(h.app, { timezone: "America/Chicago", locale: "en-US" });
      await me.agent.put("/v1/onboarding/draft", onboardingDraft());
      const product = { key: "k1", name: "Linen Shirt", category: "Shirt", price: null, detail: "", color: "#EEEEEE", shape: "tunic", tags: ["linen"], confirmed: ["linen"], images: [], source: "manual", description: "Soft", sizes: "S–L", colors: "", availability: "in", url: "", sku: "LS-1" };
      const d = onboardingDraft({
        name: "Leeds Linen", country: "United Kingdom", captions: ["en", "es"], palette: [{ hex: "#112233", role: "text" }, { hex: "#AA3344", role: "primary" }],
        modes: { facebook: "autopilot" }, products: [product], logoAuto: true,
      });
      expect((await me.agent.post("/v1/onboarding/finish", d)).json()).toEqual({ next: "/app" });
      const ws = WorkspaceSchema.parse((await me.agent.get("/v1/workspace")).json());
      const uk = markets.regionFor("United Kingdom")!;
      expect(ws).toMatchObject({ name: "Leeds Linen", initials: "LL", city: "Leeds", color: "#AA3344", category: "fashion", logoOnPosts: "corner" });
      expect(ws.region).toMatchObject({ country: "United Kingdom", currency: uk.currency, timezone: uk.timezone });
      expect(ws.languages).toMatchObject({ captions: ["en", "es"], default: "en" });
      expect(ws.brand).toMatchObject({ tone: "Friendly", colors: ["#AA3344", "#112233"] });
      expect(ws.modes.facebook).toBe("autopilot");
      const session = (await me.agent.get("/v1/session")).json();
      expect(session.workspace.status).toBe("active");
      const products = (await me.agent.get("/v1/products")).json();
      expect(products.find((p: { name: string }) => p.name === "Linen Shirt")).toMatchObject({ priceKnown: false, price: 0, stock: null, sku: "LS-1" });
      expect(await withWorkspace(h.db.db, me.ownWorkspace, (s) => onboardingRepo.get(s))).toBeNull();
      expect(await audits(me.ownWorkspace)).toContain("Finished setting up the workspace");
    });
  });
});
