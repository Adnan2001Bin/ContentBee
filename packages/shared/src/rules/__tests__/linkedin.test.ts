/* (LI1) A platform whose only route is the customer's own browser, that a business joins itself and that needs its own
   notice: the manifest's values, the route, formats that other platforms name differently, which platforms a workspace
   works with, starting hours, the protocol's version gate, the notice's words and the gate's photo and video lines. */
import { describe, expect, it } from "vitest";
import { weekendFor, gridsWithStart, startingGrid, startingTimeNote } from "../../markets/best-times";
import { commonFormats, fitPlatforms, formatOn, planFormats, takesFormat } from "../../platforms/formats";
import { registry } from "../../platforms/registry";
import { FORMATS, type PlatformId } from "../../platforms/types";
import { validateAgainstManifest } from "../../platforms/validate";
import { BROWSER_FORMATS, BROWSER_PLATFORMS, extensionKnows, isAvatarUrl, isPlatformUrl, Job, parseResult, PLATFORM_HOSTS, PLATFORM_MIN_VERSION } from "../browser-protocol";
import { accountLabelFor, browserOnly, browserPlatformNames, browserPlatforms, errorOutcome, needsNotice, noticeAccepted, platformRoute, riskPlatformNames, scannable } from "../browser-route";
import { browserTexts, fill } from "../browser-texts";
import { ownPhotoChecks, photoWarnings, pickPhotos, textPostPlan } from "../own-photo";
import { formatForMedia, ownVideoChecks, placementName, videoFormatChoices, videoFormatFor, videoRuleFor } from "../own-video";
import { ideaFields, planWeek } from "../posts";
import { firstPlanPlatforms } from "../onboarding-content";
import { qualityChecks } from "../quality";
import { canCarry, versionFor } from "../studio";
import { stopSign } from "../trend-page";
import { platformsInUse, workspacePlatforms } from "../workspace-platforms";

const li = registry.manifest("linkedin");
const manifest = (id: PlatformId) => registry.manifest(id);
const UUID = "01a298f2-2de8-718c-9e6c-f4aebf2ee44c";

