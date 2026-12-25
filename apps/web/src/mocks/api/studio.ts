/* Mock content studio API (F8): save a post's platform versions, send it for approval through the quality gate,
   start a new post, AI rewrites and new images, and the video studio (make, edit, render, use). */
import { editSignal, editTeaches } from "@contentbee/shared/rules/learning";
import { addSignal } from "./analytics";
import { captionPrice, priceText, productKindOf } from "@contentbee/shared/rules/business-kind";
import { gateFor as sharedGate, studioStart, submitProblem } from "@contentbee/shared/rules/posts";
import { defaultRatio, planScenes, planWordScenes, rewrite, type RewriteKind } from "@contentbee/shared/rules/studio";
import { allWords, scheduledChangeNeedsApproval, type Decision, type PostContent } from "@contentbee/shared/rules/automation";
import { nextStatus, postContentOf } from "@contentbee/shared/rules/posts";
import { editWords, simplePostAi, type AiFallback } from "@contentbee/shared/rules/captions";
import type { CapScope } from "@contentbee/shared/rules/ai";
import { captionsHash, copyItem, gateRunChecks, gateScore, reviewChecks, reviewReasons, scriptCheck, type PostReview, type ReviewItem } from "@contentbee/shared/rules/review";
import { fitPlatforms, takesFormat } from "@contentbee/shared/platforms/formats";
import { registry } from "@contentbee/shared/platforms/registry";
import { formatForMedia } from "@contentbee/shared/rules/own-video";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { studioControls } from "../controls";
import { addAudit, getDb, nowWall, me } from "../state";
import type { ContentItem, Giveaway, PostVersion, ProductImage, VideoProject, VideoTextStyle, WallTime } from "@contentbee/shared/types";
import { ApiError, authWrite, read, write } from "./core";
import { bestGrid, ideaPost, simpleFacts, workIds } from "./planning";
import { isOutOfStock } from "@contentbee/shared/rules/brand-kit";
import { GIVEAWAY_MISSING, giveawayProblem, needsGiveawayDetails } from "@contentbee/shared/rules/facts";

const findPost = (id: string): ContentItem => {
  const p = getDb().posts.find((x) => x.id === id);
  if (!p) throw new ApiError("That post no longer exists.", "not_found");
  return p;
};
const LOCKED = ["published", "publishing"];

export type PostDraft = {
  title: string;
  platforms: PlatformId[];
  versions: Partial<Record<PlatformId, PostVersion>>;
  scheduledAt: WallTime;
  /** Photos picked in the studio (upload or library); [] = back to the AI image. Missing = unchanged. */
  media?: ProductImage[];
  /** (A3 fix) The giveaway the owner set (null = none; missing = unchanged). */
  giveaway?: Giveaway | null;
  /** (V1) With the owner's video: a Reel or a feed video (kept only when every platform takes it). */
  format?: "reel" | "video";
};

/** What the post publishes (the same shape the real API compares). */
const contentOf = (p: ContentItem): PostContent => postContentOf(p, (id) => registry.manifest(id), getDb().workspace.brand.hashtags);

/** (V1 fix round 1) After a saved change: an approved or scheduled post whose change the rules send to a person leaves
 *  the schedule (state machine `offSchedule`) until it is sent and approved; the same shared rule as the real API. */
export function recheckSchedule(p: ContentItem, before: PostContent, status: ContentItem["status"]): Decision | null {
  const to = nextStatus(status, "offSchedule");
  if (!to) return null;
  const db = getDb();
  const after = contentOf(p);
  const d = scheduledChangeNeedsApproval(status, before, { ...p, ...after, captions: allWords(after), hasOwnVideo: !!p.media?.some((m) => m.kind === "video") }, {
    platforms: after.platforms.map((id) => ({ id, name: registry.manifest(id).name })),
    modes: db.workspace.modes,
    rules: db.automation,
  });
  if (!d) return null;
  p.status = to;
  addAudit(me().name, "web", `Took “${p.title}” off the schedule: the change needs an approval (${d.reason.replace(/\.$/, "")})`);
  return d;
}

