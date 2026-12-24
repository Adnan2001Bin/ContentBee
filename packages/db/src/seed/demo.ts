/* The demo seed: the "Fashion Store" from the same fixtures the mock API uses, so the real app looks like the mock
   (specs/backend/data-model.md §5). Ids are deterministic (seedId) and the seed replaces its own rows, so it can run
   again. Plus three client workspaces (the agency view) owned by the same user. */
import * as F from "@contentbee/shared/fixtures";
import { dailyRollups, mondayDow, weeklyRollups, type AccountDay, type MetricPost } from "@contentbee/shared/rules/analytics";
import { wallTimeToInstant } from "@contentbee/shared/rules/format";
import { storageKeys } from "@contentbee/shared/rules/media";
import { addDays, weekDates } from "@contentbee/shared/rules/region";
import type { BrandColor, ColorRole } from "@contentbee/shared/rules/brand-colors";
import type { ContentItem, PostVersion } from "@contentbee/shared/types";
import { inArray } from "drizzle-orm";
import * as t from "../schema";
import type { SystemTx } from "../scope";
import { seedId } from "./ids";
import { seedPlans } from "./plans";
import { addSignIn } from "./sign-in";

const NS = "demo";
/** (B11a) The demo subscription at the fake payment provider. */
const DEMO_FAKE_CUSTOMER = "cus_demo";
const DEMO_FAKE_SUBSCRIPTION = "sub_demo";
export const DEMO = {
  workspaceId: seedId(NS, "workspace:ws1"),
  clientWorkspaceIds: ["ws2", "ws3", "ws4"].map((k) => seedId(NS, `workspace:${k}`)),
  userId: (memberKey: string) => seedId(NS, `user:${memberKey}`),
  memberId: (memberKey: string, ws = "ws1") => seedId(NS, `member:${ws}:${memberKey}`),
  productId: (k: string) => seedId(NS, `product:${k}`),
  postId: (k: string) => seedId(NS, `post:${k}`),
  /** (V1 fix round 1) The sample Reel's video and its cover (the files: `demoFiles`). */
  sampleVideoId: seedId(NS, "media:sample-reel"),
  sampleCoverId: seedId(NS, "media:sample-reel:thumb"),
  /** (I1) A sample product photo (a demo product's key, "detail" or "tall"; the files: `demoFiles`). */
  samplePhotoId: (k: string) => seedId(NS, `media:sample-photo:${k}`),
  campaignId: (k: string) => seedId(NS, `campaign:${k}`),
  accountId: (platform: string) => seedId(NS, `account:${platform}`),
  jobId: (k: string) => seedId(NS, `job:${k}`),
};

const ROLE_ORDER: ColorRole[] = ["primary", "secondary", "background", "text", "accent"];

export type DemoSeedResult = { workspaceId: string; clientWorkspaceIds: string[]; ownerUserId: string };