describe("the manifest", () => {
  it("posts text, photos, several photos and video; documents later; limits from the official help pages", () => {
    expect(li.status).toBe("enabled");
    expect(li.formats).toEqual(["text", "image", "carousel", "video"]);
    expect(li.text).toMatchObject({ maxCaption: 3000, hashtagsAdvised: 3, linksClickable: true, textOnlyPosts: true });
    expect(li.media.carousel).toEqual({ min: 2, max: 20 });
    expect(li.media.image).toMatchObject({ maxMB: 5, crops: true });
    expect(li.media.videoFormats!.video).toMatchObject({ minSec: 3, maxSec: 600, maxMB: 5120 });
    expect(li.apiGaps.join(" ")).toMatch(/Documents/);
    expect(li.docsCheckedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(li.docs!.every((u) => new URL(u).hostname === "www.linkedin.com")).toBe(true);
  });

  it("the browser is its only route; it reads its own posts' comments, never trends or insights", () => {
    expect(li.routes).toEqual(["browser"]);
    expect(browserOnly(li)).toBe(true);
    expect(browserOnly(registry.manifest("facebook"))).toBe(false);
    expect(li.browser).toMatchObject({ comments: true, notice: true });
    expect(li.browser!.trends ?? []).toEqual([]);
    expect(li.browser!.insights).toBeUndefined();
    expect(isPlatformUrl(li.browser!.homeUrl, "linkedin")).toBe(true);
    expect([...li.browser!.formats]).toEqual([...BROWSER_FORMATS.linkedin]);
    // whatever the workspace chose for the others, never a made-up official connection
    expect(platformRoute("linkedin", "api")).toBe("browser");
    expect(platformRoute("linkedin", "browser")).toBe("browser");
  });

  it("an account is a Company Page or a profile, and says which", () => {
    expect(li.accountTypes).toEqual(["page", "profile"]);
    expect(accountLabelFor(li, "page")).toBe("Company Page");
    expect(accountLabelFor(li, "profile")).toBe("Personal profile");
    expect(accountLabelFor(li)).toBe(li.accountLabel);
    expect(accountLabelFor(registry.manifest("facebook"), "page")).toBe(registry.manifest("facebook").accountLabel);
  });

  it("writing guidance stays inside the platform's limit and names no business, country or language", () => {
    expect(li.writing!.chars.max).toBeLessThan(li.text.maxCaption);
    expect(li.writing!.chars.min).toBeLessThan(li.writing!.chars.max);
    expect(li.writing!.tone).toMatch(/professional/);
  });
});

describe("the protocol", () => {
  const job = (body: unknown) => ({ jobId: UUID, key: "k1", workspaceId: UUID, expiresAt: "2026-12-25T15:00:00.000Z", body });
  it("an older extension is never sent this platform; the others are not affected", () => {
    const min = PLATFORM_MIN_VERSION.linkedin!;
    expect(extensionKnows("linkedin", "1.0.24")).toBe(false);
    expect(extensionKnows("linkedin", min)).toBe(true);
    expect(extensionKnows("linkedin", "")).toBe(false);
    expect(extensionKnows("facebook", "1.0.0")).toBe(true);
    expect(extensionKnows(null, "1.0.0")).toBe(true);
    const all = { browserAckAt: "2026-04-01T09:00", platformNotices: { linkedin: { at: "2026-04-01T09:00Z", by: null } }, connected: ["linkedin"] };
    expect(scannable([all], "1.0.24")).toEqual(["facebook", "instagram"]);
    expect(scannable([all], min)).toEqual(["facebook", "instagram", "linkedin"]);
  });

  it("nothing opens a platform before the notice that covers it: its own one, else the general one, never one for the other", () => {
    expect(needsNotice("linkedin")).toBe(true);
    expect(needsNotice("facebook")).toBe(false);
    const none = { browserAckAt: null, platformNotices: {} };
    const general = { browserAckAt: new Date(), platformNotices: {} };
    const own = { browserAckAt: null, platformNotices: { linkedin: { at: "2026-04-01T09:00Z", by: null } } };
    const ok = (w: Parameters<typeof noticeAccepted>[1]) => browserPlatforms().filter((p) => noticeAccepted(p, w));
    expect(ok(none)).toEqual([]);
    expect(ok(null)).toEqual([]);
    expect(ok(general)).toEqual(["facebook", "instagram"]);
    expect(ok(own)).toEqual(["linkedin"]);
    // by itself a browser looks there only while an account of it is connected; two businesses' rights add up
    expect(scannable([], "9.9.9")).toEqual([]);
    expect(scannable([{ ...own, connected: ["facebook"] }], "9.9.9")).toEqual([]);
    expect(scannable([{ ...own, connected: ["linkedin"] }], "9.9.9")).toEqual(["linkedin"]);
    expect(scannable([{ ...general, connected: ["linkedin"] }], "9.9.9")).toEqual(["facebook", "instagram"]);
    expect(scannable([{ ...general, connected: [] }, { ...own, connected: ["linkedin"] }], "9.9.9")).toEqual(["facebook", "instagram", "linkedin"]);
  });

  it("jobs and answers: only this platform's own pages, a kind for each account, its own picture host", () => {
    const pub = { kind: "publish", platform: "linkedin", account: { id: "700100200", name: "P" }, format: "carousel", caption: "Hi", media: [], mode: "post" };
    expect(Job.safeParse(job(pub)).success).toBe(true);
    expect(Job.safeParse(job({ ...pub, account: { id: "in:jane-doe", name: "Jane", handle: "jane-doe" } })).success).toBe(true);
    const read = (url: string) => job({ kind: "readMetrics", platform: "linkedin", account: { id: "1", name: "P" }, postId: "1", url });
    expect(Job.safeParse(read("https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000000/")).success).toBe(true);
    expect(Job.safeParse(read("https://linkedin.com.evil.example/feed/")).success).toBe(false);
    expect(Job.safeParse(job({ kind: "listAccounts", platforms: [...BROWSER_PLATFORMS] })).success).toBe(true);
    for (const h of PLATFORM_HOSTS.linkedin) expect(h).toMatch(/(^|\.)linkedin\.com$/);
    expect(isAvatarUrl("https://media.licdn.com/dms/image/a.jpg")).toBe(true);
    expect(isAvatarUrl("https://licdn.com.evil.example/a.jpg")).toBe(false);
    const a = parseResult("listAccounts", { accounts: [{ platform: "linkedin", id: "in:jane", name: "Jane", type: "profile" }, { platform: "linkedin", id: "42", name: "Acme", type: "page" }, { platform: "facebook", id: "1", name: "P" }], loggedIn: { linkedin: true } });
    expect(a?.accounts.map((x) => x.type)).toEqual(["profile", "page", undefined]);
    expect(parseResult("listAccounts", { accounts: [{ platform: "linkedin", id: "1", name: "x", type: "group" }], loggedIn: {} })).toBeNull();
  });

  it("a post only a limited group would see is a stop with a plain sentence", () => {
    const r = errorOutcome("limited_audience", "before_submit", { platform: "linkedin", account: "Acme" });
    expect(r.cls).toBe("permanent");
    expect(r.reason).toMatch(/LinkedIn is set to show new posts to a limited group only, so nothing was posted/);
  });

  it("login walls and restriction notices are stop signs", () => {
    expect(stopSign("https://www.linkedin.com/authwall?trk=x", "")).toBeTruthy();
    expect(stopSign("https://www.linkedin.com/uas/login?session_redirect=x", "")).toBeTruthy();
    expect(stopSign("https://www.linkedin.com/checkpoint/challenge/x", "")).toBeTruthy();
    expect(stopSign("https://www.linkedin.com/feed/", "Your account has been restricted")).toBeTruthy();
    expect(stopSign("https://www.linkedin.com/feed/", "Let's do a quick security check")).toBeTruthy();
    expect(stopSign("https://www.linkedin.com/in/jane/", "Jane Doe")).toBeNull();
  });
});

describe("the notice", () => {
  const t = browserTexts("en");
  const all = [t.notice.title, ...t.notice.body, t.notice.rules, t.notice.checkbox].join("\n");
  it("says plainly that the platform forbids it, what it may do, what we do about it, and that it's a choice", () => {
    const text = fill(all, { platform: "X" });
    expect(text).not.toMatch(/\{\w+\}/);
    expect(text).toMatch(/X's rules don't allow tools or browser extensions/);
    expect(text).toMatch(/can limit or close an account/);
    expect(text).toMatch(/we can't remove it/);
    expect(text).toMatch(/your choice/);
    expect(text).toMatch(/never asks for your password/);
    expect(t.notice.decline).toBe("Not now");
  });
  it("names no platform itself: every name comes from the registry", () => {
    const connect = Object.values(t.connect).flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)));
    for (const m of registry.list()) {
      for (const s of [all, ...connect, t.alwaysBrowser, t.riskFirst, ...t.riskBody, ...t.privacy]) expect(s, `${m.id}: ${s.slice(0, 60)}`).not.toMatch(new RegExp(`\\b${m.name.replace(/[^\w ]/g, "")}\\b`));
    }
  });
  it("the general notice is about the platforms without their own; the privacy page about all of them", () => {
    expect(riskPlatformNames()).toBe("Facebook and Instagram");
    expect(browserPlatformNames()).toBe("Facebook, Instagram, and LinkedIn");
    expect(browserPlatforms()).toEqual(["facebook", "instagram", "linkedin"]);
  });
});