function apply(p: ContentItem, d: PostDraft) {
  if (LOCKED.includes(p.status)) throw new ApiError("This post is already out, so it can't be changed.", "conflict");
  if (!d.title.trim()) throw new ApiError("Give the post a name.", "invalid");
  if (!d.platforms.length) throw new ApiError("Pick at least one platform.", "invalid");
  if (d.scheduledAt !== p.scheduledAt && d.scheduledAt < nowWall()) throw new ApiError("That time has already passed. Pick a later time.", "invalid");
  // (A3 fix) The giveaway: complete or none (the same checks as the real API).
  if (d.giveaway !== undefined) {
    const g = d.giveaway && (d.giveaway.prize.trim() || d.giveaway.howToEnter.trim() || d.giveaway.endsOn) ? { prize: d.giveaway.prize.trim(), howToEnter: d.giveaway.howToEnter.trim(), endsOn: d.giveaway.endsOn } : null;
    const changed = JSON.stringify(g) !== JSON.stringify(p.giveaway ?? null);
    const problem = g ? giveawayProblem(g, changed ? nowWall().slice(0, 10) : undefined) : null;
    if (problem) throw new ApiError(`Giveaway: ${problem}`, "invalid");
    p.giveaway = g;
  }
  const before = contentOf(p);
  const status = p.status;
  // (A9) an edit of the AI's caption teaches the learning loop (before and after)
  for (const pid of d.platforms) {
    for (const [lang, now] of Object.entries(d.versions[pid]?.captions ?? {})) {
      const was = (p.versions?.[pid]?.captions ?? p.captions)[lang as keyof typeof p.captions] ?? "";
      const options = p.ai?.versions[pid]?.captions[lang]?.options ?? [];
      if (was && now && options.some((o) => o.text.trim() === was.trim()) && editTeaches(was, now)) addSignal({ kind: "edit", postId: p.id, detail: editSignal({ title: d.title.trim() || p.title, platform: pid, lang, before: was, after: now }) });
    }
  }
  p.title = d.title.trim();
  p.platforms = d.platforms;
  p.versions = d.versions;
  p.scheduledAt = d.scheduledAt;
  if (d.media) p.media = d.media.length ? d.media : undefined;
  // (V1) the owner's video makes it a video post (a format its platforms take); photos make a video idea a photo post
  if (d.media || d.format) p.format = formatForMedia(p.format, p.media ?? [], p.platforms.map((id) => registry.manifest(id)), d.format);
  const first = d.versions[d.platforms[0]];
  if (first) p.captions = { ...first.captions };
  recheckSchedule(p, before, status);
}

/** The live quality gate for every platform the post is on (A3: with the fact rules: offers, sizes, colours). */
export function gateFor(p: ContentItem) {
  const db = getDb();
  const product = p.productId ? db.products.find((x) => x.id === p.productId) ?? null : null;
  const camp = p.campaignId ? db.campaigns.find((c) => c.id === p.campaignId) : undefined;
  // (I1 fix round 1) the demo runs with the image engine off, like the server's default: the owner's photos are checked
  return sharedGate(p, { manifest: (id) => registry.manifest(id), product, workspace: db.workspace, campaign: camp ? { name: camp.name, goal: camp.goal ?? "" } : null, ownImages: db.workspace.imageEngine !== true });
}

/** Approvals' Details: the latest stored run; (I1 fix round 1) with the image engine off its rule rows are made again
 *  on the post as it is now (no engine rows from an older run) and its review rows follow, like the real API. */
export function shownChecks(id: string) {
  const db = getDb();
  const stored = db.qualityChecks[id];
  const p = db.posts.find((x) => x.id === id);
  if (!stored || !p || db.workspace.imageEngine === true) return stored ?? [];
  return gateRunChecks(gateFor(p), p.review ?? null).checks;
}

/** (A3) The demo's stand-in for the AI reviewer: code's checks (the caption's script against its language, near copies
 *  of the other posts); the real API asks the AI reviewer too. */
export function mockReview(p: ContentItem): PostReview {
  const db = getDb();
  const name = (id: PlatformId) => registry.manifest(id).name;
  const captions = Object.fromEntries(p.platforms.map((pid) => [pid, { ...(p.versions?.[pid]?.captions ?? p.captions) }])) as Record<string, Record<string, string>>;
  const recent = db.posts.filter((x) => x.id !== p.id && x.status !== "idea").flatMap((x) => Object.values(x.captions).filter((t): t is string => !!t?.trim()).map((text) => ({ title: x.title, text })));
  const items: ReviewItem[] = Object.entries(captions).flatMap(([pid, byLang]) =>
    Object.entries(byLang)
      .filter(([, t]) => t?.trim())
      .flatMap(([lang, text]) => {
        const sc = scriptCheck(text, lang);
        const cp = copyItem(text, recent);
        return [
          { platform: pid as PlatformId, lang, kind: "language" as const, status: sc.ok ? ("pass" as const) : ("fail" as const), note: sc.note },
          { platform: pid as PlatformId, lang, kind: "copy" as const, ...cp },
        ];
      }),
  );
  return { by: "ai", at: new Date().toISOString(), checks: reviewChecks(items, name), items, needsPerson: items.some((i) => i.status === "fail"), reasons: reviewReasons(items, name), tries: 0, textHash: captionsHash(captions), model: "stand-in", promptVersion: "stand-in" };
}

