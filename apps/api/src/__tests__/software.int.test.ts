/* BT1 through the API (TEST_INFRA=1, FakeLlm): a business that sells software. Setup as a software type (tone samples,
   screenshots, the first week, finishing) makes a workspace with plans and features instead of goods; a product keeps
   its sign-up, trial or demo link and its billing period, and takes a short video; only the campaign types of what the
   business sells can start; the week plan, the research, the captions, the quality gate, the edits and the comment
   replies follow the software rules. A shop's workspace is checked next to it: nothing changes there. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runQueued } from "@contentbee/ai";
import { auditRepo, commentsRepo, schema, withSystem, withWorkspace } from "@contentbee/db";
import { makePost, makeProduct } from "@contentbee/db/testing";
import { makeTestVideo, MemoryObjectStore } from "@contentbee/media";
import { AiJobSchema, CampaignSchema, ContentItemSchema, MediaAssetSchema, OnboardingOutSchema, PlanItemSchema, ProductSchema, ProposedPostSchema, QualityCheckSchema, ResearchReportSchema, StartUploadOutSchema, WorkspaceSchema } from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { businessKind, campaignTypesFor } from "@contentbee/shared/rules/business-kind";
import { shopWordIn } from "@contentbee/shared/rules/facts";
import { Agent, makeHarness, onboardingDraft, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const TOMORROW = "2026-04-07T15:00";
/** The business type the software data belongs to (read from the data, like the app does). */
const SOFTWARE = F.onboarding.starters.find((s) => s.productKind === "software")!.id;
const kind = businessKind(SOFTWARE);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const plan = (over: Record<string, unknown> = {}) => ({
  key: "p1", name: "Team plan", category: "Plans", price: 39, detail: "", color: "#3366CC", shape: "team", tags: ["teams"], confirmed: ["teams"], images: [], source: "manual",
  description: "A shared calendar and roles for up to ten people.", sizes: "", colors: "", availability: "", url: "plainboard.example/trial", sku: "", billingPeriod: "month", linkKind: "trial", ...over,
});
const feature = (over: Record<string, unknown> = {}) => plan({ key: "p2", name: "Shared calendar", category: "Features", price: null, description: "Everyone sees who does what this week.", url: "https://plainboard.example/signup", billingPeriod: null, linkKind: "signup", shape: "calendar", tags: ["calendar"], confirmed: ["calendar"], ...over });