describe("formats other platforms name differently", () => {
  it("a Reel is an ordinary video where there are no Reels; a story isn't anything else", () => {
    expect(formatOn(li, "reel")).toBe("video");
    expect(formatOn(li, "story")).toBeNull();
    expect(formatOn(registry.manifest("instagram"), "video")).toBeNull(); // unchanged: a feed video isn't made a Reel
    expect(takesFormat(li, "carousel")).toBe(true);
    expect(canCarry(li, "reel")).toBe(true);
    expect(canCarry(li, "story")).toBe(false);
  });

  it("formats every platform can take: Reels stay when one platform has none, and are videos when no platform has them", () => {
    const ms = (ids: PlatformId[]) => ids.map(manifest);
    expect(commonFormats(ms(["facebook", "instagram"]), FORMATS)).toEqual(FORMATS.filter((f) => ["facebook", "instagram"].every((id) => manifest(id as PlatformId).formats.includes(f))));
    expect(commonFormats(ms(["facebook", "instagram", "linkedin"]), FORMATS)).toContain("reel");
    expect(commonFormats(ms(["linkedin"]), FORMATS)).toEqual(["text", "image", "carousel", "video"]);
    // what a week is planned with: connecting an opt-in platform never takes a format away from the standard ones
    expect(planFormats(ms(["facebook", "instagram", "linkedin"]))).toEqual(planFormats(ms(["facebook", "instagram"])));
    expect(planFormats(ms(["facebook", "instagram"]))).toContain("story");
    expect(planFormats(ms(["linkedin"]))).toEqual(["text", "image", "carousel", "video"]);
  });

  it("an idea goes to the platforms that take its format, else becomes the nearest one they take", () => {
    const all: PlatformId[] = ["facebook", "instagram", "linkedin"];
    expect(fitPlatforms("story", all, manifest)).toEqual({ format: "story", platforms: ["facebook", "instagram"] });
    expect(fitPlatforms("reel", all, manifest)).toEqual({ format: "reel", platforms: all });
    expect(fitPlatforms("reel", ["linkedin"], manifest)).toEqual({ format: "video", platforms: ["linkedin"] });
    expect(fitPlatforms("story", ["linkedin"], manifest)).toEqual({ format: "image", platforms: ["linkedin"] });
    expect(fitPlatforms("text", ["instagram"], manifest)).toEqual({ format: "image", platforms: ["instagram"] });
    const f = ideaFields({ title: "Behind the scenes", at: "2026-12-28T10:00", productId: null, format: "story", platforms: ["linkedin"] }, ["en"], ["facebook"]);
    expect(f).toMatchObject({ format: "image", platforms: ["linkedin"] });
    // a planned week for a business that only posts there: nothing it can't post
    const week = planWeek({ date: "2026-12-28", weekStart: "monday", now: "2026-12-25T09:00", posts: [], products: [], business: { category: "software" } }).map((p) => ideaFields(p, ["en"], ["linkedin"]));
    expect(week.length).toBeGreaterThan(3);
    for (const p of week) expect(li.formats, p.title).toContain(p.format);
  });

  it("a video on Facebook, Instagram and LinkedIn stays a Reel; LinkedIn follows its own video rules", () => {
    const ms = [manifest("facebook"), manifest("instagram"), li];
    expect(videoFormatFor(ms)).toBe("reel");
    expect(videoFormatFor([li])).toBe("video");
    expect(videoFormatFor([li], "reel")).toBe("video");
    expect(videoFormatChoices([li])).toEqual(["video"]);
    expect(formatForMedia("image", [{ kind: "video" }], [li])).toBe("video");
    expect(videoRuleFor(li, "reel")).toEqual(videoRuleFor(li, "video"));
    expect(placementName(li, "reel")).toBe("LinkedIn videos");
    const tall = { seconds: 20, width: 1080, height: 1920, bytes: 5e6, mime: "video/mp4", codec: "h264" };
    expect(ownVideoChecks(li, "reel", tall).every((c) => c.status === "pass")).toBe(true);
    expect(ownVideoChecks(li, "reel", { ...tall, mime: "video/quicktime" }).find((c) => c.status === "fail")?.note).toMatch(/LinkedIn videos need MP4 or WEBM; yours is MOV/);
    expect(ownVideoChecks(li, "reel", { ...tall, seconds: 700 }).find((c) => c.status === "fail")?.note).toMatch(/3 seconds to 10 minutes/);
    expect(validateAgainstManifest(li, { id: "p", platform: "linkedin", format: "reel", caption: "Hi there", media: [{ kind: "video", ratio: "9:16", sizeMB: 5, type: "mp4", durationSec: 20 }] })).toEqual({ ok: true, issues: [] });
    expect(validateAgainstManifest(li, { id: "p", platform: "linkedin", format: "story", caption: "", media: [] }).issues.map((i) => i.message)).toContain("LinkedIn can't publish story posts.");
  });
});