export async function seedDemo(s: SystemTx): Promise<DemoSeedResult> {
  const tx = s.tx;
  await seedPlans(s);

  // Replace any earlier copy (workspace delete cascades to every workspace table).
  const wsIds = [DEMO.workspaceId, ...DEMO.clientWorkspaceIds];
  await tx.delete(t.workspaces).where(inArray(t.workspaces.id, wsIds));
  const userIds = F.members.map((m) => DEMO.userId(m.id));
  await tx.delete(t.users).where(inArray(t.users.id, userIds));

  const w = F.workspace;
  const tz = w.region.timezone;
  const at = (wall: string) => wallTimeToInstant(wall, tz);
  const ws = DEMO.workspaceId;
  const owner = F.members.find((m) => m.role === "owner")!;

  /* ---- users and the workspace ---- */
  await tx.insert(t.users).values(
    F.members.map((m) => ({ id: DEMO.userId(m.id), name: m.name, email: m.email, emailVerified: !m.invited, createdAt: at("2025-11-06T09:00") })),
  );
  // Members who joined can sign in (dev and e2e only; seeds refuse production).
  await addSignIn(s, F.members.filter((m) => !m.invited).map((m) => DEMO.userId(m.id)));

  await tx.insert(t.workspaces).values({
    id: ws,
    name: w.name,
    category: w.category,
    initials: w.initials,
    color: w.color,
    city: w.city,
    planId: w.plan,
    about: w.about,
    audience: w.audience,
    website: w.website,
    phone: w.phone,
    openingHours: w.openingHours,
    delivery: w.delivery,
    ordersByInbox: w.ordersByInbox,
    logoOnPosts: w.logoOnPosts,
    status: "active",
    createdBy: DEMO.userId(owner.id),
    regionMarket: w.region.market,
    regionCountry: w.region.country,
    timezone: tz,
    currency: w.region.currency,
    locale: w.region.locale,
    timeFormat: w.region.timeFormat,
    weekStart: w.region.weekStart,
    captionLanguages: w.languages.captions,
    defaultLanguage: w.languages.default,
    languagePerPlatform: w.languages.perPlatform ?? {},
    markets: w.markets,
    featureSwitches: w.features,
    pausedUntil: w.pausedUntil && w.pausedUntil !== "forever" ? at(w.pausedUntil) : null,
    pausedForever: w.pausedUntil === "forever",
    createdAt: at("2025-11-06T09:00"),
  });

  const modes = Object.entries(w.modes).map(([platform, mode]) => ({ workspaceId: ws, platform, mode: mode! }));
  if (modes.length) await tx.insert(t.workspacePlatformModes).values(modes);

  await tx.insert(t.members).values(
    F.members.map((m, i) => ({
      id: DEMO.memberId(m.id),
      createdAt: new Date(at("2025-11-06T09:00").getTime() + i * 60_000), // keeps the fixture order
      workspaceId: ws,
      userId: m.invited ? null : DEMO.userId(m.id),
      email: m.email,
      name: m.name,
      color: m.color,
      role: m.role,
      status: m.invited ? "invited" : "active",
      invitedBy: m.role === "owner" ? null : DEMO.memberId(owner.id),
      acceptedAt: m.invited ? null : at("2025-11-06T09:00"),
      lastActiveAt: m.lastActiveAt ? at(m.lastActiveAt) : null,
    })),
  );
  const memberByName = new Map(F.members.map((m) => [m.name, DEMO.memberId(m.id)]));

  await tx.insert(t.brandKits).values({
    workspaceId: ws,
    tone: w.brand.tone,
    colors: w.brand.colors.map((hex, i): BrandColor => ({ hex, role: ROLE_ORDER[i] ?? "accent" })),
    banned: w.brand.banned,
    hashtags: w.brand.hashtags,
    ctas: w.brand.ctas,
  });

  /* ---- products ---- */
  await tx.insert(t.products).values(
    F.products.map((p, i) => ({
      id: DEMO.productId(p.id),
      // Newest first in the list keeps the fixture order: the first fixture product is the newest.
      createdAt: new Date(at("2025-11-06T09:00").getTime() + (F.products.length - i) * 60_000),
      workspaceId: ws,
      name: p.name,
      category: p.category,
      price: p.priceKnown === false ? null : p.price,
      priceKnown: p.priceKnown !== false,
      sizes: p.sizes,
      stock: p.stock,
      color: p.color,
      shape: p.shape,
      tags: p.tags,
      confirmedTags: p.confirmedTags ?? [],
      names: p.names ?? {},
      promote: p.promote ?? true,
      description: p.description ?? "",
      url: p.url ?? "",
      sku: p.sku ?? "",
      availability: p.stock === 0 ? "out" : "",
    })),
  );

  /* ---- social accounts ---- */
  await tx.insert(t.socialAccounts).values(
    F.accounts.map((a) => ({
      id: DEMO.accountId(a.platform),
      workspaceId: ws,
      platform: a.platform,
      externalId: `demo-${a.platform}`,
      name: a.name,
      handle: a.handle,
      accountType: a.accountType,
      followers: a.followers,
      status: a.health === "needs_reconnect" ? "needs_reconnect" : "connected",
      tokenExpiresAt: at(a.tokenExpiresAt),
      lastPostAt: a.lastPostAt ? at(a.lastPostAt) : null,
      connectedBy: DEMO.memberId(owner.id),
    })),
  );

  /* ---- campaigns ---- */
  await tx.insert(t.campaigns).values(
    F.campaigns.map((c) => ({
      id: DEMO.campaignId(c.id),
      workspaceId: ws,
      name: c.name,
      status: c.status,
      startDate: c.start,
      endDate: c.end,
      goal: c.goal,
      platforms: c.platforms,
      sequence: c.sequence,
      coverProductId: DEMO.productId(c.coverProductId),
      paused: c.paused ?? false,
    })),
  );
  await tx.insert(t.campaignProducts).values(
    F.campaigns.flatMap((c) => c.productIds.map((p, i) => ({ workspaceId: ws, campaignId: DEMO.campaignId(c.id), productId: DEMO.productId(p), position: i }))),
  );

  /* ---- posts, versions, quality, approvals ---- */
  await tx.insert(t.posts).values(F.posts.map((p) => postRow(ws, p, at, DEMO.memberId(owner.id))));
  await tx.insert(t.postVersions).values(F.posts.flatMap((p) => versionRows(ws, p)));
  // (V1 fix round 1) The demo's Reels carry the sample video, like the mock's: the demo never posts a Reel without one.
  const sampleKeys = demoSampleKeys(ws);
  await tx.insert(t.mediaAssets).values([
    { id: DEMO.sampleVideoId, workspaceId: ws, kind: "video", source: "upload", storageKey: sampleKeys.video, name: F.SAMPLE_REEL.name, mime: F.SAMPLE_REEL.mime, bytes: F.SAMPLE_REEL.bytes, width: F.SAMPLE_REEL.width, height: F.SAMPLE_REEL.height, durationMs: Math.round(F.SAMPLE_REEL.seconds * 1000), sha256: F.SAMPLE_REEL.sha256, status: "ready", info: { videoCodec: F.SAMPLE_REEL.codec, audioCodec: null, rotation: 0 }, createdBy: DEMO.memberId(owner.id), createdAt: at("2026-03-30T09:00") },
    { id: DEMO.sampleCoverId, workspaceId: ws, kind: "video", source: "derived", parentId: DEMO.sampleVideoId, purpose: "thumb", storageKey: sampleKeys.cover, name: F.SAMPLE_REEL.name, mime: F.SAMPLE_REEL.cover.mime, bytes: F.SAMPLE_REEL.cover.bytes, width: F.SAMPLE_REEL.cover.width, height: F.SAMPLE_REEL.cover.height, status: "ready", createdBy: DEMO.memberId(owner.id), createdAt: at("2026-03-30T09:00") },
  ]);
  const withSample = F.posts.filter((p) => p.media?.some((m) => m.id === F.SAMPLE_REEL_ID));
  if (withSample.length) await tx.insert(t.postMedia).values(withSample.map((p) => ({ workspaceId: ws, postId: DEMO.postId(p.id), mediaId: DEMO.sampleVideoId })));
  // (I1) The owner's own photos, like the mock's: each product's sample photo (its library), and the photo posts carry
  // them as uploaded (the files: `demoFiles`), so the demo never makes an image.
  const photos = samplePhotos();
  await tx.insert(t.mediaAssets).values(
    photos.map((x) => ({ id: DEMO.samplePhotoId(x.key), workspaceId: ws, kind: "image", source: "upload", storageKey: storageKeys.media(ws, DEMO.samplePhotoId(x.key), "jpg"), name: `${x.key}.jpg`, mime: "image/jpeg", bytes: x.photo.bytes, width: x.photo.width, height: x.photo.height, sha256: x.photo.sha256, status: "ready", createdBy: DEMO.memberId(owner.id), createdAt: at("2026-03-30T09:00") })),
  );
  await tx.insert(t.productMedia).values(F.products.flatMap((p) => (p.images ?? []).map((im, i) => ({ workspaceId: ws, productId: DEMO.productId(p.id), mediaId: DEMO.samplePhotoId(im.id.replace(/^sample-photo-/, "")), position: i }))));
  const photoRows = F.posts.flatMap((p) => (p.media ?? []).filter((m) => m.id.startsWith("sample-photo-")).map((m, i) => ({ workspaceId: ws, postId: DEMO.postId(p.id), mediaId: DEMO.samplePhotoId(m.id.replace(/^sample-photo-/, "")), position: i })));
  if (photoRows.length) await tx.insert(t.postMedia).values(photoRows);
  const quality = F.posts.filter((p) => F.qualityChecks[p.id] || p.issues?.length || p.score !== null);
  if (quality.length) {
    await tx.insert(t.qualityRuns).values(
      quality.map((p) => {
        // A failing check carries the sentence the post shows for it (`issue`), as the fixture writes it.
        let n = 0;
        const checks = F.qualityChecks[p.id]
          ? F.qualityChecks[p.id].map((c) => (c.status === "fail" && p.issues?.[n] ? { ...c, issue: p.issues[n++] } : c))
          : (p.issues ?? []).map((label) => ({ label, status: "fail" as const }));
        return {
          id: seedId(NS, `quality:${p.id}`),
          workspaceId: ws,
          postId: DEMO.postId(p.id),
          ranAt: at(p.scheduledAt),
          score: p.score,
          checks,
          blocking: checks.some((c) => c.status === "fail"),
        };
      }),
    );
  }
  const approved = F.posts.filter((p) => ["approved", "scheduled", "publishing", "published"].includes(p.status));
  if (approved.length) {
    await tx.insert(t.approvals).values(
      approved.map((p) => {
        const auto = w.modes[p.platforms[0]] === "autopilot";
        return {
          id: seedId(NS, `approval:${p.id}`),
          workspaceId: ws,
          postId: DEMO.postId(p.id),
          memberId: auto ? null : DEMO.memberId(owner.id),
          action: auto ? "auto_approve" : "approve",
          via: auto ? "autopilot" : "web",
          at: at(p.scheduledAt),
        };
      }),
    );
  }
  const rejected = F.posts.filter((p) => p.changesRequested);
  if (rejected.length) {
    await tx.insert(t.approvals).values(
      rejected.map((p) => ({
        id: seedId(NS, `changes:${p.id}`),
        workspaceId: ws,
        postId: DEMO.postId(p.id),
        memberId: DEMO.memberId(owner.id),
        action: "request_changes",
        reason: p.note ?? null,
        via: "telegram",
        at: at(p.scheduledAt),
      })),
    );
  }

  /* ---- publishing: fixture jobs, plus a published job for every other published post (so metrics have a job) ---- */
  const jobs = [...F.jobs];
  for (const p of F.posts.filter((x) => x.status === "published")) {
    for (const platform of p.platforms) {
      if (!jobs.some((j) => j.postId === p.id && j.platform === platform)) {
        jobs.push({ id: `job-${p.id}-${platform}`, postId: p.id, platform, state: "published", step: 6, attempts: [], startedAt: p.scheduledAt });
      }
    }
  }
  const postById = new Map(F.posts.map((p) => [p.id, p]));
  await tx.insert(t.publishJobs).values(
    jobs.map((j) => {
      const post = postById.get(j.postId)!;
      const start = j.startedAt ?? post.scheduledAt;
      return {
        id: DEMO.jobId(j.id),
        workspaceId: ws,
        postId: DEMO.postId(j.postId),
        platform: j.platform,
        socialAccountId: F.accounts.some((a) => a.platform === j.platform) ? DEMO.accountId(j.platform) : null,
        idempotencyKey: `seed:${j.id}`,
        state: j.state,
        step: j.step,
        runAt: at(post.scheduledAt),
        externalUrl: j.url ?? null,
        note: j.note ?? null,
        firstResults: j.firstResults ?? null,
        startedAt: j.state === "queued" || j.state === "reconnect" ? null : at(start),
        // A job the demo shows mid-publish holds a lease that has run out, as if its worker stopped: with a worker
        // running (real API), the reaper hands it back and it finishes. Without one it stays as the mock shows it.
        ...(j.state === "publishing" ? { claimedBy: "seed", claimExpiresAt: at(start) } : {}),
        finishedAt: j.state === "published" || j.state === "failed" ? at(start) : null,
      };
    }),
  );
  const attempts = jobs.flatMap((j) =>
    j.attempts.map((a) => ({
      id: seedId(NS, `attempt:${j.id}:${a.n}`),
      workspaceId: ws,
      jobId: DEMO.jobId(j.id),
      n: a.n,
      at: at(a.at),
      step: j.step,
      result: a.result,
      errorClass: j.state === "failed" ? "transient" : null,
    })),
  );
  if (attempts.length) await tx.insert(t.publishAttempts).values(attempts);

  const metrics = F.posts.filter((p) => p.metrics).map((p) => {
    const m = p.metrics!;
    const job = jobs.find((j) => j.postId === p.id && j.state === "published")!;
    return {
      id: seedId(NS, `metrics:${p.id}`),
      workspaceId: ws,
      jobId: DEMO.jobId(job.id),
      takenAt: at(p.scheduledAt),
      window: "7d",
      reach: m.reach,
      likes: m.likes,
      comments: m.comments,
      saves: m.saves,
      shares: m.shares,
      engagementRate: m.engagementRate,
    };
  });
  if (metrics.length) await tx.insert(t.postMetrics).values(metrics);

  /* ---- research and learning ---- */
  const r = F.research;
  const reportId = seedId(NS, "research:latest");
  await tx.insert(t.researchReports).values({ id: reportId, workspaceId: ws, week: r.week, region: r.region, top: r.top, mix: r.mix, madeBy: "ai", createdAt: at(r.updatedAt), updatedAt: at(r.updatedAt) });
  await tx.insert(t.researchFindings).values(
    r.findings.map((f, i) => ({ id: seedId(NS, `finding:${f.id}`), workspaceId: ws, reportId, position: i, label: f.label, topic: f.topic, title: f.title, detail: f.detail, source: f.source, confidence: f.confidence, sources: f.sources ?? [], basis: f.basis ?? "" })),
  );
  await tx.insert(t.researchCompetitors).values(
    r.competitors.map((c, i) => ({ id: seedId(NS, `competitor:${i}`), workspaceId: ws, reportId, position: i, name: c.name, handle: c.handle, postsPerWeek: c.postsPerWeek, formats: c.formats, themes: c.themes, followers: c.followers, engagementRate: c.engagementRate })),
  );
  if (r.inPlan) {
    const items = Object.entries(r.inPlan).filter(([, postId]) => postById.has(postId));
    if (items.length) await tx.insert(t.researchPlanItems).values(items.map(([key, postId]) => ({ workspaceId: ws, key, postId: DEMO.postId(postId) })));
  }
  const a = F.analytics;
  await tx.insert(t.insights).values(
    a.insights.map((x, i) => ({ id: seedId(NS, `insight:${i}`), workspaceId: ws, position: i, label: x.label, title: x.title, evidence: x.evidence, change: x.change, undone: x.undone ?? false, ...(x.key ? { source: { kind: "demo", key: x.key } } : {}), createdAt: at(F.DEMO_NOW) })),
  );
  // (B10) Half a year of the accounts' daily numbers shaped like the demo charts, and the rollups built from them and
  // the post metrics above with the same shared rules the worker uses (so a rebuild on the real API keeps them).
  const accountDays = demoAccountDays(w.region.weekStart);
  if (accountDays.length) await tx.insert(t.accountMetricsDaily).values(accountDays.map((d) => ({ workspaceId: ws, ...d })));
  const metricPosts: MetricPost[] = jobs
    .filter((j) => j.state === "published")
    .map((j) => {
      const post = postById.get(j.postId)!;
      const wall = j.startedAt ?? post.scheduledAt;
      const m = post.metrics && jobs.find((x) => x.postId === post.id && x.state === "published") === j ? post.metrics : null;
      return { postId: post.id, title: post.title, platform: j.platform, format: post.format, pillar: post.pillar, day: wall.slice(0, 10), hour: Number(wall.slice(11, 13)), dow: mondayDow(wall.slice(0, 10)), reach: m?.reach ?? 0, likes: m?.likes ?? 0, comments: m?.comments ?? 0, shares: m?.shares ?? 0, saves: m?.saves ?? 0, clicks: 0 };
    });
  const days = dailyRollups(metricPosts, accountDays);
  const rollupRows = [...days.map((d) => ({ ...d, grain: "day" })), ...weeklyRollups(days, w.region.weekStart).map((d) => ({ ...d, grain: "week" }))];
  if (rollupRows.length) {
    await tx.insert(t.analyticsRollups).values(
      rollupRows.map((r) => ({ workspaceId: ws, platform: r.platform, grain: r.grain, periodStart: r.day, reach: r.reach, engagementRate: r.engagementRate, linkClicks: r.linkClicks, followersGained: r.followersGained, postsPublished: r.postsPublished })),
    );
  }
  const grid = Object.entries(a.bestTime).flatMap(([platform, days]) =>
    (days ?? []).flatMap((hours, dow) => hours.map((score, hour) => ({ workspaceId: ws, platform, dow, hour, score: Math.round(score), computedAt: at(F.DEMO_NOW) }))),
  );
  if (grid.length) await tx.insert(t.bestTimeGrid).values(grid);

  /* ---- automation, video ---- */
  const rules = F.automation;
  await tx.insert(t.automationRules).values({
    workspaceId: ws,
    formats: rules.formats,
    minScore: rules.minScore,
    alwaysAsk: rules.alwaysAsk,
    maxPerDay: rules.maxPerDay,
    quietFrom: rules.quietHours[0],
    quietTo: rules.quietHours[1],
    report: rules.report,
  });
  const v = F.video;
  await tx.insert(t.videoProjects).values({
    workspaceId: ws,
    postId: DEMO.postId(v.postId),
    title: v.title,
    lengthSec: v.lengthSec,
    ratio: v.ratio,
    template: v.template,
    scenes: v.scenes.map((sc) => ({ ...sc, productId: DEMO.productId(sc.productId) })),
    music: v.music,
    textStyle: v.textStyle ?? null,
    subtitles: v.subtitles ?? false,
    renderState: v.render.state,
    renderSteps: v.render.steps,
  });

  /* ---- Telegram ---- */
  const linked = F.members.filter((m) => m.telegramLinked);
  await tx.insert(t.telegramLinks).values(
    linked.map((m, i) => ({ id: seedId(NS, `tglink:${m.id}`), workspaceId: ws, memberId: DEMO.memberId(m.id), tgUserId: 100000001 + i, tgChatId: 100000001 + i, verifiedAt: at("2025-11-06T09:30") })),
  );
  const ownerChat = 100000001 + linked.findIndex((m) => m.id === owner.id);
  await tx.insert(t.telegramMessages).values(
    F.telegram.map((m) => ({
      id: seedId(NS, `tg:${m.id}`),
      workspaceId: ws,
      memberId: DEMO.memberId(owner.id),
      chatId: ownerChat,
      direction: m.kind === "me" ? "in" : "out",
      kind: m.kind,
      text: m.text,
      postId: m.postId ? DEMO.postId(m.postId) : null,
      linkPostId: m.linkPostId ? DEMO.postId(m.linkPostId) : null,
      link: m.link ?? null,
      buttons: m.buttons ?? null,
      done: m.done ? { ...m.done, at: at(m.done.at).toISOString() } : null,
      undo: m.undo ?? null,
      imageSeed: m.imageSeed ?? null,
      at: at(m.at),
    })),
  );

  /* ---- notifications, audit ---- */
  await tx.insert(t.notifications).values(
    F.notifications.map((n) => ({ id: seedId(NS, `notification:${n.id}`), workspaceId: ws, kind: n.kind, text: n.text, readAt: n.read ? at(n.at) : null, at: at(n.at) })),
  );
  await tx.insert(t.auditEvents).values(
    F.audit.map((e) => ({
      id: seedId(NS, `audit:${e.id}`),
      workspaceId: ws,
      at: at(e.at),
      actorMemberId: memberByName.get(e.who) ?? null,
      actorLabel: e.who,
      via: e.via,
      action: "demo.event",
      detail: { what: e.what },
    })),
  );

  /* ---- billing and usage ---- */
  const b = F.billing;
  const ownerEmail = owner.email;
  // (B11a) an active plan paid monthly: the period runs from the last invoice to the renewal date. An account with client
  // workspaces is billed as Agency (as the mock counts it), so the all-clients view is on; the workspace keeps its plan.
  const periodStart = F.invoices[0]?.date ?? F.DEMO_NOW.slice(0, 10);
  const billedPlan = F.clients.filter((c) => c.id !== w.id).length ? "agency" : w.plan;
  await tx.insert(t.subscriptions).values({
    workspaceId: ws,
    planId: billedPlan,
    status: "active",
    cycle: b.cycle ?? "month",
    currency: b.currency,
    currentPeriodStart: at(`${periodStart}T00:00`),
    currentPeriodEnd: at(`${b.renewsOn ?? "2026-05-06"}T00:00`),
    cancelAt: b.cancelAt ? at(`${b.cancelAt}T00:00`) : null,
    billingEmail: b.email ?? ownerEmail,
    paymentMethod: b.method,
    provider: "fake",
    providerCustomerId: DEMO_FAKE_CUSTOMER,
    providerSubscriptionId: DEMO_FAKE_SUBSCRIPTION,
  });
  // (B11a) the same subscription at the fake payment provider (development and tests), with a test card that pays
  const growth = F.plans.find((p) => p.id === billedPlan);
  const last4 = /\d{4}$/.exec(b.method?.label ?? "")?.[0] ?? "4242";
  await tx.insert(t.fakeBilling).values([
    { id: DEMO_FAKE_CUSTOMER, kind: "customer", data: { email: b.email ?? ownerEmail, card: { brand: "Visa", last4, exp: b.method?.exp ?? "08/28", fingerprint: "demo-card", behavior: "ok" } } },
    {
      id: DEMO_FAKE_SUBSCRIPTION,
      kind: "subscription",
      data: {
        id: DEMO_FAKE_SUBSCRIPTION, customerId: DEMO_FAKE_CUSTOMER, plan: billedPlan, cycle: b.cycle ?? "month", price: growth ? (b.cycle === "year" ? growth.year : growth.month) : 0, currency: b.currency,
        status: "active", trialStart: null, trialEnd: null, periodStart: at(`${periodStart}T00:00`).toISOString(), periodEnd: at(`${b.renewsOn ?? "2026-05-06"}T00:00`).toISOString(),
        cancelAt: b.cancelAt ? at(`${b.cancelAt}T00:00`).toISOString() : null, pending: null, custom: { workspaceId: ws }, dunningUntil: null,
      },
    },
  ]).onConflictDoNothing();
  await tx.insert(t.invoices).values(
    F.invoices.map((i) => ({ id: seedId(NS, `invoice:${i.id}`), workspaceId: ws, number: i.id, date: i.date, amount: i.amount, currency: b.currency, status: i.status, kind: "subscription", description: "" })),
  );
  // (B11a) posts made this period (the fixture's "Posts" meter): one usage event each, as new posts count
  const postsUsed = F.usage.find((u) => u.key === "Posts")?.used ?? 0;
  if (postsUsed) await tx.insert(t.usageEvents).values(Array.from({ length: postsUsed }, (_, i) => ({ id: seedId(NS, `usage:post:${i}`), workspaceId: ws, key: "post", amount: 1, ref: `seed:${i}`, at: at(`${periodStart}T09:00`) })));

  /* ---- client workspaces (agency view) ---- */
  for (const c of F.clients.filter((x) => x.id !== w.id)) {
    const cid = seedId(NS, `workspace:${c.id}`);
    const region = F.regionOptions.find((o) => o.country === c.country) ?? w.region;
    await tx.insert(t.workspaces).values({
      id: cid,
      name: c.name,
      category: c.category ?? "",
      initials: c.initials,
      color: c.color,
      planId: w.plan,
      status: "active",
      createdBy: DEMO.userId(owner.id),
      regionMarket: region.market,
      regionCountry: region.country,
      timezone: region.timezone,
      currency: c.currency,
      locale: region.locale,
      timeFormat: region.timeFormat,
      weekStart: region.weekStart,
      captionLanguages: [w.languages.default],
      defaultLanguage: w.languages.default,
      markets: [region.market],
      pausedForever: c.paused,
    });
    await tx.insert(t.members).values({
      id: DEMO.memberId(owner.id, c.id),
      workspaceId: cid,
      userId: DEMO.userId(owner.id),
      email: owner.email,
      name: owner.name,
      color: owner.color,
      role: "owner",
      status: "active",
      acceptedAt: at("2025-11-06T09:00"),
    });
    // Posts behind the overview counts (waiting for approval, failed).
    const cposts = [
      ...Array.from({ length: c.waiting }, (_, i) => ({ key: `${c.id}:review:${i}`, status: "review" })),
      ...Array.from({ length: c.failed }, (_, i) => ({ key: `${c.id}:failed:${i}`, status: "failed" })),
    ];
    const when = c.nextPostAt ? wallTimeToInstant(c.nextPostAt, region.timezone) : at(F.DEMO_NOW);
    if (cposts.length) {
      await tx.insert(t.posts).values(cposts.map((p) => ({ id: seedId(NS, `post:${p.key}`), workspaceId: cid, title: "Demo post", format: "image", status: p.status, scheduledAt: when })));
    }
  }

  return { workspaceId: ws, clientWorkspaceIds: DEMO.clientWorkspaceIds, ownerUserId: DEMO.userId(owner.id) };
}

