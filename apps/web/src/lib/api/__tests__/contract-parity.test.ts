/* The mock and the real API answer in the same shape: what the mock returns for the B3 and B4 areas parses with the shared
   contract schemas the server validates against (api.md §2). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuditEventSchema, ClientWorkspaceSchema, ClientsOverviewSchema, ExportSchema, FinishOutSchema, IdOutSchema, MemberSchema, NotificationSchema, OnboardingDraftSchema,
  OnboardingOutSchema, PhotoSuggestionSchema, PlanItemSchema, PlansOutSchema, ProductSchema, QuietHoursSchema, RegionSchema, SavedOutSchema, SetRoleOutSchema,
  SettingsSchema, ToneSampleSchema, WorkspaceSchema, MediaAssetSchema,
  AutomationRulesSchema, CampaignSchema, ClockSchema, ContentItemSchema, PostCountsSchema, ProposedPostSchema, QualityCheckSchema, ResearchReportSchema, VideoProjectSchema,
  AiJobSchema, AiUsageSchema, WebsiteSuggestionSchema,
  ApproveManyOutSchema, SocialAccountSchema, PublishJobSchema, ConnectOutSchema, OAuthCandidateSchema, AddAccountOutSchema,
  BrowserStatusSchema, PairCodeOutSchema, ScanOutSchema, IdOutSchema as BrowserIdOut,
  TrendStatusSchema, TrendSuggestionSchema, TrendCheckViewSchema,
  AnalyticsSchema,
  AnnouncementSchema, BillingViewSchema, PublicSettingsSchema,
  adminRouteById, adminRoutes,
} from "@contentbee/shared/contract";
import { readInsightsNow, readTrendPage, runTrendCheckNow, stopInsightsCheckpoint, stopTrendsCheckpoint } from "@/mocks/scenario";
import { registry } from "@contentbee/shared/platforms/registry";
import { accountLabelFor, needsNotice } from "@contentbee/shared/rules/browser-route";
import { defaultNotify } from "@contentbee/shared/rules/notify";
import type { OnboardingDraft } from "@contentbee/shared/types";
import { mockApi } from "@/mocks/api";
import { resetDb } from "@/mocks/state";

describe("mock ↔ contract parity (B3 areas)", () => {
  beforeEach(() => resetDb());

  it("members", async () => {
    MemberSchema.array().parse(await mockApi.members.list());
    const invited = MemberSchema.parse(await mockApi.members.invite({ email: "new.person@shop.example", role: "editor", telegram: false }));
    const list = await mockApi.members.list();
    const editor = list.find((m) => m.role === "editor" && !m.invited && m.id !== invited.id)!;
    SetRoleOutSchema.parse(await mockApi.members.setRole(editor.id, "viewer"));
  });

  it("workspace", async () => {
    WorkspaceSchema.parse(await mockApi.workspace.get());
    WorkspaceSchema.parse(await mockApi.workspace.update({ city: "Porto" }));
    WorkspaceSchema.parse(await mockApi.workspace.pause("forever"));
    WorkspaceSchema.parse(await mockApi.workspace.resume());
  });

  it("clients", async () => {
    ClientWorkspaceSchema.array().parse(await mockApi.clients.list());
    expect(ClientsOverviewSchema.parse(await mockApi.clients.overview()).limit).toBeGreaterThan(0);
  });
});

describe("mock ↔ contract parity (B4 areas)", () => {
  beforeEach(() => resetDb());

  it("products", async () => {
    const list = ProductSchema.array().parse(await mockApi.products.list());
    ProductSchema.parse(await mockApi.products.get(list[0].id));
    const p = ProductSchema.parse(await mockApi.products.create({ name: "Mug", category: "Home", price: 5, sizes: "", stock: 2, color: "#000000", shape: "box", tags: [] }));
    ProductSchema.parse(await mockApi.products.update(p.id, { price: 6 }));
    expect(IdOutSchema.parse(await mockApi.products.remove(p.id)).id).toBe(p.id);
    ProductSchema.parse(await mockApi.products.restore(p, 0));
    PhotoSuggestionSchema.parse(await mockApi.products.analysePhoto(0));
  });

  it("settings, notifications, audit, regions, plans", async () => {
    const s = SettingsSchema.parse(await mockApi.settings.get());
    expect(Object.keys(s.notify).sort()).toEqual(Object.keys(defaultNotify()).sort());
    SettingsSchema.shape.notify.parse(await mockApi.settings.setNotify("published", "email", true));
    QuietHoursSchema.parse(await mockApi.settings.setQuietHours({ on: false, from: "22:00", to: "07:00" }));
    WorkspaceSchema.parse(await mockApi.settings.setCountry("Spain"));
    WorkspaceSchema.parse(await mockApi.settings.saveWorkspace({ city: "Madrid" }, "the city"));
    ExportSchema.parse(await mockApi.settings.exportAll());
    NotificationSchema.array().parse(await mockApi.notifications.list());
    NotificationSchema.array().parse(await mockApi.notifications.markAllRead());
    AuditEventSchema.array().parse(await mockApi.audit.list());
    RegionSchema.array().parse(await mockApi.regions.list());
    PlansOutSchema.parse(await mockApi.plans.list());
  });

  it("onboarding", async () => {
    const o = OnboardingOutSchema.parse(await mockApi.onboarding.get());
    ToneSampleSchema.array().parse(await mockApi.onboarding.toneSamples(o.starters[0].id, "Spain"));
    const draft = OnboardingDraftSchema.parse({
      step: 6, starterId: o.starters[0].id, name: "Shop", city: "Leeds", country: "United Kingdom", captions: ["en"], special: [], who: "Everyone", ages: [], buyers: [],
      palette: [{ hex: "#C2477A", role: "primary" }], suggested: [], logoAuto: false, tone: "Friendly", products: [], accounts: {}, telegram: false, modes: {},
    }) as OnboardingDraft;
    SavedOutSchema.parse(await mockApi.onboarding.saveDraft(draft));
    PlanItemSchema.array().parse(await mockApi.onboarding.firstPlan(draft));
    FinishOutSchema.parse(await mockApi.onboarding.finish(draft));
  });
});

describe("mock ↔ contract parity (B5 media)", () => {
  beforeEach(() => resetDb());

  it("media: upload, list, get, remove; product photos and the brand kit logo", async () => {
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "shirt.jpg", { type: "image/jpeg" });
    const m = MediaAssetSchema.parse(await mockApi.media.upload(file, "image"));
    expect(m).toMatchObject({ status: "ready", name: "shirt.jpg", kind: "image" });
    expect(MediaAssetSchema.array().parse(await mockApi.media.list("image")).map((x) => x.id)).toEqual([m.id]);
    MediaAssetSchema.parse(await mockApi.media.get(m.id));
    await expect(mockApi.media.upload(new File(["x"], "a.gif", { type: "image/gif" }), "image")).rejects.toThrow(/JPG, PNG or WebP/);

    const img = { id: m.id, src: m.src, thumb: m.thumb, name: m.name };
    const p = ProductSchema.parse(await mockApi.products.create({ name: "Shirt", category: "Tops", price: 5, sizes: "", stock: 2, color: "#000000", shape: "box", tags: [], images: [img] }));
    expect(p.images).toEqual([img]);
    const ws = WorkspaceSchema.parse(await mockApi.workspace.update({ brand: { ...(await mockApi.workspace.get()).brand, logo: img } }));
    expect(ws.brand.logo?.id).toBe(m.id);
    expect(IdOutSchema.parse(await mockApi.media.remove(m.id)).id).toBe(m.id);
    expect(await mockApi.media.list()).toEqual([]);
  });
});

describe("mock ↔ contract parity (B6 posts, planning, automation)", () => {
  beforeEach(() => resetDb());

  it("posts: list, counts, quality, approve, reject, bulk, reschedule, create, save", async () => {
    ClockSchema.parse(await mockApi.clock.now());
    const posts = ContentItemSchema.array().parse(await mockApi.posts.list());
    PostCountsSchema.parse(await mockApi.posts.counts());
    const review = posts.filter((p) => p.status === "review");
    QualityCheckSchema.array().parse(await mockApi.posts.qualityChecks(review[0].id));
    ApproveManyOutSchema.parse(await mockApi.posts.approveMany(review.map((p) => p.id)));
    const made = ContentItemSchema.parse(await mockApi.posts.create({ start: "blank" }));
    ContentItemSchema.parse(await mockApi.posts.save(made.id, { title: "Hello", platforms: made.platforms, versions: {}, scheduledAt: made.scheduledAt }));
    ContentItemSchema.array().parse((await mockApi.posts.generateWeek(made.scheduledAt.slice(0, 10))).posts);
    // A2: Write it (the stand-in's options) and swapping an option, in the server's shape.
    const idea = posts.find((p) => p.status === "idea" && p.productId)!;
    const written = ContentItemSchema.parse(await mockApi.posts.generate(idea.id));
    expect(written.status).toBe("draft");
    expect(written.ai!.versions[written.platforms[0]]!.captions.en.options.length).toBe(3);
    const swapped = ContentItemSchema.parse(await mockApi.posts.useOption(idea.id, { platform: written.platforms[0], lang: "en", index: 2 }));
    expect(swapped.versions![written.platforms[0]]!.captions.en).toBe(written.ai!.versions[written.platforms[0]]!.captions.en.options[2].text);
    // A3: the stand-in fills every caption language; the gate's review in the server's shape.
    for (const l of Object.keys(written.captions)) expect(written.ai!.versions[written.platforms[0]]!.captions[l]?.options.length, l).toBeGreaterThan(0);
    const reviewed = ContentItemSchema.parse(await mockApi.posts.review(idea.id));
    expect(reviewed.review?.textHash).toBeTruthy();
    expect(reviewed.score).toBeGreaterThan(0);
  });

  it("campaigns, research, automation and video", async () => {
    const camps = CampaignSchema.array().parse(await mockApi.campaigns.list());
    const input = { type: "Sale" as const, name: "Parity", goal: "", start: camps[0].start > "2026-04-06" ? camps[0].start : "2026-04-10", end: "2026-04-16", productIds: camps[0].productIds, platforms: camps[0].platforms };
    const plan = ProposedPostSchema.array().parse(await mockApi.campaigns.propose(input));
    CampaignSchema.parse(await mockApi.campaigns.create(input, plan));
    ResearchReportSchema.parse(await mockApi.research.get());
    AutomationRulesSchema.parse(await mockApi.automation.get());
    const [post] = await mockApi.posts.list();
    VideoProjectSchema.parse(await mockApi.video.get(post.id));
  });
});

describe("mock ↔ contract parity (B7 accounts and publishing)", () => {
  beforeEach(() => resetDb());

  it("accounts: list, connect, the picks (without the server's pendingId), add, reconnect", async () => {
    const list = SocialAccountSchema.array().parse(await mockApi.accounts.list());
    const c = ConnectOutSchema.parse(await mockApi.accounts.connect("instagram"));
    const picks = await mockApi.accounts.completeConnect("instagram", c.state, "ok");
    OAuthCandidateSchema.omit({ pendingId: true }).array().parse(picks);
    const a = picks[0];
    AddAccountOutSchema.parse(await mockApi.accounts.add({ platform: a.platform, name: a.name, handle: a.handle, accountType: "Business account", followers: a.followers, tokenExpiresAt: a.token.expiresAt ?? "" }));
    SocialAccountSchema.parse(await mockApi.accounts.reconnect(list[0].id));
  });

  it("publishing: jobs, start and retry", async () => {
    const jobs = PublishJobSchema.array().parse(await mockApi.publishing.jobs());
    const [post] = (await mockApi.posts.list()).filter((p) => p.status === "scheduled");
    ContentItemSchema.parse(await mockApi.publishing.start(post.id));
    const failed = jobs.find((j) => j.state === "failed")!;
    PublishJobSchema.parse(await mockApi.publishing.retry(failed.id));
    expect(mockApi.publishing.serverRuns).toBe(false);
  });
});

describe("mock ↔ contract parity (X1 browser route)", () => {
  beforeEach(() => resetDb());

  it("status, route with the notice, pairing code, the fake extension pairs, scan, link, pause, disconnect", async () => {
    const s0 = BrowserStatusSchema.parse(await mockApi.browser.status());
    expect(s0.route).toBe("api");
    await expect(mockApi.browser.pairCode()).rejects.toThrow(/I understand/);
    await expect(mockApi.browser.setRoute({ route: "browser" })).rejects.toThrow(/I understand/);
    expect(BrowserStatusSchema.parse(await mockApi.browser.setRoute({ route: "browser", understood: true })).route).toBe("browser");
    const c = PairCodeOutSchema.parse(await mockApi.browser.pairCode());
    expect(c.code).toMatch(/^TB-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 5_000);
    const s1 = BrowserStatusSchema.parse(await mockApi.browser.status());
    vi.useRealTimers();
    expect(s1.devices).toHaveLength(1);
    expect(s1.candidates.length).toBeGreaterThan(0);
    ScanOutSchema.parse(await mockApi.browser.scan());
    const cand = s1.candidates[0];
    const acc = AddAccountOutSchema.parse(await mockApi.browser.link({ platform: cand.platform, externalId: cand.id }));
    expect(acc.link).toBe("browser");
    expect(BrowserStatusSchema.parse(await mockApi.browser.pause(true)).paused).toBe(true);
    BrowserIdOut.parse(await mockApi.browser.disconnect(s1.devices[0].id));
    expect(BrowserStatusSchema.parse(await mockApi.browser.status()).devices).toHaveLength(0);
  });

  it("(LI1) a platform with its own notice: nothing opens it before the notice, then a look there lists its accounts", async () => {
    const own = registry.enabled().filter((m) => needsNotice(m.id));
    expect(own.length).toBeGreaterThan(0);
    for (const m of own) {
      resetDb();
      const p = m.id;
      const later = async (ms: number) => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(Date.now() + ms);
        const s = BrowserStatusSchema.parse(await mockApi.browser.status());
        vi.useRealTimers();
        return s;
      };
      expect(BrowserStatusSchema.parse(await mockApi.browser.status())).toMatchObject({ notices: {}, ackAt: null });
      await expect(mockApi.browser.scan({ platform: p })).rejects.toThrow(`Read the notice about ${m.name} and tick “I understand” first.`);
      await expect(mockApi.browser.link({ platform: p, externalId: `demo-${p}-page` })).rejects.toThrow(/I understand/);
      const s0 = BrowserStatusSchema.parse(await mockApi.browser.acceptNotice({ platform: p, understood: true }));
      expect(s0.notices[p]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(s0.ackAt).toBeNull(); // the notice about the other platforms is still to be read
      await expect(mockApi.browser.setRoute({ route: "browser" })).rejects.toThrow(/I understand/);
      // its notice is enough to pair a browser, and a paired browser hasn't looked there yet
      PairCodeOutSchema.parse(await mockApi.browser.pairCode());
      const s1 = await later(5_000);
      expect(s1.devices).toHaveLength(1);
      expect(s1.candidates).toEqual([]);
      expect(s1.devices[0].loggedIn).toEqual({});
      // nor anywhere else: this notice covers only its own platform
      await expect(mockApi.browser.scan()).rejects.toThrow("Read the notice about posting from your browser and tick “I understand” first.");
      const other = registry.enabled().find((x) => !needsNotice(x.id))!;
      await expect(mockApi.browser.link({ platform: other.id, externalId: `demo-${other.id}` })).rejects.toThrow(/posting from your browser/);
      ScanOutSchema.parse(await mockApi.browser.scan({ platform: p }));
      expect(BrowserStatusSchema.parse(await mockApi.browser.status()).jobs[0]).toMatchObject({ kind: "listAccounts", platform: p, state: "sent" });
      const s2 = await later(5_000);
      expect(s2.jobs[0]).toMatchObject({ kind: "listAccounts", platform: p, state: "done" });
      const mine = s2.candidates.filter((c) => c.platform === p);
      expect(mine.map((c) => c.accountType)).toEqual(m.accountTypes);
      const acc = AddAccountOutSchema.parse(await mockApi.browser.link({ platform: p, externalId: mine[1].id }));
      expect(acc).toMatchObject({ platform: p, link: "browser", accountType: accountLabelFor(m, mine[1].accountType) });
      expect(BrowserStatusSchema.parse(await mockApi.browser.status()).candidates.filter((c) => c.linked).map((c) => c.id)).toEqual([mine[1].id]);
      // connected now, so the general look goes there; the others join once the general notice is accepted
      ScanOutSchema.parse(await mockApi.browser.scan());
      expect(new Set((await later(5_000)).candidates.map((c) => c.platform))).toEqual(new Set([p]));
      const all = BrowserStatusSchema.parse(await mockApi.browser.setRoute({ route: "browser", understood: true }));
      expect(all.candidates.some((c) => c.platform === other.id)).toBe(true);
    }
    const plain = registry.enabled().find((m) => !needsNotice(m.id))!;
    await expect(mockApi.browser.acceptNotice({ platform: plain.id, understood: true })).rejects.toThrow(`${plain.name} has no notice of its own.`);
  });
});

describe("mock ↔ contract parity (R1 trend reading)", () => {
  beforeEach(() => resetDb());

  it("status, suggestions, picks with their limits, a demo read shown on Research, a checkpoint stop and Resume", async () => {
    const s0 = TrendStatusSchema.parse(await mockApi.trends.get());
    expect(s0).toMatchObject({ on: false, wait: "off", dailyLimit: 30, platforms: { hashtag: ["instagram"] } });
    const sug = TrendSuggestionSchema.parse(await mockApi.trends.suggest());
    expect(sug.by).toBe("rules");
    await expect(mockApi.trends.save({ on: true, picks: { hashtags: ["a1"], competitors: [] } })).rejects.toThrow(/at least 5 hashtags/);
    const picks = { hashtags: ["bread", "cake", "bakery", "sourdough", "pastry"], competitors: [{ platform: "instagram" as const, handle: "rival" }, { platform: "facebook" as const, handle: "rivalpage" }] };
    const on = TrendStatusSchema.parse(await mockApi.trends.save({ on: true, picks }));
    expect(on.progress).toEqual({ read: 0, total: 8 });
    expect(readTrendPage().ok).toBe(true);
    const report = ResearchReportSchema.parse(await mockApi.research.get());
    expect(report.signals?.[0]).toMatchObject({ title: expect.stringMatching(/ on /), posts: expect.any(Number) });
    expect(stopTrendsCheckpoint().ok).toBe(true);
    const stopped = TrendStatusSchema.parse(await mockApi.trends.get());
    expect(stopped.stops.map((x) => x.platform)).toEqual(["instagram"]);
    expect((await mockApi.notifications.list())[0]).toMatchObject({ kind: "trends_stopped" });
    expect(TrendStatusSchema.parse(await mockApi.trends.resume("instagram")).stops).toEqual([]);
  });
});

describe("mock ↔ contract parity (R3 the trend check)", () => {
  beforeEach(() => resetDb());

  it("Check now with two strong pages: one extra post for review (marked as the trend check's), the same window again makes none; the switch off refuses", async () => {
    const s0 = TrendStatusSchema.parse(await mockApi.trends.get());
    expect(s0.check).toMatchObject({ on: true, last: null });
    expect(ResearchReportSchema.parse(await mockApi.research.get()).trendCheck).toMatchObject({ on: true, last: null });
    // nothing read yet: no extra post, and why
    expect(TrendCheckViewSchema.parse(await mockApi.trends.check()).last).toMatchObject({ outcome: "none", text: expect.stringMatching(/^No platform signals/) });
    expect(runTrendCheckNow().ok).toBe(true);
    const picks = { hashtags: ["linen", "dress", "boutique", "ootd", "summer"], competitors: [{ platform: "instagram" as const, handle: "rival" }, { platform: "instagram" as const, handle: "other" }] };
    TrendStatusSchema.parse(await mockApi.trends.save({ on: true, picks }));
    expect(readTrendPage().ok).toBe(true);
    expect(readTrendPage().ok).toBe(true);
    const before = (await mockApi.posts.list({})).length;
    const r = runTrendCheckNow();
    expect(r.message).toMatch(/^Suggested an extra post for your approval/);
    const posts = await mockApi.posts.list({});
    expect(posts.length).toBe(before + 1);
    const extra = posts.filter((p) => p.plan?.trend);
    expect(extra).toHaveLength(1);
    expect(extra[0]).toMatchObject({ status: "review", platforms: ["instagram"] });
    ContentItemSchema.parse(extra[0]);
    expect(extra[0].plan!.why).toContain("reach isn't promised");
    // "Check now" in the same window: the window's check, no second post
    expect(TrendCheckViewSchema.parse(await mockApi.trends.check()).last).toMatchObject({ outcome: "suggested", postId: extra[0].id });
    expect((await mockApi.posts.list({})).filter((p) => p.plan?.trend)).toHaveLength(1);
    expect((await mockApi.notifications.list())[0]).toMatchObject({ kind: "approval_waiting", text: expect.stringMatching(/^Extra post from the trend check/) });
    // the switch off: Check now refuses (as the API's 422)
    expect(TrendStatusSchema.parse(await mockApi.trends.save({ checkOn: false })).check).toMatchObject({ on: false, next: null });
    await expect(mockApi.trends.check()).rejects.toThrow(/The trend check is off/);
  });
});

describe("mock ↔ contract parity (R2 the page's own insights)", () => {
  beforeEach(() => resetDb());

  it("its own switch (no picks needed), a row per own account, a demo read shown on Analytics with its insights and best time, a checkpoint stop and Resume", async () => {
    const s0 = TrendStatusSchema.parse(await mockApi.trends.get());
    expect(s0.insights.on).toBe(false);
    expect(s0.insights.wait).toBe("off");
    expect(readInsightsNow().ok).toBe(false);
    const on = TrendStatusSchema.parse(await mockApi.trends.save({ insightsOn: true }));
    expect(on.on).toBe(false);
    expect(on.insights.on).toBe(true);
    expect(on.insights.accounts.length).toBeGreaterThan(0);
    const p = on.insights.accounts[0].platform;
    const before = AnalyticsSchema.parse(await mockApi.analytics.get());
    expect(readInsightsNow().ok).toBe(true);
    const a = AnalyticsSchema.parse(await mockApi.analytics.get());
    const row = a.audience!.find((x) => x.platform === p)!;
    expect(row).toMatchObject({ periodDays: 28, followersChange: 42, online: expect.stringMatching(/^around /) });
    expect(a.insights.some((i) => i.key === `audience:hours:${p}` && i.label === "estimated" && i.evidence.startsWith("From your browser"))).toBe(true);
    expect(a.bestTime[p]).not.toEqual(before.bestTime[p]);
    const after = TrendStatusSchema.parse(await mockApi.trends.get());
    expect(after.insights.accounts.find((x) => x.platform === p)).toMatchObject({ lastReadAt: expect.any(String), state: "done" });
    expect(stopInsightsCheckpoint().ok).toBe(true);
    const stopped = TrendStatusSchema.parse(await mockApi.trends.get());
    expect(stopped.stops).toHaveLength(1);
    expect((await mockApi.notifications.list())[0]).toMatchObject({ kind: "trends_stopped", text: expect.stringMatching(/^Reading your insights stopped on /) });
    expect(TrendStatusSchema.parse(await mockApi.trends.resume(stopped.stops[0].platform)).stops).toEqual([]);
  });
});

describe("mock ↔ contract parity (A1: ai)", () => {
  beforeEach(() => resetDb());

  it("ai usage and website reading", async () => {
    const u = AiUsageSchema.parse(await mockApi.ai.usage());
    expect(u.month.spentMicros).toBeLessThan(u.month.capMicros);
    const job = AiJobSchema.parse(await mockApi.onboarding.readWebsite("shop.example"));
    expect(job.status).toBe("done");
    WebsiteSuggestionSchema.parse(job.result);
    expect(AiJobSchema.parse(await mockApi.ai.job(job.id)).id).toBe(job.id);
    await expect(mockApi.onboarding.readWebsite("not a site")).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("mock ↔ contract parity (AD1: admin)", () => {
  beforeEach(() => {
    resetDb();
    sessionStorage.clear();
  });
  const out = (id: string, v: unknown) => adminRouteById(`admin.${id}`)!.out.parse(v);

  it("every admin route has a mock function with its name and back (devActAs is the demo's only extra)", () => {
    const fns = Object.keys(mockApi.admin).filter((k) => k !== "devActAs").map((k) => `admin.${k}`);
    expect(fns.sort()).toEqual(adminRoutes.map((r) => r.id).sort());
  });

  it("every admin function answers in its route's shape", async () => {
    const a = mockApi.admin;
    out("me", await a.me());
    out("twoFactorSetup", await a.twoFactorSetup({ password: "my own password" }));
    out("twoFactorConfirm", await a.twoFactorConfirm("123456"));
    out("twoFactorVerify", await a.twoFactorVerify("654321"));
    out("overview", await a.overview());
    const users = out("users", await a.users({ q: "" })) as { items: { id: string; email: string }[] };
    const target = users.items.find((u) => u.id.startsWith("u-g"))!;
    out("user", await a.user(target.id));
    out("suspendUser", await a.suspendUser(target.id, "Spam reports"));
    out("restoreUser", await a.restoreUser(target.id, "Cleared"));
    const file = await a.exportUser(target.id, "Privacy request 12");
    const text = await new Promise<string>((done) => {
      const r = new FileReader();
      r.onload = () => done(String(r.result));
      r.readAsText(file.blob);
    });
    expect(file.filename).toMatch(/\.json$/);
    expect(JSON.parse(text)).toMatchObject({ user: { id: target.id } });
    out("workspaces", await a.workspaces({ page: 1 }));
    out("workspace", await a.workspace("ws1"));
    out("suspendWorkspace", await a.suspendWorkspace("ws-g2", "Spam reports"));
    out("restoreWorkspace", await a.restoreWorkspace("ws-g2", "Cleared"));
    out("startViewAs", await a.startViewAs("ws1", "Ticket 9"));
    out("endViewAs", await a.endViewAs());
    out("staff", await a.staff());
    out("addStaff", await a.addStaff({ email: target.email, roleId: "read_only", reason: "Helps with support" }));
    out("setStaffRole", await a.setStaffRole(target.id, { roleId: "support", reason: "Moved to support" }));
    out("disableStaff", await a.disableStaff(target.id, "Left"));
    out("enableStaff", await a.enableStaff(target.id, "Back"));
    out("resetStaffTwoFactor", await a.resetStaffTwoFactor(target.id, "Lost phone"));
    const roles = out("createRole", await a.createRole({ name: "Night shift", description: "", permissions: ["overview.view"], reason: "Weekend cover" })) as { roles: { id: string; name: string }[] };
    const night = roles.roles.find((r) => r.name === "Night shift")!;
    out("updateRole", await a.updateRole(night.id, { description: "Weekends", reason: "Clearer" }));
    out("deleteRole", await a.deleteRole(night.id, "Not needed"));
    await a.disableStaff(target.id, "Left again");
    out("deleteUser", await a.deleteUser(target.id, { reason: "Privacy request 13", confirmEmail: target.email }));
    out("audit", await a.audit({ action: "privacy.deleted" }));
  });

  it("(AD2) billing, plans, AI usage, system health and settings answer in their routes' shapes; a demo customer's and the demo shop's own billing alike", async () => {
    const a = mockApi.admin;
    await a.twoFactorSetup({ password: "my own password" });
    await a.twoFactorConfirm("123456");

    const list = out("subscriptions", await a.subscriptions({ status: "trialing" })) as { items: { workspaceId: string }[] };
    for (const id of [list.items[0].workspaceId, "ws1"]) out("subscription", await a.subscription(id));
    out("extendTrial", await a.extendTrial("ws-g1", { days: 7, reason: "Slow start" }));
    for (const id of ["ws-g2", "ws1"]) {
      out("cancelPlan", await a.cancelPlan(id, "They asked by email"));
      out("resumePlan", await a.resumePlan(id, "They changed their mind"));
      out("grantPosts", await a.grantPosts(id, { posts: 5, reason: "Sorry for the outage" }));
      const { invoices } = await a.subscription(id);
      out("refundInvoice", await a.refundInvoice(id, { invoice: invoices.find((i) => i.status === "paid" && i.refunded === 0)!.number, amount: 1, reason: "Billed twice" }));
    }

    const plans = out("plans", await a.plans()) as { plans: { id: string }[] };
    const growth = plans.plans.find((p) => p.id === "growth") as unknown as { month: number; year: number; posts: number; workspaces: number; seats: number; gates: never[]; features: string[] };
    const { month, year, posts, workspaces, seats, gates, features } = growth;
    out("updatePlan", await a.updatePlan("growth", { month: month + 1, year, posts, workspaces, seats, gates, features, reason: "New price" }));
    out("resetPlan", await a.resetPlan("growth", "Back again"));
    out("updateTrial", await a.updateTrial({ days: 21, posts: 15, workspaces: 1, seats: 2, researchRuns: 2, weekPlans: 2, aiCapUsd: 2, remindDays: [3, 1], reason: "Holiday offer" }));
    out("resetTrial", await a.resetTrial("Offer ended"));

    out("ai", await a.ai());
    out("ai", await a.ai({ from: "2026-04-01", to: "2026-04-06" }));
    out("system", await a.system());
    const jobs = out("jobs", await a.jobs({ queue: "publish" })) as { items: { id: string }[] };
    out("jobs", await a.jobs({ queue: "metrics", list: "stuck" }));
    out("retryJob", await a.retryJob({ queue: "publish", job: jobs.items[0].id, reason: "The database is back" }));
    out("removeJob", await a.removeJob({ queue: "publish", job: jobs.items[1].id, reason: "Too late to post" }));

    const s = out("settings", await a.settings()) as { at: string };
    out("updateSettings", await a.updateSettings({ switches: { weekly_research: false }, captionsOff: ["it"], aiAlerts: { workspaceDailyUsd: null, totalDailyUsd: 25 }, reason: "Quieter week" }));
    const banner = { text: "Hello from support", level: "info" as const, audience: "all" as const, audienceId: null, startsAt: s.at, endsAt: null, reason: "A first message" };
    const made = out("createAnnouncement", await a.createAnnouncement(banner)) as { announcements: { id: string; text: string }[] };
    const id = made.announcements.find((x) => x.text === banner.text)!.id;
    out("updateAnnouncement", await a.updateAnnouncement(id, { ...banner, level: "warning", reason: "More urgent" }));
    // the customer side of it
    expect(AnnouncementSchema.array().parse(await mockApi.system.announcements())).toEqual([{ id, text: banner.text, level: "warning" }]);
    expect(PublicSettingsSchema.parse(await mockApi.system.settings())).toMatchObject({ switches: { weekly_research: false }, trial: { days: 14 } });
    out("deleteAnnouncement", await a.deleteAnnouncement(id, "Done"));
    expect(await mockApi.system.announcements()).toEqual([]);
    BillingViewSchema.parse(await mockApi.billing.get());
  });
});