describe("photos", () => {
  const photo = (width: number, height: number, bytes = 1e6, mime = "image/jpeg") => ({ width, height, bytes, mime });
  it("a photo LinkedIn would crop is a tip (it still goes out); one that is too big is refused", () => {
    const tall = ownPhotoChecks(li, "image", photo(1080, 1920));
    expect(tall.map((c) => c.status)).toEqual(["warn"]);
    expect(tall[0].note).toBe("LinkedIn feed photos should be between 4:5 and 3:1; this one is 9:16, so LinkedIn crops it.");
    expect(photoWarnings(["linkedin"], "image", [photo(1080, 1920)], manifest)).toEqual([expect.objectContaining({ platform: "linkedin", blocks: false })]);
    expect(ownPhotoChecks(li, "image", photo(1080, 1350)).every((c) => c.status === "pass")).toBe(true);
    expect(ownPhotoChecks(li, "image", photo(1080, 1080, 6 * 1024 * 1024)).some((c) => c.status === "fail")).toBe(true);
    const issues = validateAgainstManifest(li, { id: "p", platform: "linkedin", format: "image", caption: "Hi there", media: [{ kind: "image", ratio: "9:16", sizeMB: 1, type: "jpeg" }] });
    expect(issues.ok).toBe(true);
    expect(issues.issues).toEqual([expect.objectContaining({ code: "media_ratio", severity: "warning" })]);
    // the same shape is still refused where the platform refuses it
    expect(ownPhotoChecks(manifest("instagram"), "image", photo(1080, 1920)).some((c) => c.status === "fail")).toBe(true);
    expect(pickPhotos([{ id: "a", ...photo(1080, 1920) }], "image", [li]).map((p) => p.id)).toEqual(["a"]);
  });

  it("approving without a photo makes a text post on the platforms that take one", () => {
    expect(textPostPlan(["facebook", "instagram", "linkedin"], manifest)).toEqual({ keep: ["facebook", "linkedin"], skip: ["instagram"] });
  });

  it("the gate for a LinkedIn version: its own caption limit, hashtags and photo lines", () => {
    const long = "Teams lose hours to manual reports. ".repeat(30).trim();
    const checks = qualityChecks({ manifest: li, captions: { en: long }, hashtags: ["#a", "#b", "#c"], ratio: "1:1", product: null, region: { currency: "USD", locale: "en-US" }, banned: [], tone: "Professional", ownImages: true, format: "image", photos: [photo(1200, 627)] });
    expect(checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(checks.find((c) => c.label.startsWith("Caption length"))?.label).toMatch(/\/ 3,000$/);
    expect(checks.find((c) => c.label.startsWith("Hashtags"))).toMatchObject({ label: "Hashtags: 3 (3 advised)", status: "pass" });
    expect(versionFor({ captions: { en: "x" } }, li, ["#one", "#two", "#three", "#four"])).toMatchObject({ hashtags: ["#one", "#two"], ratio: "4:5" });
  });
});

describe("which platforms a workspace works with", () => {
  it("a business that never connects it sees no difference; connecting adds it", () => {
    expect(workspacePlatforms([])).toEqual(["facebook", "instagram"]);
    expect(workspacePlatforms(["facebook"])).toEqual(["facebook", "instagram"]);
    expect(workspacePlatforms(["facebook", "linkedin"])).toEqual(["facebook", "instagram", "linkedin"]);
    expect(workspacePlatforms(["linkedin"])).toEqual(["linkedin"]); // a business that is only there
    expect(workspacePlatforms(["tiktok"])).toEqual(["facebook", "instagram"]); // not enabled: never
  });
  it("lists keep a platform its old posts still have", () => {
    expect(platformsInUse(["facebook"], ["facebook", "linkedin"])).toEqual(["facebook", "instagram", "linkedin"]);
    expect(platformsInUse(["linkedin"], ["facebook"])).toEqual(["facebook", "linkedin"]);
    expect(platformsInUse(["facebook"], [])).toEqual(["facebook", "instagram"]);
  });
  it("the first week in onboarding: the connected ones, else the ones every business starts with", () => {
    const acc = { name: "A", handle: "a", accountType: "x", followers: 0, note: "" } as never;
    expect(firstPlanPlatforms({ accounts: {} })).toEqual(["facebook", "instagram"]);
    expect(firstPlanPlatforms({ accounts: { linkedin: acc } })).toEqual(["linkedin"]);
  });
});

describe("starting hours", () => {
  const hours = (row: number[]) => row.map((v, h) => (v > 0 ? h : -1)).filter((h) => h >= 0);
  it("LinkedIn keeps working hours on the country's working days, whatever the business sells", () => {
    for (const country of ["United States", "Germany"]) {
      const weekend = new Set(weekendFor(country));
      startingGrid("fashion", country, "linkedin").forEach((row, d) => expect(hours(row), `${country} ${d}`).toEqual([...(weekend.has(d) ? li.startingHours!.daysOff : li.startingHours!.workdays)].sort((a, b) => a - b)));
    }
    // the other platforms keep the category's hours
    expect(startingGrid("fashion", "United States", "facebook")).toEqual(startingGrid("fashion", "United States"));
    const g = gridsWithStart({}, ["facebook", "linkedin"], "fashion", "United States");
    expect(g.grids.facebook).toEqual(startingGrid("fashion", "United States"));
    expect(g.grids.linkedin).not.toEqual(g.grids.facebook);
    expect(g.guessed).toEqual(["facebook", "linkedin"]);
  });
  it("the reason says whose hours they are", () => {
    expect(startingTimeNote("software", ["linkedin"])).toBe("The time is a common good time on LinkedIn; we'll learn yours from your results.");
    expect(startingTimeNote("fashion", ["facebook", "linkedin"])).toMatch(/for clothing shops/);
    expect(startingTimeNote("fashion")).toMatch(/for clothing shops/);
  });
});