/** (I1) The demo's sample photos: one per product, the detail and the tall one. */
function samplePhotos(): { key: string; photo: F.SamplePhoto }[] {
  return [...Object.entries(F.SAMPLE_PHOTOS).map(([key, photo]) => ({ key, photo })), { key: "detail", photo: F.SAMPLE_DETAIL_PHOTO }, { key: "tall", photo: F.SAMPLE_TALL_PHOTO }];
}

/** Where the sample Reel's files live in the store. */
function demoSampleKeys(ws: string) {
  return { video: storageKeys.media(ws, DEMO.sampleVideoId, "mp4"), cover: storageKeys.media(ws, DEMO.sampleCoverId, "webp") };
}

/** (V1 fix round 1) The demo's files for the object store (the sample Reel and its cover): whoever runs the demo seed
 *  with a store puts them there (the e2e API does at start), so the seeded Reels play and publish. */
export function demoFiles(): { key: string; body: Buffer; mime: string }[] {
  const k = demoSampleKeys(DEMO.workspaceId);
  return [
    { key: k.video, body: Buffer.from(F.SAMPLE_REEL.base64, "base64"), mime: F.SAMPLE_REEL.mime },
    { key: k.cover, body: Buffer.from(F.SAMPLE_REEL.cover.base64, "base64"), mime: F.SAMPLE_REEL.cover.mime },
    // (I1) the sample photos, stored as uploaded
    ...samplePhotos().map((x) => ({ key: storageKeys.media(DEMO.workspaceId, DEMO.samplePhotoId(x.key), "jpg"), body: Buffer.from(x.photo.base64, "base64"), mime: "image/jpeg" })),
  ];
}