describe.skipIf(!run)("BT1: a software business through the API", () => {
  let h: Harness<MemoryObjectStore>;
  let off: Harness<MemoryObjectStore>;
  const people: Partial<Record<"on" | "off", Record<Role, Awaited<ReturnType<typeof signUp>>>>> = {};
  beforeAll(async () => {
    h = await makeHarness({ ai: true, imageEngine: false, telegram: true });
    off = await makeHarness({ imageEngine: false, telegram: true });
    const four = async (hh: Harness) => ({ owner: await signUp(hh.app), editor: await signUp(hh.app), approver: await signUp(hh.app), viewer: await signUp(hh.app) });
    people.on = await four(h);
    people.off = await four(off);
  }, 120_000);
  afterAll(async () => {
    await h?.close();
    await off?.close();
  });

  /** An active workspace of a business type with one signed-in person per role. */
  async function team(hh: Harness<MemoryObjectStore>, category: string, over: Record<string, unknown> = {}) {
    const who = hh === h ? people.on! : people.off!;
    const t = await teamWorkspace(hh.db.db, who, { planId: "growth", timezone: "UTC", category, name: "Plainboard", captionLanguages: ["en"], defaultLanguage: "en", ...over });
    const as = (role: Role) => {
      const a = new Agent(hh.app);
      a.cookies = new Map(who[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as };
  }
  const day = (hh: Harness, n: number) => new Date(hh.clock.now().getTime() + n * 864e5).toISOString().slice(0, 10);
  async function finishJob(hh: Harness, a: Agent, res: { statusCode: number; json: () => unknown; body: string }) {
    expect(res.statusCode, res.body).toBe(202);
    const job = AiJobSchema.parse(res.json());
    if (job.status === "queued") await runQueued(hh.ai!, hh.ai!.memQueue.drain());
    return AiJobSchema.parse((await a.get(`/v1/ai/jobs/${job.id}`)).json());
  }
  async function upload(hh: Harness<MemoryObjectStore>, a: Agent, body: Buffer, mime: string, k: "video" | "image") {
    const s = await a.post("/v1/media/uploads", { kind: k, name: k === "video" ? "tour.mp4" : "screen.png", mime, bytes: body.length });
    expect(s.statusCode, s.body).toBe(200);
    const started = StartUploadOutSchema.parse(s.json());
    expect(hh.store.receive(started.upload.url, body, mime).ok).toBe(true);
    const done = await a.post(`/v1/media/${started.media.id}/complete`);
    expect(done.statusCode, done.body).toBe(200);
    return MediaAssetSchema.parse(done.json());
  }
  const audits = async (hh: Harness, ws: string) => (await withWorkspace(hh.db.db, ws, (s) => auditRepo.list(s))).map((e) => (e.detail as { what: string }).what);
  const posts = async (a: Agent) => ((await a.get("/v1/posts")).json() as unknown[]).map((p) => ContentItemSchema.parse(p));
  const input = (over: Record<string, unknown> = {}) => ({ name: "Team plan", category: "Plans", price: 39, sizes: "", stock: null, color: "#3366CC", shape: "team", tags: ["teams"], description: "A shared calendar and roles for up to ten people.", ...over });

  describe("setup, from the business type to the first week", () => {
    it("the type is data like the others: its own choices, audiences, example plans and what it sells", async () => {
      const me = await signUp(off.app);
      const o = OnboardingOutSchema.parse((await me.agent.get("/v1/onboarding")).json());
      const s = o.starters.find((x) => x.id === SOFTWARE)!;
      expect(s).toMatchObject({ productKind: "software", label: "Software / app / online service" });
      expect(s.special).toEqual(expect.arrayContaining(["Free trial", "Integrations", "Friendly support", "Secure data", "Works on phone"]));
      expect(s.buyers).toEqual(expect.arrayContaining(["Small business owners", "Freelancers", "Agencies", "Teams", "Students"]));
      expect(s.products.some((p) => p.billingPeriod === "month" && p.linkKind === "trial")).toBe(true);
      expect(o.starters.filter((x) => x.id !== SOFTWARE).every((x) => x.productKind === undefined)).toBe(true);
    });

    it("tone samples name the plan with its price and period, and ask to start the trial; a shop's stay as they were", async () => {
      const me = await signUp(off.app);
      const samples = async (q: string) => (await me.agent.get(`/v1/onboarding/tone-samples?${q}`)).json() as { key: string; samples: Record<string, string> }[];
      const own = await samples(`starter=${SOFTWARE}&country=United%20States&product=Team%20plan&price=39&billingPeriod=month&linkKind=trial`);
      expect(own.map((t) => t.key)).toEqual(F.onboarding.tones.map((t) => t.key));
      expect(own.find((t) => t.key === "Friendly")!.samples.en).toMatch(/Team plan.*\$39 per month.*free trial/s);
      for (const t of own) for (const text of Object.values(t.samples)) expect(shopWordIn(text), text).toBeNull();
      const none = await samples(`starter=${SOFTWARE}&country=Spain`);
      expect(JSON.stringify(none)).toMatch(/our newest feature/i);
      expect(JSON.stringify(none)).not.toMatch(/€|\d/);
      expect((await samples("starter=fashion&country=Spain&product=Linen%20Shirt&price=45")).find((t) => t.key === "Friendly")!.samples.en).toMatch(/Linen Shirt just landed! Only .*45/);
    });

    it("screenshots are read as plans or features: never a price, a trial, a colour or a material (AI off and on)", async () => {
      const me = await signUp(off.app);
      const [g] = (await me.agent.post("/v1/onboarding/analyse-photos", { starterId: SOFTWARE, groups: [{ key: "g1", color: "#123456" }], offset: 0 })).json();
      expect(g).toMatchObject({ key: "g1", ai: { colorName: "", material: null } });
      expect(g.description.length).toBeGreaterThan(10);
      for (const f of ["price", "billingPeriod", "linkKind", "stock", "sizes", "sku"]) expect(g).not.toHaveProperty(f);
      // with the AI: the workspace has no type yet during setup, so the one picked there decides how the picture is read
      const ai = await signUp(h.app);
      const shot = await upload(h, ai.agent, PNG, "image/png", "image");
      const before = h.ai!.fake.calls.length;
      const [r] = (await ai.agent.post("/v1/onboarding/analyse-photos", { starterId: SOFTWARE, groups: [{ key: "g1", color: null, mediaIds: [shot.id] }], offset: 0 })).json();
      const call = h.ai!.fake.calls.slice(before).find((c) => c.task === "photo.read")!;
      expect(call.req.promptVersion).toBe("photo-2");
      expect(call.req.system).toMatch(/screenshot/i);
      expect(r).toMatchObject({ key: "g1", shape: kind.product.art, ai: { colorName: "", material: null } });
      expect(r.name).toBeTruthy();
      expect(r).not.toHaveProperty("price");
    });

    it("finishing makes the workspace, its plans and a first week with the software pillars and no shop wording", async () => {
      const me = await signUp(off.app, { timezone: "America/Chicago", locale: "en-US" });
      const d = onboardingDraft({
        starterId: SOFTWARE, name: "Plainboard", city: "", country: "United States", captions: ["en", "es"], special: ["Free trial", "Works on phone"], buyers: ["Teams"], tone: "Friendly",
        products: [plan({ sizes: "S–L", sku: "X-1", availability: "out" }), feature()],
      });
      expect((await me.agent.put("/v1/onboarding/draft", d)).json()).toEqual({ saved: true });
      expect(OnboardingOutSchema.parse((await me.agent.get("/v1/onboarding")).json()).draft).toMatchObject({ starterId: SOFTWARE, products: [{ billingPeriod: "month", linkKind: "trial" }, { linkKind: "signup" }] });
      const items = ((await me.agent.post("/v1/onboarding/first-plan", d)).json() as unknown[]).map((p) => PlanItemSchema.parse(p));
      expect(items.length).toBeGreaterThan(4);
      for (const i of items) {
        expect(kind.planner.pillars, i.pillar).toContain(i.pillar);
        expect(shopWordIn(i.title), i.title).toBeNull();
      }
      const done = await me.agent.post("/v1/onboarding/finish", d);
      expect(done.json(), done.body).toEqual({ next: "/app" });

      const ws = WorkspaceSchema.parse((await me.agent.get("/v1/workspace")).json());
      expect(ws).toMatchObject({ name: "Plainboard", category: SOFTWARE });
      expect(ws.brand.ctas.length).toBeGreaterThan(0);
      expect(ws.brand.ctas.join(" ")).toMatch(/free trial/i);
      for (const c of ws.brand.ctas) expect(shopWordIn(c), c).toBeNull();
      const list = ((await me.agent.get("/v1/products")).json() as unknown[]).map((p) => ProductSchema.parse(p));
      // a plan has no stock, sizes or code, whatever an earlier business type left in the draft
      expect(list.find((p) => p.name === "Team plan")).toMatchObject({ price: 39, priceKnown: true, billingPeriod: "month", linkKind: "trial", url: "https://plainboard.example/trial", stock: null, sizes: "", sku: "" });
      const f = list.find((p) => p.name === "Shared calendar")!;
      expect(f).toMatchObject({ priceKnown: false, linkKind: "signup", url: "https://plainboard.example/signup" });
      expect(f.billingPeriod).toBeUndefined();

      const week = await posts(me.agent);
      expect(week.length).toBe(items.length);
      expect(week.map((p) => p.title).sort()).toEqual(items.map((i) => i.title).sort());
      expect(week.filter((p) => p.productId).length).toBeGreaterThan(0);
      for (const p of week) expect(kind.planner.pillars, p.pillar).toContain(p.pillar);

      // the research and the next week, still without the AI
      expect((await finishJob(off, me.agent, await me.agent.post("/v1/research/run", {}))).status).toBe("done");
      const r = ResearchReportSchema.parse((await me.agent.get("/v1/research")).json());
      for (const i of r.top.ideas) expect(shopWordIn(i), i).toBeNull();
      expect(r.mix.map((m) => m.pillar)).toEqual(expect.arrayContaining(["Feature spotlight", "How-to"]));
      const next = await finishJob(off, me.agent, await me.agent.post("/v1/posts/generate-week", { date: day(off, 8) }));
      expect(next.result).toMatchObject({ by: "rules" });
      const made = (await posts(me.agent)).filter((p) => (next.result as { postIds: string[] }).postIds.includes(p.id));
      expect(made.length).toBeGreaterThan(3);
      for (const p of made) {
        expect(kind.planner.pillars, p.pillar).toContain(p.pillar);
        expect(shopWordIn(p.title), p.title).toBeNull();
      }
    });

    it("a shop's setup is as it was: goods with their code, no calls to action of its own, no software fields", async () => {
      const me = await signUp(off.app);
      const d = onboardingDraft({ products: [plan({ name: "Linen Shirt", category: "Shirt", price: 45, sku: "LS-1", sizes: "S–L", url: "any text", billingPeriod: "month", linkKind: "trial" })] });
      expect((await me.agent.post("/v1/onboarding/finish", d)).json()).toEqual({ next: "/app" });
      const [p] = ((await me.agent.get("/v1/products")).json() as unknown[]).map((x) => ProductSchema.parse(x));
      expect(p).toMatchObject({ name: "Linen Shirt", sku: "LS-1", sizes: "S–L", url: "any text", stock: null });
      expect(p).not.toHaveProperty("billingPeriod");
      expect(p).not.toHaveProperty("linkKind");
      expect(WorkspaceSchema.parse((await me.agent.get("/v1/workspace")).json()).brand.ctas).toEqual([]);
      for (const x of await posts(me.agent)) expect(businessKind("fashion").planner.pillars).toContain(x.pillar);
    });
  });

  describe("plans and features", () => {
    it("a plan keeps its link and billing period; the price is optional; a link must be a web address", async () => {
      const t = await team(off, SOFTWARE);
      const ed = t.as("editor");
      const made = await ed.post("/v1/products", input({ url: "plainboard.example/trial", billingPeriod: "month", linkKind: "trial", stock: 3, sizes: "S", sku: "X" }));
      expect(made.statusCode, made.body).toBe(200);
      const p = ProductSchema.parse(made.json());
      expect(p).toMatchObject({ price: 39, priceKnown: true, billingPeriod: "month", linkKind: "trial", url: "https://plainboard.example/trial", stock: null, sizes: "", sku: "" });
      expect(ProductSchema.parse((await ed.get(`/v1/products/${p.id}`)).json())).toEqual(p);

      const bad = await ed.post("/v1/products", input({ name: "Broken", url: "sign up here" }));
      expect(bad.statusCode).toBe(422);
      expect(bad.json().error).toMatchObject({ fields: { url: "invalid" }, message: expect.stringMatching(/web address/) });
      expect((await ed.post("/v1/products", input({ name: "Odd", billingPeriod: "week" }))).statusCode).toBe(422);
      expect((await ed.post("/v1/products", input({ name: " " }))).json().error.message).toBe(kind.words.item.nameError);

      // a feature without a price of its own; its price later, with the period; then free
      const f = ProductSchema.parse((await ed.post("/v1/products", input({ name: "Shared calendar", price: 0, priceKnown: false, billingPeriod: "month", linkKind: "demo" }))).json());
      expect(f).toMatchObject({ priceKnown: false, linkKind: "demo" });
      expect(f.billingPeriod).toBeUndefined();
      expect(ProductSchema.parse((await ed.patch(`/v1/products/${f.id}`, { price: 120, billingPeriod: "year" })).json())).toMatchObject({ price: 120, priceKnown: true, billingPeriod: "year", linkKind: "demo" });
      const free = ProductSchema.parse((await ed.patch(`/v1/products/${f.id}`, { price: 0, priceKnown: true, linkKind: null })).json());
      expect(free).toMatchObject({ price: 0, priceKnown: true });
      expect(free.billingPeriod ?? null).toBeNull();
      expect(free.linkKind ?? null).toBeNull();
      // a change of something else leaves them alone
      expect(ProductSchema.parse((await ed.patch(`/v1/products/${p.id}`, { promote: false })).json())).toMatchObject({ promote: false, billingPeriod: "month", linkKind: "trial" });
      expect(await audits(off, t.ws.id)).toContain("Added product “Team plan”");
    });

    it("a shop's product takes neither field, and its answers don't have them", async () => {
      const t = await team(off, "fashion");
      const ed = t.as("editor");
      const no = await ed.post("/v1/products", input({ name: "Linen Dress", billingPeriod: "month" }));
      expect(no.statusCode).toBe(422);
      expect(no.json().error).toMatchObject({ fields: { billingPeriod: "kind" } });
      expect((await ed.post("/v1/products", input({ name: "Linen Dress", linkKind: "trial" }))).json().error).toMatchObject({ fields: { linkKind: "kind" } });
      const p = (await ed.post("/v1/products", input({ name: "Linen Dress", stock: 3, sizes: "S, M", sku: "D-1", url: "any text" }))).json();
      expect(p).toMatchObject({ stock: 3, sizes: "S, M", sku: "D-1", url: "any text" });
      expect(p).not.toHaveProperty("billingPeriod");
      expect(p).not.toHaveProperty("linkKind");
    });

    it("a screenshot or a short video shows a plan; a shop's product still takes photos only", async () => {
      const clip = await makeTestVideo({ seconds: 4, width: 108, height: 192 });
      const t = await team(off, SOFTWARE);
      const ed = t.as("editor");
      const shot = await upload(off, ed, PNG, "image/png", "image");
      const tour = await upload(off, ed, clip, "video/mp4", "video");
      const p = ProductSchema.parse((await ed.post("/v1/products", input({ images: [shot.id, tour.id] }))).json());
      expect(p.images!.map((im) => im.kind ?? "image")).toEqual(["image", "video"]);
      expect(p.images![1]).toMatchObject({ id: tour.id, seconds: expect.any(Number) });
      // reading a video uses its cover; without the AI the example plans answer
      const read = (await ed.post("/v1/products/analyse-photo", { n: 0, mediaId: tour.id })).json();
      expect(read).not.toHaveProperty("price");
      expect(shopWordIn(`${read.name} ${read.description}`)).toBeNull();

      const s = await team(off, "fashion");
      const se = s.as("editor");
      const theirs = await upload(off, se, clip, "video/mp4", "video");
      expect((await se.post("/v1/products", input({ name: "Linen Dress", images: [theirs.id] }))).statusCode).toBe(422);
      expect((await se.post("/v1/products/analyse-photo", { n: 1, mediaId: theirs.id })).statusCode).toBe(422);
    }, 60_000);

    it("a workspace that changes its business type in Settings follows the new one from then on", async () => {
      const t = await team(off, "fashion");
      const ow = t.as("owner");
      expect((await ow.post("/v1/products", input({ billingPeriod: "month" }))).statusCode).toBe(422);
      expect((await ow.patch("/v1/workspace", { category: SOFTWARE })).statusCode).toBe(200);
      expect((await ow.post("/v1/products", input({ billingPeriod: "month" }))).statusCode).toBe(200);
    });
  });

  describe("campaigns", () => {
    it("a software type is accepted, with its own titles; a shop's type is refused in plain words", async () => {
      const t = await team(off, SOFTWARE);
      const a = t.as("editor");
      const p = await makeProduct(off.db.db, t.ws.id, { name: "Team plan", price: 39, stock: null, description: "A shared calendar for teams.", billingPeriod: "month", linkKind: "trial", url: "https://plainboard.example/trial" });
      const c = (type: string, over: Record<string, unknown> = {}) => ({ type, name: "Team plan week", goal: "More teams sign up", start: day(off, 2), end: day(off, 8), productIds: [p.id], platforms: ["instagram"], ...over });
      // each type in weeks of its own, so the daily posting limit doesn't thin the later ones out
      for (const [i, type] of campaignTypesFor(SOFTWARE).filter((x) => x !== "Giveaway").entries()) {
        const dates = { start: day(off, 2 + i * 10), end: day(off, 8 + i * 10) };
        const job = await finishJob(off, a, await a.post("/v1/campaigns/propose", c(type, dates)));
        const proposals = ProposedPostSchema.array().parse((job.result as { proposals: unknown }).proposals);
        expect(proposals.length, type).toBeGreaterThan(1);
        for (const x of proposals) expect(shopWordIn(x.title, "Team plan"), `${type}: ${x.title}`).toBeNull();
        const made = await a.post("/v1/campaigns", { ...c(type, dates), name: `${type} week`, proposals });
        expect(made.statusCode, `${type}: ${made.body}`).toBe(200);
        expect(CampaignSchema.parse(made.json()).name).toBe(`${type} week`);
      }
      for (const type of ["Sale", "New arrivals", "Restock"]) {
        const no = await a.post("/v1/campaigns/propose", c(type));
        expect(no.statusCode, type).toBe(422);
        expect(no.json().error.message).toMatch(new RegExp(`“${type}” isn't a campaign type for your kind of business\\. Pick one of: Launch`));
        expect((await a.post("/v1/campaigns", c(type))).statusCode).toBe(422);
      }
      expect((await a.post("/v1/campaigns/propose", c("Clearance"))).statusCode).toBe(422);
    });

    it("a free-trial campaign needs a plan people can try", async () => {
      const t = await team(off, SOFTWARE);
      const a = t.as("editor");
      const p = await makeProduct(off.db.db, t.ws.id, { name: "Team plan", price: 39, stock: null, linkKind: "signup" });
      const c = { type: "Free trial", name: "Try the Team plan", goal: "More sign-ups", start: day(off, 2), end: day(off, 8), productIds: [p.id], platforms: ["instagram"] };
      const no = await a.post("/v1/campaigns", c);
      expect(no.statusCode).toBe(422);
      expect(no.json().error.message).toMatch(/needs a plan people can try/);
      expect((await a.patch(`/v1/products/${p.id}`, { linkKind: "trial" })).statusCode).toBe(200);
      expect((await a.post("/v1/campaigns", c)).statusCode).toBe(200);
    });

    it("a shop keeps its list; a software type is refused there; a campaign made before the check stays", async () => {
      const t = await team(off, "fashion");
      const a = t.as("editor");
      const p = await makeProduct(off.db.db, t.ws.id, { name: "Linen Dress", stock: 4 });
      const c = (type: string) => ({ type, name: `${type} week`, goal: "", start: day(off, 2), end: day(off, 8), productIds: [p.id], platforms: ["instagram"] });
      const made: string[] = [];
      for (const type of ["Sale", "New arrivals", "Holiday", "Restock", "Something else"]) {
        const res = await a.post("/v1/campaigns", c(type));
        expect(res.statusCode, `${type}: ${res.body}`).toBe(200);
        made.push(CampaignSchema.parse(res.json()).id);
      }
      for (const type of ["Launch", "New feature", "Free trial", "Discount", "Webinar or event"]) {
        const no = await a.post("/v1/campaigns", c(type));
        expect(no.statusCode, type).toBe(422);
        expect(no.json().error.message).toMatch(/Pick one of: Sale, New arrivals/);
      }
      // the business type changes: its campaigns stay, open and can be edited
      expect((await t.as("owner").patch("/v1/workspace", { category: SOFTWARE })).statusCode).toBe(200);
      expect(((await a.get("/v1/campaigns")).json() as { id: string }[]).map((x) => x.id).sort()).toEqual([...made].sort());
      expect((await a.patch(`/v1/campaigns/${made[0]}`, { goal: "Changed" })).statusCode).toBe(200);
    });

    it("with the AI: the planner fills a launch by the software rules, and its unbacked and shop-worded ideas are replaced", async () => {
      const t = await team(h, SOFTWARE);
      const a = t.as("editor");
      const p = await makeProduct(h.db.db, t.ws.id, { name: "Team plan", price: 39, stock: null, linkKind: "trial", billingPeriod: "month" });
      const before = h.ai!.fake.calls.length;
      const c = { type: "Launch", name: "Team plan launch", goal: "More teams sign up", start: day(h, 2), end: day(h, 8), productIds: [p.id], platforms: ["instagram"] };
      const job = await finishJob(h, a, await a.post("/v1/campaigns/propose", c));
      expect(job.result).toMatchObject({ by: "ai" });
      const call = h.ai!.fake.calls.slice(before).find((x) => x.task === "plan.campaign")!;
      expect(call.req.promptVersion).toBe("strategy-3");
      const proposals = ProposedPostSchema.array().parse((job.result as { proposals: unknown }).proposals);
      for (const x of proposals) expect(shopWordIn(x.title, "Team plan"), x.title).toBeNull();
      expect((await a.post("/v1/campaigns", { ...c, proposals })).statusCode).toBe(200);
      // a plan sent back with a shop's words is refused, naming the word
      const shop = await a.post("/v1/campaigns", { ...c, name: "Again", proposals: proposals.map((x, i) => (i === 0 ? { ...x, title: "Back in stock this week" } : x)) });
      expect(shop.statusCode).toBe(422);
      expect(shop.json().error.message).toMatch(/shop's word/);

      const week = await finishJob(h, a, await a.post("/v1/posts/generate-week", { date: day(h, 15) }));
      expect(week.result).toMatchObject({ by: "ai" });
      const ids = (week.result as { postIds: string[] }).postIds;
      for (const x of (await posts(a)).filter((y) => ids.includes(y.id))) {
        expect(shopWordIn(x.title, "Team plan"), x.title).toBeNull();
        expect(kind.planner.pillars, x.pillar).toContain(x.pillar);
      }
    });
  });

  describe("captions, the quality gate, edits and replies", () => {
    async function withPlan(hh: Harness<MemoryObjectStore>, category = SOFTWARE) {
      const t = await team(hh, category, { website: "https://plainboard.example", about: "Planning app for small teams." });
      await withSystem(hh.db.db, (s) => s.tx.insert(schema.brandKits).values({ workspaceId: t.ws.id, ctas: ["Start your free trial"], hashtags: ["#Plainboard"] }).onConflictDoUpdate({ target: schema.brandKits.workspaceId, set: { ctas: ["Start your free trial"], hashtags: ["#Plainboard"] } }));
      const software = category === SOFTWARE;
      const product = await makeProduct(hh.db.db, t.ws.id, { name: "Team plan", category: "Plans", price: 39, priceKnown: true, stock: null, sizes: "", description: "A shared calendar and roles for up to ten people.", ...(software ? { billingPeriod: "month", linkKind: "trial", url: "https://plainboard.example/trial" } : {}) });
      const idea = await makePost(hh.db.db, t.ws.id, "idea", { productId: product.id, platforms: ["facebook", "instagram"], scheduledAt: new Date(`${TOMORROW}:00Z`), title: "Feature spotlight: Team plan", pillar: "Feature spotlight" });
      return { ...t, product, idea };
    }
    const mine = (text: string) => ({
      title: "Feature spotlight: Team plan", platforms: ["facebook", "instagram"], scheduledAt: TOMORROW,
      versions: { facebook: { captions: { en: text }, hashtags: ["#Plainboard"], ratio: "4:5" }, instagram: { captions: { en: text }, hashtags: ["#Plainboard", "#planning", "#teams"], ratio: "4:5" } },
    });
    const quality = async (a: Agent, id: string) => ((await a.get(`/v1/posts/${id}/quality`)).json() as unknown[]).map((c) => QualityCheckSchema.parse(c));

    it("Write it: the software prompt; a shop's words are taken out and the plan's own link goes under the caption", async () => {
      const t = await withPlan(h);
      const a = t.as("editor");
      const before = h.ai!.fake.calls.length;
      const job = await finishJob(h, a, await a.post(`/v1/posts/${t.idea.id}/generate`, {}));
      expect(job.status, JSON.stringify(job)).toBe("done");
      const calls = h.ai!.fake.calls.slice(before);
      expect(calls.find((c) => c.task === "post.generate")!.req.promptVersion).toBe("caption-11");
      expect(calls.find((c) => c.task === "post.review")!.req.promptVersion).toBe("review-4");
      const p = ContentItemSchema.parse((await a.get(`/v1/posts/${t.idea.id}`)).json());
      const texts = Object.values(p.versions!).flatMap((v) => Object.values(v.captions));
      expect(texts.length).toBeGreaterThan(1);
      for (const x of texts) {
        expect(shopWordIn(x), x).toBeNull();
        expect(x).toContain("plainboard.example/trial");
      }
      const sent = await a.post(`/v1/posts/${t.idea.id}/submit`, { title: p.title, platforms: p.platforms, versions: p.versions, scheduledAt: p.scheduledAt });
      expect(sent.statusCode, sent.body).toBe(200);
    });

    it("a shop's words refuse the submit (the draft kept) and the gate says which; a shop has no such line", async () => {
      const t = await withPlan(off);
      const a = t.as("editor");
      const no = await a.post(`/v1/posts/${t.idea.id}/submit`, mine("The Team plan is back in stock. Visit our shop today. Start your free trial."));
      expect(no.statusCode).toBe(422);
      expect(no.json().error.message).toMatch(/No shop words/);
      const checks = await quality(a, t.idea.id);
      expect(checks).toContainEqual(expect.objectContaining({ label: "No shop words", status: "fail", note: expect.stringMatching(/in stock|visit our shop/i) }));
      // the plan's own trial is a fact, not an offer somebody must set
      expect(checks.find((c) => c.label === "Only offers you set")?.status).toBe("pass");
      const fine = await a.post(`/v1/posts/${t.idea.id}/submit`, mine("See your whole team's week in one calendar. $39 per month. Start your free trial."));
      expect(fine.statusCode, fine.body).toBe(200);
      expect(await quality(a, t.idea.id)).toContainEqual(expect.objectContaining({ label: "No shop words", status: "pass" }));

      const s = await withPlan(off, "fashion");
      const shop = await s.as("editor").post(`/v1/posts/${s.idea.id}/submit`, mine("Back in stock. Visit our shop today for the Team plan."));
      expect(shop.statusCode, shop.body).toBe(200);
      expect((await quality(s.as("editor"), s.idea.id)).some((c) => c.label === "No shop words")).toBe(false);
    });

    it("a trial the plan doesn't have, or a length nobody gave, is refused", async () => {
      const t = await withPlan(off);
      const a = t.as("editor");
      const long = await a.post(`/v1/posts/${t.idea.id}/submit`, mine("Plan the week with your team. Start your 30-day free trial."));
      expect(long.statusCode).toBe(422);
      expect(long.json().error.message).toMatch(/Only offers you set/);
      expect(await quality(a, t.idea.id)).toContainEqual(expect.objectContaining({ status: "fail", note: expect.stringMatching(/30.*doesn't give that trial length/) }));
      await withSystem(off.db.db, (s) => s.tx.insert(schema.brandKits).values({ workspaceId: t.ws.id, ctas: ["Sign up today"] }).onConflictDoUpdate({ target: schema.brandKits.workspaceId, set: { ctas: ["Sign up today"] } }));
      expect((await a.patch(`/v1/products/${t.product.id}`, { linkKind: "signup" })).statusCode).toBe(200);
      expect((await a.post(`/v1/posts/${t.idea.id}/submit`, mine("Plan the week with your team. Start your free trial."))).statusCode).toBe(422);
    });

    it("the call to action follows what the plan's link opens: over a sign-up page a trial to start is refused, and the AI asks people to sign up", async () => {
      // the business has a trial (its own call to action says so); this plan's link opens the sign-up page
      const t = await withPlan(off);
      const a = t.as("editor");
      expect((await a.patch(`/v1/products/${t.product.id}`, { linkKind: "signup" })).statusCode).toBe(200);
      const no = await a.post(`/v1/posts/${t.idea.id}/submit`, mine("Plan the week with your team. Start your free trial."));
      expect(no.statusCode).toBe(422);
      expect(no.json().error.message).toMatch(/Call to action fits the link/);
      const checks = await quality(a, t.idea.id);
      expect(checks).toContainEqual(expect.objectContaining({ label: "Call to action fits the link", status: "fail", note: expect.stringContaining("Use “Sign up to get started.”") }));
      expect(checks.find((c) => c.label === "Only offers you set")?.status).toBe("pass");
      const fine = await a.post(`/v1/posts/${t.idea.id}/submit`, mine("Plan the week with your team. Every plan has a free trial. Sign up today."));
      expect(fine.statusCode, fine.body).toBe(200);
      expect(await quality(a, t.idea.id)).toContainEqual(expect.objectContaining({ label: "Call to action fits the link", status: "pass" }));

      const w = await withPlan(h);
      expect((await w.as("editor").patch(`/v1/products/${w.product.id}`, { linkKind: "signup" })).statusCode).toBe(200);
      const job = await finishJob(h, w.as("editor"), await w.as("editor").post(`/v1/posts/${w.idea.id}/generate`, {}));
      expect(job.status, JSON.stringify(job)).toBe("done");
      const p = ContentItemSchema.parse((await w.as("editor").get(`/v1/posts/${w.idea.id}`)).json());
      const texts = Object.values(p.versions!).flatMap((v) => Object.values(v.captions));
      expect(texts.length).toBeGreaterThan(1);
      for (const x of texts) {
        expect(x).toContain("Sign up to get started.");
        expect(x).not.toMatch(/free trial/i);
      }
    });

    it("“Add price” writes the price with its period; a free plan adds none", async () => {
      const t = await withPlan(off);
      const a = t.as("editor");
      const r = (await a.post("/v1/posts/rewrite", { text: "Plan the week with your team.", kind: "price", productId: t.product.id, lang: "en" })).json();
      expect(r.text).toBe("Plan the week with your team. $39 per month.");
      expect((await a.patch(`/v1/products/${t.product.id}`, { price: 0, priceKnown: true })).statusCode).toBe(200);
      expect((await a.post("/v1/posts/rewrite", { text: "Plan the week with your team.", kind: "price", productId: t.product.id, lang: "en" })).json().text).toBe("Plan the week with your team.");
    });

    it("an edit changes the words and leaves the plan's link line where it is: in the editor and on Telegram, with the AI and without", async () => {
      const words = "Plan the week in one place. Your whole team sees who does what, on the phone and at the desk. Every change shows up at once.";
      let update = 990_000;
      for (const [hh, chat] of [[off, 99_001], [h, 99_002]] as const) {
        const t = await withPlan(hh);
        const ow = t.as("owner");
        const link = "https://plainboard.example/trial";
        const shorter = (await ow.post("/v1/posts/rewrite", { text: `${words}\n\n${link}`, kind: "shorter", productId: t.product.id, lang: "en" })).json().text as string;
        expect(shorter.length).toBeLessThan(words.length);
        expect(shorter.trimEnd().endsWith(`\n\n${link}`), shorter).toBe(true);

        // the same change typed to the bot about the post it just showed
        const hook = (body: object) => hh.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: { update_id: update++, ...body } });
        const say = (text: string) => hook({ message: { message_id: update, chat: { id: chat, type: "private" }, from: { id: chat, first_name: "T" }, text } });
        await say(`/start ${(await ow.post("/v1/telegram/link-code")).json().code}`);
        const sent = await ow.post(`/v1/posts/${t.idea.id}/submit`, mine(`${words}\n\nplainboard.example/trial`));
        expect(sent.statusCode, sent.body).toBe(200);
        await say("make it shorter");
        const p = ContentItemSchema.parse((await ow.get(`/v1/posts/${t.idea.id}`)).json());
        expect(p.captions.en, hh.tg.to(chat).at(-1)?.text).not.toContain("Every change shows up at once.\n");
        expect(p.captions.en!.length).toBeLessThan(words.length);
        expect(p.captions.en!.split("\n").at(-1)).toMatch(/^(https:\/\/)?plainboard\.example\/trial$/);
        expect(shopWordIn(p.captions.en!)).toBeNull();
      }
    });

    it("a comment reply with a shop's words is refused; one about the trial the plan has may go out", async () => {
      const t = await withPlan(off);
      const add = (text: string) => withWorkspace(off.db.db, t.ws.id, async (s) => (await commentsRepo.addNew(s, [{ platform: "facebook", key: `k-${Math.random()}`, externalId: "c1", postId: t.idea.id, postUrl: "https://www.facebook.com/1/posts/1", author: "Jane", text, commentedAt: null, readAt: off.clock.now(), status: "suggested", suggestion: "Thank you!" }]))[0]);
      const c = await add("Can I try it?");
      const no = await t.as("owner").post(`/v1/comments/${c.id}/approve`, { text: "Yes! It's in stock, come to our shop." });
      expect(no.statusCode).toBe(422);
      expect(no.json().error.message).toMatch(/shop's words/);
      const ok = await t.as("owner").post(`/v1/comments/${c.id}/approve`, { text: "Yes, there is a free trial. Take a look!" });
      expect(ok.statusCode, ok.body).toBe(200);
    });
  });
});