export const studioPostApi = {
  save: (id: string, d: PostDraft) =>
    write(() => {
      const p = findPost(id);
      apply(p, d);
      if (p.status === "idea") p.status = "draft";
      return p;
    }),
  /** Saves, runs the quality gate and puts the post in the approval inbox. Failed checks block it. */
  submit: (id: string, d: PostDraft) =>
    write(() => {
      const p = findPost(id);
      apply(p, d);
      const gate = gateFor(p);
      const problem = submitProblem(gate, p.captions, (id) => registry.manifest(id).name);
      if (problem) throw new ApiError(problem, "invalid");
      p.status = nextStatus(p.status, "submit") ?? p.status;
      p.changesRequested = false;
      p.issues = [];
      p.review = mockReview(p);
      p.score = Math.min(...gate.map((g) => gateScore(g.checks, p.review!)));
      getDb().qualityChecks[p.id] = [...gate[0].checks, ...p.review.checks].map(({ label, status, note }) => ({ label, status, ...(note ? { note } : {}) }));
      addAudit(me().name, "web", `Sent “${p.title}” for approval`);
      return p;
    }),
  /** (A3) Runs the quality gate on the saved post now (the demo's stand-in reviewer); the status doesn't change. */
  review: (id: string) =>
    authWrite(() => {
      const p = findPost(id);
      if (LOCKED.includes(p.status)) throw new ApiError("This post is already out, so it can't be changed.", "conflict");
      const gate = gateFor(p);
      p.review = mockReview(p);
      p.score = Math.min(...gate.map((g) => gateScore(g.checks, p.review!)));
      getDb().qualityChecks[p.id] = [...(gate[0]?.checks ?? []), ...p.review.checks].map(({ label, status, note }) => ({ label, status, ...(note ? { note } : {}) }));
      return p;
    }, "The check couldn't run right now. Try again in a moment."),
  /** A new post from the studio's start screen. The AI and product starts write a caption; blank starts empty. */
  create: (input: { start: "ai" | "product" | "blank"; brief?: string; productId?: string; date?: string }) =>
    authWrite(() => {
      const db = getDb();
      const product = input.productId ? db.products.find((x) => x.id === input.productId) : undefined;
      const start = studioStart(input, { product, workspace: db.workspace, now: nowWall(), posts: db.posts, grid: bestGrid() });
      if ("problem" in start) throw new ApiError(start.problem, "invalid");
      const p = ideaPost({ title: start.title, at: start.at, productId: start.productId, format: "image", pillar: start.pillar });
      p.status = "draft";
      p.captions = start.captions;
      db.posts.push(p);
      addAudit(me().name, "web", `Started “${p.title}” in the studio`);
      return p;
    }),
  /** AI rewrite chips. Translate copies the meaning of the default-language caption into the chosen language. `lang` and
   *  `platform` tell the real text engine the caption's language and limit; the mock's stand-in doesn't need them. */
  rewrite: (input: { text: string; kind: RewriteKind; productId: string | null; source?: string; lang?: string; platform?: PlatformId }) =>
    authWrite(() => {
      const db = getDb();
      const product = input.productId ? db.products.find((x) => x.id === input.productId) : undefined;
      const price = product ? captionPrice(product, db.workspace.region, db.workspace.category, input.lang ?? db.workspace.languages.default) : null;
      const ruled = (t: string) => rewrite(t, input.kind, { price, region: db.workspace.region, source: input.source });
      const text = input.kind === "translate" ? ruled(input.text) : editWords(input.text, db.workspace.category, ruled);
      // The demo's stand-in plays the AI; the real API says when it had to use the simple version instead.
      return { text, fallback: null as AiFallback | null, capScope: null as CapScope | null };
    }, "The AI couldn't rewrite that right now. Your text is unchanged."),
  /** (A2) "Write it": the demo writes the rule-based options (the mock never calls a model) for every platform version
   *  in the default language, the first pre-selected, and the post becomes a draft. The real API runs the text engine. */
  /** `opts.brief` is for the real text engine (the stand-in writes from the facts); `onProgress` gets the job's
   *  progress on the real API (the mock finishes at once). */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- see above
  generate: (id: string, _opts?: { brief?: string; onProgress?: (pct: number) => void }) =>
    authWrite(() => {
      const db = getDb();
      const p = findPost(id);
      if (LOCKED.includes(p.status)) throw new ApiError("This post is already out, so it can't be changed.", "conflict");
      const product = p.productId ? db.products.find((x) => x.id === p.productId) : undefined;
      if (product && isOutOfStock(product)) throw new ApiError(`${product.name} is out of stock, so the AI doesn't write posts that promote it.`, "invalid");
      const camp = p.campaignId ? db.campaigns.find((c) => c.id === p.campaignId) : undefined;
      if (needsGiveawayDetails({ title: p.title, campaignName: camp?.name, giveaway: p.giveaway })) throw new ApiError(GIVEAWAY_MISSING, "invalid");
      const ws = db.workspace;
      const ai = simplePostAi(
        { ...simpleFacts(p.title, product), platforms: p.platforms, defaultLanguage: ws.languages.default, languages: ws.languages.captions, brandHashtags: ws.brand.hashtags },
        ws.region,
        (pid) => registry.manifest(pid),
        { at: new Date().toISOString(), fallback: null },
      );
      p.ai = ai;
      p.versions = Object.fromEntries(
        p.platforms.map((pid) => {
          const v = ai.versions[pid]!;
          const captions = { ...p.captions, ...Object.fromEntries(Object.entries(v.captions).map(([l, set]) => [l, set.options[set.best].text])) };
          return [pid, { captions, hashtags: v.hashtags, ratio: p.versions?.[pid]?.ratio || defaultRatio(registry.manifest(pid)) }];
        }),
      );
      p.captions = { ...p.versions[p.platforms[0]]!.captions };
      if (p.status === "idea") p.status = "draft";
      addAudit(me().name, "web", `The AI wrote captions for “${p.title}”`);
      return p;
    }, "The AI couldn't write this post right now. Try again in a moment."),
  /** (A2) Puts one of the AI's caption options in a platform version's caption. */
  useOption: (id: string, input: { platform: PlatformId; lang: string; index: number }) =>
    write(() => {
      const p = findPost(id);
      if (LOCKED.includes(p.status)) throw new ApiError("This post is already out, so it can't be changed.", "conflict");
      const option = p.ai?.versions[input.platform]?.captions[input.lang]?.options[input.index];
      if (!option || !p.platforms.includes(input.platform)) throw new ApiError("That caption option isn't there any more. Reload the post.", "invalid");
      const before = contentOf(p);
      const v = p.versions?.[input.platform] ?? { captions: { ...p.captions }, hashtags: [], ratio: defaultRatio(registry.manifest(input.platform)) };
      p.versions = { ...p.versions, [input.platform]: { ...v, captions: { ...v.captions, [input.lang]: option.text } } };
      if (input.platform === p.platforms[0]) p.captions = { ...p.versions[input.platform]!.captions };
      if (p.status === "idea") p.status = "draft";
      recheckSchedule(p, before, p.status);
      addAudit(me().name, "web", `Picked another AI caption for “${p.title}”`);
      return p;
    }),
  /** A new AI background for the image (the drawn stand-in steps through five). The product itself is never changed,
   *  and it isn't an edit (no version bump), like the real image engine (A7). Returns the post. */
  newImage: (id: string) =>
    authWrite(() => {
      const p = findPost(id);
      p.imageSeed = ((p.imageSeed ?? 0) + 1) % 5;
      return { ...p };
    }, "The image didn't generate. Try again in a moment."),
  /** (A7.5 browser test) "Re-render": the same design again with the product's current name and price (the drawn
   *  stand-in stays on its drawing). Not an edit. Returns the post. */
  rerenderImage: (id: string) =>
    authWrite(() => {
      const p = findPost(id);
      addAudit(me().name, "web", `Re-rendered the image for “${p.title}”`);
      return { ...p };
    }, "The image didn't re-render. Try again in a moment."),
};