function postRow(ws: string, p: ContentItem, at: (w: string) => Date, createdBy: string): typeof t.posts.$inferInsert {
  return {
    id: DEMO.postId(p.id),
    workspaceId: ws,
    title: p.title,
    productId: p.productId ? DEMO.productId(p.productId) : null,
    format: p.format,
    status: p.status,
    scheduledAt: at(p.scheduledAt),
    score: p.score,
    pillar: p.pillar,
    campaignId: p.campaignId ? DEMO.campaignId(p.campaignId) : null,
    step: p.step,
    changesRequested: p.changesRequested,
    note: p.note ?? null,
    failReason: p.failReason ?? null,
    hasVideo: p.hasVideo ?? false,
    imageSeed: p.imageSeed ?? null,
    variantB: p.variantB ?? null,
    createdBy,
  };
}

/** One version per platform: the studio's version if there is one, else built from the post captions. */
function versionRows(ws: string, p: ContentItem): (typeof t.postVersions.$inferInsert)[] {
  return p.platforms.map((platform, position) => {
    const v: PostVersion | undefined = p.versions?.[platform];
    return { workspaceId: ws, postId: DEMO.postId(p.id), platform, position, captions: v?.captions ?? p.captions, hashtags: v?.hashtags ?? [], ratio: v?.ratio ?? "" };
  });
}

/** Share of a week's reach on each day, Monday first (the demo's weekends are busier). */
const DAY_SHARE = [0.12, 0.13, 0.14, 0.14, 0.15, 0.17, 0.15];
/** Demo days of account numbers: 26 weeks up to yesterday. */
const DEMO_WEEKS = 26;

/** Daily account numbers per demo platform that add up to the fixture's weekly reach and engagement (earlier weeks
 *  fall back 4% a week), with followers growing by a few a day up to the account's follower count today. */
export function demoAccountDays(weekStart: "monday" | "sunday" | "saturday"): AccountDay[] {
  const a = F.analytics;
  const today = F.DEMO_NOW.slice(0, 10);
  const first = weekDates(addDays(today, -7 * (DEMO_WEEKS - 1)), weekStart)[0];
  const out: AccountDay[] = [];
  for (const [platform, weekly] of Object.entries(a.reach)) {
    const rates = a.engagement[platform as keyof typeof a.engagement] ?? [];
    const acc = F.accounts.find((x) => x.platform === platform);
    const days: AccountDay[] = [];
    for (let day = first; day < today; day = addDays(day, 1)) {
      const week = weekDates(day, weekStart)[0];
      const i = a.weeks.indexOf(week);
      const back = Math.round((Date.parse(a.weeks[0]) - Date.parse(week)) / (7 * 864e5));
      const k = i >= 0 ? weekly![i] : week > a.weeks.at(-1)! ? weekly!.at(-1)! * 1.03 : weekly![0] * Math.pow(0.96, back);
      const er = i >= 0 ? rates[i] : week > a.weeks.at(-1)! ? rates.at(-1)! : rates[0] * Math.pow(0.97, back);
      const dow = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
      const reach = Math.round(k * 1000 * DAY_SHARE[dow]);
      days.push({ platform, day, followers: 0, reach, engagement: Math.round((reach * er) / 100), linkClicks: Math.round(reach * 0.025) });
    }
    // Followers: the account's count yesterday, a few fewer each day before.
    let followers = acc?.followers ?? 2000;
    for (let i = days.length - 1; i >= 0; i--) {
      days[i].followers = followers;
      followers -= 4 + (i % 4);
    }
    out.push(...days);
  }
  return out;
}