/* ---------- video ---------- */
const STEPS = ["Prepare scenes", "Add text", "Add music", "Render 1080×1920", "Check quality"];

function projectFor(postId: string): VideoProject {
  const db = getDb();
  if (db.video.postId === postId) return db.video;
  const saved = db.videos?.[postId];
  if (saved) return saved;
  const p = findPost(postId);
  return { postId, title: p.title, lengthSec: 15, ratio: "9:16", template: db.video.templates[0].key, templates: db.video.templates, scenes: [], music: db.video.music.map((m, i) => ({ ...m, selected: i === 0 })), render: { state: "idle", steps: STEPS } };
}
function store(v: VideoProject) {
  const db = getDb();
  if (db.video.postId === v.postId) db.video = v;
  else db.videos = { ...(db.videos ?? {}), [v.postId]: v };
  return v;
}

export type VideoPatch = Partial<Pick<VideoProject, "template" | "textStyle" | "subtitles" | "scenes">> & { music?: string };

export const studioVideoApi = {
  /** The video for a post (no id = the demo project). */
  get: (postId?: string) => read("page", () => projectFor(postId ?? getDb().video.postId), () => ({ ...projectFor(postId ?? getDb().video.postId), scenes: [] })),
  /** Makes the scenes from the post's product photos (or the campaign's products), then renders. */
  make: (postId: string, template: string) =>
    authWrite(() => {
      const db = getDb();
      const p = findPost(postId);
      const camp = p.campaignId ? db.campaigns.find((c) => c.id === p.campaignId) : undefined;
      // (A8 browser test) the post's own product and its campaign's, never other products: a post without one gets a
      // video of its own words
      const ids = [...new Set([p.productId, ...(camp?.productIds ?? [])].filter(Boolean) as string[])];
      const products = ids.map((id) => db.products.find((x) => x.id === id)!).filter(Boolean);
      const items = products.map((x) => ({ productId: x.id, name: x.name, price: priceText(x, db.workspace.region, productKindOf(db.workspace.category)) || null }));
      const v = projectFor(postId);
      const caption = Object.values(p.captions).find((c) => c?.trim()) ?? "";
      const scenes = items.length ? planScenes(template, items, p.title, v.lengthSec) : planWordScenes(template, p.title, caption, v.lengthSec);
      if (!scenes.length) throw new ApiError("Write the post's text first: a video without a product is made from its words.", "invalid");
      return store({ ...v, template, scenes, render: { state: "done", steps: STEPS } });
    }, "The video couldn't be made right now. Try again in a moment."),
  update: (postId: string, patch: VideoPatch) =>
    write(() => {
      const v = projectFor(postId);
      const { music, ...rest } = patch;
      return store({ ...v, ...rest, music: music ? v.music.map((m) => ({ ...m, selected: m.title === music })) : v.music, render: { ...v.render, state: v.render.state === "done" ? "idle" : v.render.state } });
    }),
  /** `fresh` (A8 re-test): "New video" (the real engine takes other scenes and music; the demo has no file). */
  render: (postId: string, o?: { fresh?: boolean }) =>
    authWrite(() => {
      void o;
      if (studioControls.failNextRender) {
        studioControls.failNextRender = false;
        throw new ApiError("The track didn't load, so the render stopped. Your scenes are saved.");
      }
      return store({ ...projectFor(postId), render: { state: "done", steps: STEPS } });
    }, "The track didn't load, so the render stopped. Your scenes are saved."),
  /** Puts the finished video on the post (as a reel). */
  use: (postId: string) =>
    write(() => {
      const v = projectFor(postId);
      if (!v.scenes.length) throw new ApiError("Make the video first.", "invalid");
      const p = findPost(postId);
      if (LOCKED.includes(p.status)) throw new ApiError("This post is already out, so it can't be changed.", "conflict");
      p.hasVideo = true;
      // (LI1) a platform without Reels posts it as an ordinary video; a post only for those is a video post
      const reels = (id: PlatformId) => takesFormat(registry.manifest(id), "reel");
      const on = p.platforms.filter(reels);
      const fit = fitPlatforms("reel", on.length ? on : workIds().filter(reels), (id) => registry.manifest(id));
      p.format = fit.format;
      p.platforms = fit.platforms;
      addAudit(me().name, "web", `Added a video to “${p.title}”`);
      return p;
    }),
  /** (A8 re-test) "Keep the current one": the newer render goes; the post keeps its video (the demo has no files). */
  keep: (postId: string) =>
    write(() => {
      const p = findPost(postId);
      if (LOCKED.includes(p.status)) throw new ApiError("This post is already out, so it can't be changed.", "conflict");
      p.newVideo = null;
      return p;
    }),
  setTextStyle: (postId: string, s: VideoTextStyle) => studioVideoApi.update(postId, { textStyle: s }),
};
