/* Driver tests: the real built extension in Chromium, a fake ContentBee server, and LOCAL fixture pages answering for
   www.facebook.com, business.facebook.com and www.instagram.com (context.route). Every other outside request is aborted, so these tests can
   never reach the real sites. */
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test, type BrowserContext, type Page, type Route, type Worker } from "@playwright/test";
import sharp from "sharp";
import type { ClientMsg } from "@contentbee/shared/rules/browser-protocol";
import { FakeServer, GOOD_CODE } from "./fake-server";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXT = join(ROOT, "dist/test-unpacked");
const FIX = join(ROOT, "test/fixtures");
const PORT = 4891;
const PAGE_ID = "100200300";
const ASSET_ID = "999";

type BizCfg = { list: "listbox" | "unknown"; upload: "detached" | "menu" | "direct"; storyOn: boolean; after: "toast" | "navigate" | "morePosts"; changed: boolean; login: boolean };
const BIZ: BizCfg = { list: "listbox", upload: "detached", storyOn: false, after: "toast", changed: false, login: false };
const scenario = { biz: { ...BIZ }, igHome: "home", igHandle: "beebakery", fbPhotoOnly: false, trendStop: false, commentsChanged: false, inboxAs: "Bee Bakery", inboxSend: "ok" as "ok" | "stuck", igAs: "" };
/** (R4 fix 1) Business Suite inbox pages the reply jobs opened (asset id). */
const inboxHits: string[] = [];
/** (R4) Own post pages the comment jobs opened (path and time). */
const commentHits: { path: string; at: number }[] = [];
/** (R1) Trend pages the fake platforms served (path and time): pacing and limits are checked on these. */
const trendHits: { path: string; at: number }[] = [];
/** (R2) Own-insights pages the fake platforms served (path and time). */
const insightHits: { path: string; at: number }[] = [];
/** (R2) The Page whose public page is the insights fixture, and an asset id whose Business Suite pages show nothing. */
const OWN_PAGE_ID = "100200999";
const BLANK_ASSET = "998";
/** What the fake Business Suite composer published (the fake public Page shows these). */
type FbPost = { id: string; text: string; to: string[]; story: boolean; boost: boolean; scheduled: boolean; media: { name: string; type: string; size: number; isFile?: boolean }[] };
const fbPosts: FbPost[] = [];
const composerHits: string[] = [];
/** File choosers any page tried to open (must stay 0: the computer's file window never opens). */
let choosers = 0;
const outside: string[] = [];

let server: FakeServer;
let context: BrowserContext;
let sw: Worker;
let extId: string;
let n = 0;
const jid = () => `job-${++n}`;

const fbAccount = { id: PAGE_ID, name: "Bee Bakery", handle: "", assetId: ASSET_ID };
const igAccount = () => ({ id: "beebakery", name: "beebakery", handle: "beebakery" });

async function fixture(route: Route) {
  const url = new URL(route.request().url());
  const host = url.hostname;
  let file: string | null = null;
  if (host === "business.facebook.com") {
    if (url.pathname === "/__post" && route.request().method() === "POST") {
      const p = JSON.parse(route.request().postData() ?? "{}") as Omit<FbPost, "id">;
      fbPosts.push({ ...p, id: `pfbid0${Date.now()}${fbPosts.length}` });
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    }
    // (R2) Business Suite insights (an asset id whose pages show nothing for the "no numbers" case)
    if (url.pathname.startsWith("/latest/insights/") && url.searchParams.get("asset_id") === BLANK_ASSET) file = "insights/blank.html";
    else if (url.pathname === "/latest/insights/results") file = "insights/fb-results.html";
    else if (url.pathname === "/latest/insights/people" && url.searchParams.get("audience_tab") === "demographics") file = "insights/fb-people.html";
    else if (url.pathname === "/latest/composer/") {
      composerHits.push(url.searchParams.get("asset_id") ?? "");
      file = scenario.biz.login ? "facebook/login.html" : "facebook/composer.html";
    } else if (url.pathname === "/latest/posts/published_posts") file = "facebook/published.html";
    // (R4 fix 1) Business Suite → Inbox → Facebook comments (replies go out as the Page)
    else if (url.pathname === "/latest/inbox/facebook") {
      inboxHits.push(url.searchParams.get("asset_id") ?? "");
      file = "facebook/inbox.html";
    }
  } else if (host === "www.facebook.com") {
    if (url.pathname === "/rivalpage" || url.pathname === "/rivalpage/") file = "trends/fb-page.html";
    else if (url.pathname === "/profile.php" && url.searchParams.get("id") === OWN_PAGE_ID) file = "insights/fb-page.html";
    else if (url.pathname.startsWith("/pages/")) file = "facebook/pages.html";
    // (R4) the Page's own posts with comments; (R3 follow-up) post pages in the newer layouts and a deleted post
    else if (/^\/\d+\/posts\/pfbidC\w*$/.test(url.pathname)) file = "comments/fb-post.html";
    else if (/^\/\d+\/posts\/pfbidNEW\w*$/.test(url.pathname)) file = "facebook/post-new.html";
    else if (/^\/\d+\/posts\/pfbidUNIT\w*$/.test(url.pathname)) file = "facebook/post-unit.html";
    else if (/^\/\d+\/posts\/pfbidGONE\w*$/.test(url.pathname)) file = "facebook/gone.html";
    else if (/^\/\d+\/posts\//.test(url.pathname)) file = "facebook/post.html";
    else if (url.pathname === "/photo/") file = "facebook/photo.html";
    else if (url.pathname === "/profile.php" || /^\/\d+\/?$/.test(url.pathname)) file = "facebook/page.html";
  } else if (host === "www.instagram.com") {
    if (url.pathname === "/__state") file = "blank";
    else if (/^\/p\/CMT[\w-]*\/?$/.test(url.pathname)) file = "comments/ig-post.html";
    else if (/^\/explore\/(tags\/[\w]+\/)?$/.test(url.pathname) || url.pathname === "/rivalbakery/") file = "trends/ig-grid.html";
    else if (/^\/(p|reel)\/TR[\w-]+\/?$/.test(url.pathname)) file = "trends/ig-post.html";
    // (R2) the own account's profile (and someone else's, logged in), its insights page and its own posts
    else if (url.pathname === "/beeown/" || url.pathname === "/notmine/") file = "insights/ig-profile.html";
    else if (url.pathname === "/accounts/insights/") file = "insights/ig-insights.html";
    else if (/^\/(p|reel)\/OWN[\w-]+\/?$/.test(url.pathname)) file = "insights/own-post";
    else if (url.pathname === "/") file = `instagram/${scenario.igHome}.html`;
    else if (/^\/(p|reel)\/[\w-]+\/?$/.test(url.pathname)) file = "instagram/post.html";
    else if (/^\/[\w.]+\/?$/.test(url.pathname)) file = "instagram/profile.html";
  }
  if (!file) {
    outside.push(url.href);
    return route.abort();
  }
  if (file.startsWith("trends/")) trendHits.push({ path: url.pathname, at: Date.now() });
  if (file.startsWith("insights/")) insightHits.push({ path: url.pathname, at: Date.now() });
  if (file.startsWith("comments/")) commentHits.push({ path: url.pathname, at: Date.now() });
  // (R2) an own post: the trend post page (comments from other people that must never leave the page)
  if (file === "insights/own-post") file = "trends/ig-post.html";
  let body =
    file === "blank"
      ? "<!doctype html><html lang=en><body>state</body></html>"
      : file === "insights/blank.html"
        ? "<!doctype html><html lang=en><body><div role=main><h1>Insights</h1><p>Loading…</p></div></body></html>"
        : await readFile(join(FIX, file), "utf8");
  const cfg = { page: "Bee Bakery", ig: "beebakery", other: "Hive Coffee", ...scenario.biz };
  body = body
    .replaceAll("{{TITLE}}", url.pathname.split("/").filter(Boolean).join(" "))
    .replaceAll("{{STOP}}", scenario.trendStop ? `<div role="dialog"><h2>Help us confirm it's you</h2><p>We noticed unusual activity.</p></div>` : "")
    .replaceAll("{{OWN}}", url.pathname === "/beeown/" ? `<a href="/accounts/edit/" role="link">Edit profile</a> <a href="/accounts/insights/?timeframe=30&amp;utm=x" role="link">Professional dashboard</a>` : "")
    .replaceAll("{{HANDLE}}", scenario.igHandle)
    .replaceAll("{{COMMENTS_CHANGED}}", JSON.stringify(scenario.commentsChanged))
    .replaceAll("{{POST_AS}}", "Adnan Personal")
    .replaceAll("{{INBOX_PAGE}}", "Bee Bakery")
    .replaceAll("{{INBOX_AS}}", scenario.inboxAs)
    .replaceAll("{{INBOX_SEND}}", scenario.inboxSend)
    .replaceAll("{{IG_AS}}", scenario.igAs ? `<span>Commenting as ${scenario.igAs}</span>` : "")
    .replaceAll("{{CFG}}", JSON.stringify(cfg))
    .replaceAll("{{PHOTO_ONLY}}", JSON.stringify(scenario.fbPhotoOnly))
    .replaceAll("{{POSTS}}", JSON.stringify(fbPosts.map((p) => ({ id: p.id, text: p.text }))));
  return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body });
}

async function stateOf(host: "instagram", key: string): Promise<unknown[]> {
  const page = await context.newPage();
  await page.goto(`https://www.${host}.com/__state`);
  const v = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "[]"), key);
  await page.close();
  return v as unknown[];
}

const result = (m: ClientMsg) => {
  expect(m.t, JSON.stringify(m)).toBe("result");
  return (m as Extract<ClientMsg, { t: "result" }>).data as Record<string, unknown>;
};
const error = (m: ClientMsg) => {
  expect(m.t, JSON.stringify(m)).toBe("error");
  return m as Extract<ClientMsg, { t: "error" }>;
};

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  server = new FakeServer(PORT);
  await server.start();
  const jpeg = await sharp({ create: { width: 64, height: 80, channels: 3, background: { r: 240, g: 180, b: 0 } } }).jpeg().toBuffer();
  for (const t of ["photo1", "photo2", "photo3"]) server.media.set(`${t}_${"m".repeat(24)}`, { body: jpeg, mime: "image/jpeg" });
  server.media.set(`video1_${"m".repeat(24)}`, { body: Buffer.from("00000018667479706d703432000000006d703432".repeat(64), "hex"), mime: "video/mp4" });

  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  await context.route("**/*", (route) => {
    if (process.env.ROUTE_LOG) console.log(new Date().toISOString().slice(11, 23), route.request().method(), route.request().url().slice(0, 120));
    const u = new URL(route.request().url());
    if (u.hostname.endsWith("facebook.com") || u.hostname.endsWith("instagram.com"))
      return fixture(route).catch((err: unknown) => {
        console.log("fixture failed", u.href, err);
        throw err;
      });
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.protocol === "chrome-extension:" || u.protocol === "about:" || u.protocol === "blob:" || u.protocol === "data:") return route.continue();
    outside.push(u.href);
    return route.abort();
  });
  context.on("page", (p) => {
    p.on("filechooser", () => choosers++);
    if (process.env.ROUTE_LOG) {
      const log = (what: string) => console.log(new Date().toISOString().slice(11, 23), "page", what, p.url().slice(0, 80));
      p.on("load", () => log("load"));
      p.on("domcontentloaded", () => log("dcl"));
      p.on("close", () => log("close"));
      p.on("requestfailed", (r) => log(`requestfailed ${r.url().slice(0, 60)} ${r.failure()?.errorText}`));
      p.on("requestfinished", (r) => log(`finished ${r.url().slice(0, 60)}`));
    }
  });
  [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker");
  extId = sw.url().split("/")[2];
  // dev-build-only test settings: short waits, a background tab instead of a minimised window
  await sw.evaluate(() => chrome.storage.local.set({ "cb.dev": { fastPace: true, betweenJobsMs: 0, windowMode: "tab" } }));
});

test.afterAll(async () => {
  await context?.close();
  await server?.stop();
});

const media = (token: string, kind: "image" | "video" = "image") => ({ token: `${token}_${"m".repeat(24)}`, kind, mime: kind === "video" ? "video/mp4" : "image/jpeg", name: kind === "video" ? "clip.mp4" : `${token}.jpg` });
const fbPost = (key: string, o: Record<string, unknown> = {}) => ({ jobId: jid(), key, body: { kind: "publish" as const, platform: "facebook" as const, account: fbAccount, format: "text" as const, caption: "Fresh honey cake, out of the oven at 9. #honey", media: [] as ReturnType<typeof media>[], mode: "post" as const, ...o } });
const igPost = (key: string, o: Record<string, unknown> = {}) => ({ jobId: jid(), key, body: { kind: "publish" as const, platform: "instagram" as const, account: igAccount(), format: "image" as const, caption: "Our honey cake, sliced.\nCome by today!", media: [media("photo1")], mode: "post" as const, ...o } });

test("pairs from the popup with the code from TrendBerry", async () => {
  const popup: Page = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await expect(popup.locator("#status")).toHaveText("Not connected to TrendBerry yet");
  await expect(popup.locator("#version")).toHaveText("Version 1.0.26");
  await popup.fill("#code", "TB-WRONG-123");
  await popup.click("#pairButton");
  await expect(popup.locator("#pairMsg")).toContainText("That code is wrong");
  await popup.fill("#code", GOOD_CODE.toLowerCase());
  await popup.click("#pairButton");
  await expect(popup.locator("#pairMsg")).toHaveText("Connected to Bee Bakery.");
  await server.connected();
  await expect(popup.locator("#status")).toHaveText("Connected · ready to post");
  await expect(popup.locator("#workspaces")).toContainText("Bee Bakery");
  const hello = server.received.find((m) => m.t === "hello") as Extract<ClientMsg, { t: "hello" }>;
  expect(hello).toMatchObject({ v: 1, ext: { version: "1.0.26", browser: "chrome" } });
  await popup.close();
});

test("Facebook: text post through Business Suite, posted as the Page only, with the self-checks reported", async () => {
  const job = fbPost("fb-text-1");
  const data = result(await server.run(job));
  expect(data).toMatchObject({ found: true });
  // The link is read from the public Page, without Facebook's tracking parameters.
  expect(String(data.url)).toMatch(new RegExp(`^https://www\\.facebook\\.com/${PAGE_ID}/posts/pfbid0\\d+$`));
  expect(composerHits.at(-1)).toBe(ASSET_ID);
  // Debugger mode attached to the job tab (no "unavailable" step) and the CDP commands broke nothing.
  expect(server.progressOf(job.jobId)).not.toContain("debugger_unavailable");
  expect(server.progressOf(job.jobId)).toEqual(expect.arrayContaining(["composer_found", "account_chosen", "caption_trusted", "caption_typed", "submitted", "published", "posted"]));
  expect(fbPosts).toHaveLength(1);
  expect(fbPosts[0].text).toContain("Fresh honey cake, out of the oven at 9.");
  // "Post to" was the Page AND its Instagram: the driver unticked Instagram (whose name looks like the Page's).
  expect(fbPosts[0]).toMatchObject({ to: ["facebook:Bee Bakery"], story: false, boost: false, scheduled: false, media: [] });
});

test("Facebook: photo post (downloaded with the device token, given to Business Suite's detached file input through the page-world hook, upload checked)", async () => {
  const hits = server.mediaHits;
  const job = fbPost("fb-photo-1", { format: "image", caption: "Two photos of the new tarts", media: [media("photo1"), media("photo2")] });
  const data = result(await server.run(job));
  expect(data.found).toBe(true);
  expect(server.mediaHits - hits).toBe(2);
  // Each sub-step is reported, so a live stop says where it stopped.
  expect(server.progressOf(job.jobId)).toEqual(expect.arrayContaining(["download_media", "picker_caught", "files_set", "change_sent", "uploading", "upload_seen", "upload_done", "posted"]));
  // The files arrived as real File objects of the page, with their bytes (made in the page's world from the bytes).
  expect(fbPosts.at(-1)).toMatchObject({ to: ["facebook:Bee Bakery"], media: [expect.objectContaining({ type: "image/jpeg", isFile: true, name: "photo1.jpg" }), expect.objectContaining({ type: "image/jpeg", isFile: true })] });
  expect(fbPosts.at(-1)!.media[0].size).toBeGreaterThan(100);
});

test("Facebook: an “Upload from desktop” menu with an input in the page", async () => {
  scenario.biz = { ...BIZ, upload: "menu" };
  try {
    const data = result(await server.run(fbPost("fb-menu-1", { format: "image", caption: "One more tart photo", media: [media("photo3")] })));
    expect(data.found).toBe(true);
    expect(fbPosts.at(-1)).toMatchObject({ to: ["facebook:Bee Bakery"], media: [expect.objectContaining({ type: "image/jpeg" })] });
  } finally {
    scenario.biz = { ...BIZ };
  }
});

test("Facebook: a picker opened straight from “Add photo/video”, the Story switch turned off, and a composer that moves on after Publish", async () => {
  scenario.biz = { ...BIZ, upload: "direct", storyOn: true, after: "navigate" };
  try {
    const job = fbPost("fb-video-1", { format: "reel", caption: "How we glaze the honey cake", media: [media("video1", "video")] });
    const data = result(await server.run(job));
    expect(data).toMatchObject({ found: true });
    expect(String(data.url)).toContain(`/${PAGE_ID}/posts/pfbid0`);
    expect(fbPosts.at(-1)).toMatchObject({ to: ["facebook:Bee Bakery"], story: false, media: [expect.objectContaining({ type: "video/mp4" })] });
  } finally {
    scenario.biz = { ...BIZ };
  }
});

test("a repeated job key returns the stored result and never posts again", async () => {
  const before = fbPosts.length;
  const data = result(await server.run(fbPost("fb-text-1")));
  expect(data).toMatchObject({ found: true, repeated: true });
  expect(fbPosts.length).toBe(before);
});

test("Facebook: check mode finds an existing post on a new-Pages-experience Page and says when there is none, never posting", async () => {
  const before = fbPosts.length;
  const composer = composerHits.length;
  expect(result(await server.run(fbPost("fb-check-1", { mode: "check" })))).toMatchObject({ found: true, url: expect.stringMatching(new RegExp(`/${PAGE_ID}/posts/pfbid0\\d+$`)) });
  expect(result(await server.run(fbPost("fb-check-2", { mode: "check", caption: "A caption that was never posted" })))).toEqual({ found: false });
  // Accounts linked before the asset id existed can still be checked (the public Page needs only the profile id).
  expect(result(await server.run(fbPost("fb-check-3", { mode: "check", account: { id: PAGE_ID, name: "Bee Bakery", handle: "" } })))).toMatchObject({ found: true });
  expect(fbPosts.length).toBe(before);
  expect(composerHits.length).toBe(composer);
});

test("Facebook: an unknown composer or “Post to” list stops with ui_changed before submit and posts nothing", async () => {
  const before = fbPosts.length;
  try {
    scenario.biz = { ...BIZ, changed: true };
    expect(error(await server.run(fbPost("fb-changed-1")))).toMatchObject({ code: "ui_changed", stage: "before_submit", message: expect.stringContaining("Business Suite post composer") });
    scenario.biz = { ...BIZ, list: "unknown" };
    expect(error(await server.run(fbPost("fb-changed-2")))).toMatchObject({ code: "ui_changed", stage: "before_submit", message: expect.stringContaining("“Post to” account list") });
  } finally {
    scenario.biz = { ...BIZ };
  }
  expect(fbPosts.length).toBe(before);
});

test("Facebook: not logged in, and a Page linked before its asset id was known", async () => {
  const before = fbPosts.length;
  scenario.biz = { ...BIZ, login: true };
  try {
    expect(error(await server.run(fbPost("fb-login-1")))).toMatchObject({ code: "not_logged_in", stage: "before_submit" });
  } finally {
    scenario.biz = { ...BIZ };
  }
  const composer = composerHits.length;
  const e = error(await server.run(fbPost("fb-noasset-1", { account: { id: PAGE_ID, name: "Bee Bakery", handle: "" } })));
  expect(e).toMatchObject({ code: "account_not_found", stage: "before_submit" });
  expect(e.message).toContain("Look for your Pages again");
  expect(composerHits.length).toBe(composer);
  expect(fbPosts.length).toBe(before);
});

test("Facebook: reads a post's visible numbers", async () => {
  const data = result(await server.run({ jobId: jid(), key: "m1", body: { kind: "readMetrics", platform: "facebook", account: fbAccount, postId: "pfbid01", url: `https://www.facebook.com/${PAGE_ID}/posts/pfbid01` } }));
  expect(data).toEqual({ likes: 1200, comments: 34, shares: 5, views: 2345, reach: 3456 });
});

test("lists the Pages and the Instagram account in this browser (avatars only from the platforms' CDNs)", async () => {
  const data = result(await server.run({ jobId: jid(), key: "la1", body: { kind: "listAccounts", platforms: ["facebook", "instagram"] } }));
  expect(data.loggedIn).toEqual({ facebook: true, instagram: true });
  expect(data.accounts).toEqual([
    { platform: "facebook", id: PAGE_ID, name: "Bee Bakery", handle: "", assetId: ASSET_ID, avatarUrl: "https://scontent.xx.fbcdn.net/v/bee.jpg" },
    { platform: "facebook", id: "400500600", name: "Hive Coffee", handle: "" },
    { platform: "instagram", id: "beebakery", name: "beebakery", handle: "beebakery", avatarUrl: "https://scontent-lhr8-1.cdninstagram.com/v/beebakery.jpg" },
  ]);
});

test("Instagram: photo post, link read from the profile (skipping the pinned post)", async () => {
  const job = igPost("ig-photo-1");
  const data = result(await server.run(job));
  expect(data).toMatchObject({ found: true });
  expect(String(data.url)).toMatch(/^https:\/\/www\.instagram\.com\/p\/C\w+\/$/);
  // The caption went in with the browser's trusted input and Instagram's editor (the counter) took all of it.
  expect(server.progressOf(job.jobId)).toEqual(expect.arrayContaining(["composer_found", "upload_done", "caption_focus_trusted", "caption_trusted", "caption_typed", "submitted", "share_trusted", "posted"]));
  const posts = (await stateOf("instagram", "igposts")) as { caption: string; n: number; kind: string }[];
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ n: 1, kind: "post" });
  expect(posts[0].caption).toBe("Our honey cake, sliced.\nCome by today!");
});

test("Instagram: a caption the editor didn't take (DOM typing only, no debugger mode) stops before Share", async () => {
  await sw.evaluate(() => chrome.storage.local.set({ "cb.dev": { fastPace: true, betweenJobsMs: 0, windowMode: "tab", noDebugger: true } }));
  try {
    const before = (await stateOf("instagram", "igposts")).length;
    const job = igPost("ig-no-trusted");
    const err = await server.run(job);
    expect(err).toMatchObject({ t: "error", code: "ui_changed", stage: "before_submit" });
    expect(String((err as { message: string }).message)).toMatch(/caption didn't register \(Instagram counted 0 of \d+ characters\)/);
    expect(server.progressOf(job.jobId)).toEqual(expect.arrayContaining(["debugger_unavailable", "caption_dom"]));
    expect(server.progressOf(job.jobId)).not.toContain("submitted");
    expect((await stateOf("instagram", "igposts")).length).toBe(before);
  } finally {
    await sw.evaluate(() => chrome.storage.local.set({ "cb.dev": { fastPace: true, betweenJobsMs: 0, windowMode: "tab" } }));
  }
});

test("Instagram: carousel of three photos", async () => {
  const data = result(await server.run(igPost("ig-carousel-1", { format: "carousel", caption: "Three cakes for the weekend", media: [media("photo1"), media("photo2"), media("photo3")] })));
  expect(data.found).toBe(true);
  const posts = (await stateOf("instagram", "igposts")) as { n: number }[];
  expect(posts.at(-1)?.n).toBe(3);
});

test("Instagram: Reel from a video (the Reels notice is accepted)", async () => {
  const data = result(await server.run(igPost("ig-reel-1", { format: "reel", caption: "How we glaze the honey cake", media: [media("video1", "video")] })));
  expect(String(data.url)).toMatch(/^https:\/\/www\.instagram\.com\/reel\/C\w+\/$/);
});

test("Instagram: reads likes, comments and Reel views", async () => {
  const posts = (await stateOf("instagram", "igposts")) as { id: string; kind: string }[];
  const reel = posts.find((p) => p.kind === "reel")!;
  const photo = posts.find((p) => p.kind === "post")!;
  expect(result(await server.run({ jobId: jid(), key: "m2", body: { kind: "readMetrics", platform: "instagram", account: igAccount(), postId: photo.id, url: `https://www.instagram.com/p/${photo.id}/` } }))).toEqual({ likes: 1234, comments: 56 });
  expect(result(await server.run({ jobId: jid(), key: "m3", body: { kind: "readMetrics", platform: "instagram", account: igAccount(), postId: reel.id, url: `https://www.instagram.com/reel/${reel.id}/` } }))).toEqual({ likes: 1234, comments: 56, views: 12300 });
});

test("Instagram: check mode finds the post; the wrong account and a login wall stop before anything", async () => {
  expect(result(await server.run(igPost("ig-check-1", { mode: "check", media: [] })))).toMatchObject({ found: true });
  expect(result(await server.run(igPost("ig-check-2", { mode: "check", media: [], caption: "Never posted on Instagram" })))).toEqual({ found: false });
  const before = (await stateOf("instagram", "igposts")).length;
  scenario.igHandle = "someoneelse";
  try {
    const e = error(await server.run(igPost("ig-wrong-1")));
    expect(e).toMatchObject({ code: "wrong_account", stage: "before_submit" });
    expect(e.message).toContain("@someoneelse");
  } finally {
    scenario.igHandle = "beebakery";
  }
  scenario.igHome = "login";
  expect(error(await server.run(igPost("ig-login-1")))).toMatchObject({ code: "not_logged_in" });
  scenario.igHome = "home";
  expect((await stateOf("instagram", "igposts")).length).toBe(before);
});

test("Instagram: a caption ending in hashtags closes the suggestion list with one space before Share (live round 8)", async () => {
  const job = igPost("ig-hashtags-end", { caption: "Linen season is here.\n#LinenSeason #OOTD" });
  expect(result(await server.run(job))).toMatchObject({ found: true });
  const steps = server.progressOf(job.jobId);
  expect(steps).toEqual(expect.arrayContaining(["caption_trusted", "caption_suggestions_closed:caption", "caption_counted:40", "caption_counted:41", "submitted", "posted"]));
  const posts = (await stateOf("instagram", "igposts")) as { caption: string }[];
  expect(posts.at(-1)!.caption).toBe("Linen season is here.\n#LinenSeason #OOTD");
});

test("Instagram: a hashtag suggestion list that opens late is closed right before Share (live round 10)", async () => {
  const job = igPost("ig-late-suggest", { caption: "Late list test.\n#LateTag" });
  expect(result(await server.run(job))).toMatchObject({ found: true });
  const steps = server.progressOf(job.jobId);
  expect(steps.some((s) => s.startsWith("caption_suggestions_closed"))).toBe(true);
  expect(steps).toEqual(expect.arrayContaining(["submitted", "posted"]));
  const posts = (await stateOf("instagram", "igposts")) as { caption: string }[];
  expect(posts.at(-1)!.caption).toBe("Late list test.\n#LateTag");
});

test("Instagram: Share without a real mouse click blurs the caption first, so the caption still goes (live round 9)", async () => {
  await sw.evaluate(() => chrome.storage.local.set({ "cb.dev": { fastPace: true, betweenJobsMs: 0, windowMode: "tab", noTrustedClick: true } }));
  try {
    const job = igPost("ig-dom-share", { caption: "Linen shirts are back." });
    expect(result(await server.run(job))).toMatchObject({ found: true });
    expect(server.progressOf(job.jobId)).toEqual(expect.arrayContaining(["caption_trusted", "caption_counted:22", "share_dom", "posted"]));
    expect(server.progressOf(job.jobId)).not.toContain("share_trusted");
    const posts = (await stateOf("instagram", "igposts")) as { caption: string }[];
    expect(posts.at(-1)!.caption).toBe("Linen shirts are back.");
  } finally {
    await sw.evaluate(() => chrome.storage.local.set({ "cb.dev": { fastPace: true, betweenJobsMs: 0, windowMode: "tab" } }));
  }
});

test("Facebook: the “Are there more posts you want …” dialog after Publish counts as published (live round 9)", async () => {
  scenario.biz = { ...BIZ, after: "morePosts" };
  try {
    const job = fbPost("fb-more-1", { caption: "Lemon buns are back on Friday" });
    expect(result(await server.run(job))).toMatchObject({ found: true });
    expect(server.progressOf(job.jobId)).toEqual(expect.arrayContaining(["submitted", "published", "posted"]));
  } finally {
    scenario.biz = { ...BIZ };
  }
});

test("Facebook: a photo post the feed shows only as a photo is found on its photo page, newest first (live round 9)", async () => {
  const job = fbPost("fb-photo-check-0", { format: "image", caption: "Spiced pear tart, today only", media: [media("photo1")] });
  expect(result(await server.run(job)).found).toBe(true);
  scenario.fbPhotoOnly = true;
  try {
    const check = fbPost("fb-photo-check-1", { mode: "check", caption: "Spiced pear tart, today only" });
    const data = result(await server.run(check));
    expect(data).toMatchObject({ found: true, url: expect.stringMatching(/^https:\/\/www\.facebook\.com\/photo\/\?fbid=\d+$/) });
    expect(String(data.url)).toContain(fbPosts.at(-1)!.id.replace(/\D/g, ""));
    expect(server.progressOf(check.jobId)).toEqual(expect.arrayContaining(["photo_open"]));
    // a caption that isn't on any photo page: not found, after looking at no more than 3 photos
    expect(result(await server.run(fbPost("fb-photo-check-2", { mode: "check", caption: "Never on this Page" })))).toEqual({ found: false });
    // Live 2026-12-22: results are read on the photo page too (no article there); no reactions yet = no numbers, no error.
    expect(result(await server.run({ jobId: jid(), key: "m-photo", body: { kind: "readMetrics", platform: "facebook", account: fbAccount, postId: "p", url: String(data.url) } }))).toEqual({});
  } finally {
    scenario.fbPhotoOnly = false;
  }
});

/* ---------- (R1) trend reads: read only, human pace, limits, stops, nothing about other people ---------- */

const trendJob = (key: string, platform: "instagram" | "facebook", target: { kind: "hashtag" | "explore" | "competitor"; value: string }, extra: Record<string, unknown> = {}) => ({
  jobId: jid(),
  key,
  body: { kind: "readTrends" as const, platform, target, maxPages: 4, pauseMs: { min: 2_000, max: 2_400 }, dailyPages: 30, ...extra },
});
const PEOPLE = ["commenter_jane", "commenter_bob", "SECRET COMMENT", "PRIVATE-ISH", "friend_anna", "Jane Commenter", "SECRET FB COMMENT", "PRIVATE FB REPLY", "Someone Else", "99 likes"];

test("(R1) Instagram: a hashtag's top posts are read page by page with human pauses; only counts and short public text come back", async () => {
  await sw.evaluate(() => chrome.storage.local.remove(["cb.trendPages", "cb.trendHard", "cb.trendStop"]));
  const from = trendHits.length;
  const job = trendJob("t-ig-1", "instagram", { kind: "hashtag", value: "sourdough" });
  const data = result(await server.run(job)) as { items: Record<string, unknown>[]; pages: number };
  const hits = trendHits.slice(from);
  // the grid, then 3 posts (maxPages 4), duplicates and non-post links skipped
  expect(hits.map((h) => h.path)).toEqual(["/explore/tags/sourdough/", "/p/TRPOST1/", "/reel/TRREEL2/", "/p/TRPOST3/"]);
  expect(data.pages).toBe(4);
  // a random pause before every page after the first (job's 2–2.4 s, a quarter in the dev test pace)
  for (let i = 1; i < hits.length; i++) expect(hits[i].at - hits[i - 1].at).toBeGreaterThanOrEqual(450);
  expect(data.items).toHaveLength(3);
  expect(data.items[0]).toEqual({ url: "https://www.instagram.com/p/TRPOST1/", format: "image", likes: 2345, comments: 67, snippet: "Fresh sourdough every morning! Ask @… We bake at 6. #Sourdough #bakery #BreadLovers", hashtags: ["sourdough", "bakery", "breadlovers"], postedAt: "2026-12-20T09:00:00.000Z" });
  expect(data.items[1]).toMatchObject({ url: "https://www.instagram.com/reel/TRREEL2/", format: "reel", views: 45600, sound: "Original audio" });
  expect(data.items[2]).toMatchObject({ url: "https://www.instagram.com/p/TRPOST3/", format: "carousel" });
  // never about other people: no commenter names, no comment text, no per-comment counts, no mentions
  const sent = JSON.stringify(data);
  for (const p of PEOPLE) expect(sent).not.toContain(p);
  expect(sent).not.toContain("rival_baker");
  // the pages it opened were counted for today's limit in this browser
  expect(await sw.evaluate(() => chrome.storage.local.get("cb.trendPages").then((r) => Object.values((r["cb.trendPages"] as { byDay: Record<string, Record<string, number>> }).byDay)[0].instagram))).toBe(4);
});

test("(R1) Instagram: Explore and a competitor's profile; Facebook: a competitor's Page with its comment threads cut away", async () => {
  const explore = result(await server.run(trendJob("t-ig-2", "instagram", { kind: "explore", value: "explore" }, { maxPages: 2 }))) as { items: unknown[]; pages: number };
  expect(explore).toMatchObject({ pages: 2 });
  expect(explore.items).toHaveLength(1);
  const rival = result(await server.run(trendJob("t-ig-3", "instagram", { kind: "competitor", value: "rivalbakery" }, { maxPages: 1 }))) as { items: unknown[]; pages: number };
  // maxPages 1: the grid only, no post opened
  expect(rival).toEqual({ items: [], pages: 1 });
  const fb = result(await server.run(trendJob("t-fb-1", "facebook", { kind: "competitor", value: "rivalpage" }))) as { items: Record<string, unknown>[]; pages: number };
  expect(fb.pages).toBe(1);
  expect(fb.items).toEqual([
    { url: "https://www.facebook.com/rivalpage/posts/pfbid0AAA111", format: "image", likes: 1200, comments: 34, snippet: expect.stringMatching(/^Our new croissant is here 🥐 Thanks @… Person for the idea! #croissant #bakery$/), hashtags: ["croissant", "bakery"] },
    { url: "https://www.facebook.com/rivalpage/videos/123456789/", format: "video", likes: 310, comments: 8, views: 12000, snippet: "Watch how we fold the dough. Weekend special!", hashtags: [] },
    // new-style Page (live R1 test): a feed unit marked only by aria-posinset, a photo link, no reactions yet
    { url: "https://www.facebook.com/photo/?fbid=777", format: "image", snippet: "New-style Page post: a feed unit without role=article #newlook", hashtags: ["newlook"] },
  ]);
  expect(JSON.stringify(fb)).not.toContain("OWNER NAME");
  const sent = JSON.stringify([explore, rival, fb]);
  for (const p of PEOPLE) expect(sent).not.toContain(p);
});

test("(R1) the daily trend page limit stops a read before any page opens; the job's pages are cut to what is left", async () => {
  await sw.evaluate(async () => {
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    await chrome.storage.local.set({ "cb.trendPages": { byDay: { [day]: { instagram: 8 } } } });
  });
  let from = trendHits.length;
  expect(error(await server.run(trendJob("t-cap-1", "instagram", { kind: "hashtag", value: "bakery" }, { dailyPages: 8 })))).toMatchObject({ code: "daily_cap", stage: "before_submit" });
  expect(trendHits.length).toBe(from);
  // 2 pages left of 10: the grid and one post only
  from = trendHits.length;
  const data = result(await server.run(trendJob("t-cap-2", "instagram", { kind: "hashtag", value: "bakery" }, { dailyPages: 10 }))) as { pages: number };
  expect(data.pages).toBe(2);
  expect(trendHits.length - from).toBe(2);
  await sw.evaluate(() => chrome.storage.local.remove(["cb.trendPages", "cb.trendHard"]));
});

test("(R1) a checkpoint stops the read at once and holds in this browser until TrendBerry says the owner resumed", async () => {
  scenario.trendStop = true;
  try {
    let from = trendHits.length;
    const stop = error(await server.run(trendJob("t-stop-1", "instagram", { kind: "hashtag", value: "cakes" })));
    expect(stop).toMatchObject({ code: "checkpoint", stage: "before_submit" });
    expect(stop.message).toContain("Resume");
    // only the page that showed the check was opened
    expect(trendHits.slice(from).map((h) => h.path)).toEqual(["/explore/tags/cakes/"]);
    scenario.trendStop = false;
    // the stop holds: no page opens, even though the platform looks fine again
    from = trendHits.length;
    expect(error(await server.run(trendJob("t-stop-2", "instagram", { kind: "hashtag", value: "cakes" })))).toMatchObject({ code: "checkpoint" });
    expect(trendHits.length).toBe(from);
    // an older Resume doesn't lift it; one after the stop does
    expect(error(await server.run(trendJob("t-stop-3", "instagram", { kind: "hashtag", value: "cakes" }, { resumedAt: "2020-01-01T00:00:00.000Z" })))).toMatchObject({ code: "checkpoint" });
    expect(result(await server.run(trendJob("t-stop-4", "instagram", { kind: "hashtag", value: "cakes" }, { maxPages: 1, resumedAt: new Date().toISOString() })))).toEqual({ items: [], pages: 1 });
    // a stop on Instagram never stops Facebook
    expect(await sw.evaluate(() => chrome.storage.local.get("cb.trendStop").then((r) => r["cb.trendStop"] ?? {}))).toEqual({});
  } finally {
    scenario.trendStop = false;
  }
});

/* ---------- (R2) the page's own insights: read only, own account only, numbers only, same pace and stops ---------- */

const insightsJob = (key: string, platform: "instagram" | "facebook", account: { id: string; handle?: string; assetId?: string }, extra: Record<string, unknown> = {}) => ({
  jobId: jid(),
  key,
  body: { kind: "readInsights" as const, platform, account: { name: "Bee Bakery", handle: "", ...account }, maxPages: 5, pauseMs: { min: 2_000, max: 2_400 }, dailyPages: 30, ...extra },
});
const NOBODY = ["Jane Commenter", "SECRET FB COMMENT", "OWNER NAME", "Hometown", "jane_follower", "commenter_jane", "commenter_bob", "SECRET COMMENT", "PRIVATE-ISH", "friend_anna", "honey cake is back", "glaze", "sourdough every morning"];
const gapsOk = (hits: { at: number }[]) => hits.every((h, i) => i === 0 || h.at - hits[i - 1].at >= 450);

test("(R2) Facebook: Business Suite results (cards: viewers as reach) + audience (followers, not enough for demographics), then the own Page; nothing about people", async () => {
  await sw.evaluate(() => chrome.storage.local.remove(["cb.trendPages", "cb.trendHard", "cb.trendStop"]));
  const from = insightHits.length;
  const data = result(await server.run(insightsJob("i-fb-1", "facebook", { id: OWN_PAGE_ID, assetId: ASSET_ID }, { maxPages: 3, day: "2026-12-20" }))) as Record<string, unknown>;
  const hits = insightHits.slice(from);
  expect(hits.map((h) => h.path)).toEqual(["/latest/insights/results", "/latest/insights/people", "/profile.php"]);
  expect(gapsOk(hits)).toBe(true);
  // the card totals, never the axis numbers, dates or timestamps after them; "Views" and "Link clicks" aren't kept
  expect(data).toMatchObject({ pages: 3, sources: ["insights", "audience", "posts"], periodDays: 30, reach: 1200, engaged: 320, followersChange: 42, profileVisits: 210, followers: 57 });
  expect([...(data.notes as string[])].sort()).toEqual(["few_followers", "viewers"]);
  expect(data.activeHours).toBeUndefined();
  expect(data.formats).toEqual([{ format: "reel", share: 62 }, { format: "image", share: 28 }, { format: "text", share: 10 }]);
  expect(data.topPosts).toEqual([
    { url: `https://www.facebook.com/${OWN_PAGE_ID}/posts/pfbid0OWN1`, format: "image", likes: 140, comments: 12, shares: 3 },
    { url: "https://www.facebook.com/reel/555666/", format: "reel", likes: 60, comments: 4, views: 2100 },
  ]);
  const sent = JSON.stringify(data);
  for (const p of NOBODY) expect(sent).not.toContain(p);
  // the same daily reading budget as trend reads, counted in the day the server named
  expect(await sw.evaluate(() => chrome.storage.local.get("cb.trendPages").then((r) => (r["cb.trendPages"] as { byDay: Record<string, Record<string, number>> }).byDay["2026-12-20"].facebook))).toBe(3);
});

test("(R2) Facebook without the Page's asset id reads only the public Page; a job's page cap is kept", async () => {
  const from = insightHits.length;
  const data = result(await server.run(insightsJob("i-fb-2", "facebook", { id: OWN_PAGE_ID }, { maxPages: 2 }))) as Record<string, unknown>;
  expect(insightHits.slice(from).map((h) => h.path)).toEqual(["/profile.php"]);
  expect(data).toMatchObject({ pages: 1, sources: ["profile", "posts"], followers: 1200 });
  // with the asset id but one page allowed: Business Suite's results only
  const one = result(await server.run(insightsJob("i-fb-3", "facebook", { id: OWN_PAGE_ID, assetId: ASSET_ID }, { maxPages: 1 }))) as Record<string, unknown>;
  expect(one).toMatchObject({ pages: 1, sources: ["insights"], reach: 1200, notes: ["viewers"] });
  expect(one.topPosts).toBeUndefined();
});

test("(R2) Instagram: the own profile (checked), its insights page and its own posts; nothing about people", async () => {
  await sw.evaluate(() => chrome.storage.local.remove(["cb.trendPages", "cb.trendHard", "cb.trendStop"]));
  const from = insightHits.length;
  const data = result(await server.run(insightsJob("i-ig-1", "instagram", { id: "beeown", handle: "beeown" }))) as Record<string, unknown> & { activeHours: { hours: number[] } };
  const hits = insightHits.slice(from);
  // the profile, its own "Professional dashboard" link (read, not clicked), then its own posts (duplicates skipped)
  expect(hits.map((h) => h.path)).toEqual(["/beeown/", "/accounts/insights/", "/p/OWNA/", "/reel/OWNB/", "/p/OWNC/"]);
  expect(gapsOk(hits)).toBe(true);
  expect(data).toMatchObject({ pages: 5, sources: ["profile", "insights", "audience", "posts"], periodDays: 30, reach: 8900, engaged: 640, followers: 1250, followersChange: 35 });
  expect(data.formats).toEqual([{ format: "reel", share: 62 }, { format: "image", share: 28 }, { format: "story", share: 10 }]);
  // 8 bars every 3 hours: each hour takes its bar; the 6 PM bar is the highest
  expect(data.activeHours.hours.slice(18, 21)).toEqual([100, 100, 100]);
  expect(data.activeHours.hours.slice(0, 3)).toEqual([10, 10, 10]);
  expect(data.topPosts).toEqual([
    { url: "https://www.instagram.com/p/OWNA/", format: "image", likes: 2345, comments: 67 },
    { url: "https://www.instagram.com/reel/OWNB/", format: "reel", likes: 2345, comments: 67, views: 45600 },
    { url: "https://www.instagram.com/p/OWNC/", format: "image", likes: 2345, comments: 67 },
  ]);
  const sent = JSON.stringify(data);
  for (const p of NOBODY) expect(sent).not.toContain(p);
});

test("(R2) Instagram logged in as another account: nothing is read (wrong_account), and reading is not stopped", async () => {
  const from = insightHits.length;
  const e = error(await server.run(insightsJob("i-ig-2", "instagram", { id: "notmine", handle: "notmine" })));
  expect(e).toMatchObject({ code: "wrong_account", stage: "before_submit" });
  expect(e.message).toContain("@notmine");
  expect(insightHits.slice(from).map((h) => h.path)).toEqual(["/notmine/"]);
  expect(await sw.evaluate(() => chrome.storage.local.get("cb.trendStop").then((r) => r["cb.trendStop"] ?? {}))).toEqual({});
});

test("(R2) insights pages that show no numbers fail safely (ui_changed) without stopping the platform", async () => {
  test.setTimeout(90_000);
  const e = error(await server.run(insightsJob("i-fb-4", "facebook", { id: OWN_PAGE_ID, assetId: BLANK_ASSET }, { maxPages: 2 })));
  expect(e).toMatchObject({ code: "ui_changed", stage: "before_submit" });
  expect(await sw.evaluate(() => chrome.storage.local.get("cb.trendStop").then((r) => r["cb.trendStop"] ?? {}))).toEqual({});
});

test("(R2) a checkpoint on an insights page stops reading on that platform at once (trend reads too) until a later Resume", async () => {
  scenario.trendStop = true;
  try {
    const from = insightHits.length;
    expect(error(await server.run(insightsJob("i-stop-1", "facebook", { id: OWN_PAGE_ID, assetId: ASSET_ID })))).toMatchObject({ code: "checkpoint", stage: "before_submit" });
    expect(insightHits.slice(from).map((h) => h.path)).toEqual(["/latest/insights/results"]);
    scenario.trendStop = false;
    const before = trendHits.length;
    expect(error(await server.run(trendJob("i-stop-2", "facebook", { kind: "competitor", value: "rivalpage" })))).toMatchObject({ code: "checkpoint" });
    expect(trendHits.length).toBe(before);
    expect(result(await server.run(insightsJob("i-stop-3", "facebook", { id: OWN_PAGE_ID }, { maxPages: 1, resumedAt: new Date().toISOString() })))).toMatchObject({ pages: 1 });
  } finally {
    scenario.trendStop = false;
    await sw.evaluate(() => chrome.storage.local.remove(["cb.trendPages", "cb.trendHard", "cb.trendStop"]));
  }
});

/* ---------- (R4) comments on our own posts (read only) and approved replies ---------- */

const fbPostUrl = (id: string) => `https://www.facebook.com/${PAGE_ID}/posts/${id}`;
const commentsJob = (key: string, platform: "facebook" | "instagram", urls: string[], extra: Record<string, unknown> = {}) => ({
  jobId: jid(),
  key,
  body: { kind: "readComments" as const, platform, account: platform === "facebook" ? fbAccount : igAccount(), posts: urls.map((url, i) => ({ postId: `p${i}`, url })), maxPages: urls.length, pauseMs: { min: 2_000, max: 2_400 }, dailyPages: 30, ...extra },
});
const replyJob = (key: string, platform: "facebook" | "instagram", url: string, comment: { id: string; author: string; start: string }, reply: string, mode: "post" | "check" = "post") => ({
  jobId: jid(),
  key,
  body: { kind: "postReply" as const, platform, account: platform === "facebook" ? fbAccount : igAccount(), url, comment, reply, mode },
});
const savedReplies = async (url: string, store: string) => {
  const page = await context.newPage();
  await page.goto(url);
  const v = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "[]"), `${store}:${new URL(url).pathname}`);
  await page.close();
  return v as { to: string; text: string; trusted?: boolean }[];
};

test("(R4) Facebook: the comments on two own posts, read with a human pause; only id, name and words; the Page's own comment left out, an answered one marked", async () => {
  await sw.evaluate(() => chrome.storage.local.remove(["cb.trendPages", "cb.trendHard", "cb.trendStop"]));
  const from = commentHits.length;
  const job = commentsJob("c-fb-1", "facebook", [fbPostUrl("pfbidC1"), fbPostUrl("pfbidC2")]);
  const data = result(await server.run(job)) as { pages: number; posts: { url: string; comments: Record<string, unknown>[] }[] };
  const hits = commentHits.slice(from);
  expect(hits.map((h) => h.path)).toEqual([`/${PAGE_ID}/posts/pfbidC1`, `/${PAGE_ID}/posts/pfbidC2`]);
  expect(hits[1].at - hits[0].at).toBeGreaterThanOrEqual(450);
  expect(data.pages).toBe(2);
  expect(data.posts[0].url).toBe(fbPostUrl("pfbidC1"));
  expect(data.posts[0].comments).toEqual([
    { id: "1111", author: "Jane Commenter", text: "Do you deliver to the old town on Sundays?", replied: false },
    { id: "2222", author: "Bob Buyer", text: "Looks delicious, saving this one", replied: true },
    { id: "4444", author: "Promo Bot", text: "Earn 5000 a week from home, click my profile", replied: false },
  ]);
  // nothing else about the commenters (no profile links) and never the Page's own words
  const sent = JSON.stringify(data);
  for (const w of ["/u1111", "Thanks for all the love", "Thank you Bob", "almond loaf is back"]) expect(sent).not.toContain(w);
  // both pages count in the shared reading budget
  expect(await sw.evaluate(() => chrome.storage.local.get("cb.trendPages").then((r) => Object.values((r["cb.trendPages"] as { byDay: Record<string, Record<string, number>> }).byDay)[0].facebook))).toBe(2);
});

test("(R4) Instagram: comment rows of an own post; the caption and the account's own rows are not comments", async () => {
  const data = result(await server.run(commentsJob("c-ig-1", "instagram", ["https://www.instagram.com/p/CMT1/"]))) as { pages: number; posts: { comments: Record<string, unknown>[] }[] };
  expect(data.pages).toBe(1);
  expect(data.posts[0].comments).toEqual([
    { id: "17890001", author: "jane.c", text: "Is the almond loaf gluten free?", at: "2026-12-23T08:00:00.000Z", replied: false },
    { id: "17890002", author: "bob_b", text: "Great colours on this one", at: "2026-12-23T07:00:00.000Z", replied: true },
  ]);
  expect(JSON.stringify(data)).not.toContain("Fresh almond loaf");
});

const bsReplies = async (id: string) => {
  const page = await context.newPage();
  await page.goto(`https://business.facebook.com/latest/inbox/facebook?asset_id=${ASSET_ID}`);
  const v = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "[]"), `bsReplies:${id}`);
  await page.close();
  return v as { text: string; trusted?: boolean }[];
};

test("(R4 fix 1) Facebook: checked on the post page (which acts as the person), typed in Business Suite's inbox AS THE PAGE (trusted typing, Send), seen with the Page's name; never twice", async () => {
  const url = fbPostUrl("pfbidC3");
  const comment = { id: "1111", author: "Jane Commenter", start: "Do you deliver to the old town" };
  // check before anything: not there yet, nothing typed, no Business Suite page
  const hits0 = inboxHits.length;
  expect(result(await server.run(replyJob("r-fb-0", "facebook", url, comment, "Yes, every Sunday morning!", "check")))).toEqual({ found: false });
  expect(inboxHits.length).toBe(hits0);
  const job = replyJob("reply:c1:p1", "facebook", url, comment, "Yes, every Sunday morning!");
  expect(result(await server.run(job))).toEqual({ found: true });
  expect(server.progressOf(job.jobId)).toEqual(expect.arrayContaining(["comment_found", "inbox_comment", "reply_trusted", "reply_sent", "reply_seen"]));
  expect(inboxHits.slice(hits0)).toEqual([ASSET_ID]);
  // typed in Business Suite (as the Page), never on the post page (which acts as the person's profile)
  expect(await bsReplies("1111")).toEqual([{ text: "Yes, every Sunday morning!", trusted: true }]);
  expect(await savedReplies(url, "fbReplies")).toEqual([]);
  // the same job key again: the stored answer, no page; the same comment under a new key: never typed again
  const before = commentHits.length;
  expect(result(await server.run(replyJob("reply:c1:p1", "facebook", url, comment, "Yes, every Sunday morning!")))).toEqual({ found: true, repeated: true });
  expect(result(await server.run(replyJob("reply:c1:p2", "facebook", url, comment, "Yes, every Sunday morning!")))).toEqual({ found: true, repeated: true });
  expect(commentHits.length).toBe(before);
  // a fresh extension memory (another browser): Business Suite already shows the Page's reply, so nothing is typed
  await sw.evaluate(() => chrome.storage.local.remove("cb.done"));
  expect(result(await server.run(replyJob("reply:c1:p3", "facebook", url, comment, "Yes, every Sunday morning!")))).toEqual({ found: true, repeated: true });
  expect(await bsReplies("1111")).toHaveLength(1);
});

test("(R4 fix 1) Facebook: a reply box that would reply as someone else stops with wrong_account before typing; without the Page's Business Suite id the post page (acting as the person) says so; a send Facebook didn't take is ui_changed after the button", async () => {
  const url = fbPostUrl("pfbidC7");
  const comment = { id: "2222", author: "Bob Buyer", start: "Looks delicious" };
  scenario.inboxAs = "Adnan Personal";
  try {
    const e = error(await server.run(replyJob("reply:c5:p1", "facebook", url, comment, "Thank you so much, Bob!")));
    expect(e).toMatchObject({ code: "wrong_account", stage: "before_submit" });
    expect(e.message).toContain("would reply as Adnan Personal instead of your Page Bee Bakery");
  } finally {
    scenario.inboxAs = "Bee Bakery";
  }
  // no asset id: the post page says it would comment as the person → wrong_account; nothing typed anywhere
  const noAsset = { ...replyJob("reply:c6:p1", "facebook", url, comment, "Thank you so much, Bob!"), };
  noAsset.body.account = { id: PAGE_ID, name: "Bee Bakery", handle: "" } as typeof fbAccount;
  const e2 = error(await server.run(noAsset));
  expect(e2).toMatchObject({ code: "wrong_account", stage: "before_submit" });
  expect(e2.message).toContain("would reply as Adnan Personal");
  expect(await bsReplies("2222")).toEqual([]);
  expect(await savedReplies(url, "fbReplies")).toEqual([]);
  // Send pressed but the text stays in the box: after_submit (the server checks before any second try)
  scenario.inboxSend = "stuck";
  try {
    const e3 = error(await server.run(replyJob("reply:c7:p1", "facebook", url, comment, "Thank you so much, Bob!")));
    expect(e3).toMatchObject({ code: "ui_changed", stage: "after_submit" });
    expect(e3.message).toContain("stayed in the reply box");
  } finally {
    scenario.inboxSend = "ok";
  }
  expect(await bsReplies("2222")).toEqual([]);
});

test("(R4) Instagram: Reply → “@handle ” in the comment box → the approved text → Post, then seen", async () => {
  const url = "https://www.instagram.com/p/CMT2/";
  const job = replyJob("reply:c2:p1", "instagram", url, { id: "17890001", author: "jane.c", start: "Is the almond loaf gluten free?" }, "Not yet, but we are working on one.");
  expect(result(await server.run(job))).toEqual({ found: true });
  expect(server.progressOf(job.jobId)).toEqual(expect.arrayContaining(["comment_found", "reply_sent", "reply_seen"]));
  expect(await savedReplies(url, "igReplies")).toEqual([{ to: "17890001", text: "@jane.c Not yet, but we are working on one." }]);
});

test("(R4 fix 1) Instagram: a page that says it would comment as another account stops with wrong_account before typing", async () => {
  const url = "https://www.instagram.com/p/CMT3/";
  scenario.igAs = "someoneelse";
  try {
    const e = error(await server.run(replyJob("reply:c8:p1", "instagram", url, { id: "17890001", author: "jane.c", start: "Is the almond loaf gluten free?" }, "Not yet!")));
    expect(e).toMatchObject({ code: "wrong_account", stage: "before_submit" });
    expect(e.message).toContain("would reply as someoneelse");
  } finally {
    scenario.igAs = "";
  }
  expect(await savedReplies(url, "igReplies")).toEqual([]);
});

test("(R4) a changed comment layout stops with ui_changed before anything is typed; a deleted post says post_gone", async () => {
  scenario.commentsChanged = true;
  try {
    const url = fbPostUrl("pfbidC4");
    const e = error(await server.run(replyJob("reply:c3:p1", "facebook", url, { id: "1111", author: "Jane Commenter", start: "Do you deliver" }, "Yes!")));
    expect(e).toMatchObject({ code: "ui_changed", stage: "before_submit" });
    expect(await savedReplies(url, "fbReplies")).toEqual([]);
  } finally {
    scenario.commentsChanged = false;
  }
  expect(error(await server.run(replyJob("reply:c4:p1", "facebook", fbPostUrl("pfbidGONE1"), { id: "1111", author: "Jane Commenter", start: "Do you deliver" }, "Yes!")))).toMatchObject({ code: "post_gone", stage: "before_submit" });
  // a read skips a deleted post (no comments) and goes on
  const data = result(await server.run(commentsJob("c-fb-gone", "facebook", [fbPostUrl("pfbidGONE2")]))) as { posts: { comments: unknown[] }[] };
  expect(data.posts[0].comments).toEqual([]);
});

test("(R4) a checkpoint on an own post page stops comment reading (and trend reads) on that platform until a later Resume; a reply job is never a read", async () => {
  scenario.trendStop = true;
  try {
    const from = commentHits.length;
    expect(error(await server.run(commentsJob("c-stop-1", "facebook", [fbPostUrl("pfbidC5"), fbPostUrl("pfbidC6")])))).toMatchObject({ code: "checkpoint", stage: "before_submit" });
    expect(commentHits.slice(from).map((h) => h.path)).toEqual([`/${PAGE_ID}/posts/pfbidC5`]);
    scenario.trendStop = false;
    const before = trendHits.length;
    expect(error(await server.run(trendJob("c-stop-2", "facebook", { kind: "competitor", value: "rivalpage" })))).toMatchObject({ code: "checkpoint" });
    expect(trendHits.length).toBe(before);
    expect(result(await server.run(commentsJob("c-stop-3", "facebook", [fbPostUrl("pfbidC5")], { resumedAt: new Date().toISOString() })))).toMatchObject({ pages: 1 });
  } finally {
    scenario.trendStop = false;
    await sw.evaluate(() => chrome.storage.local.remove(["cb.trendPages", "cb.trendHard", "cb.trendStop"]));
  }
});

test("(R3 follow-up) Facebook results on new-style post pages: the post's own buttons or feed unit, numbers only from that post; a deleted post is post_gone", async () => {
  const read = (key: string, id: string) => server.run({ jobId: jid(), key, body: { kind: "readMetrics", platform: "facebook", account: fbAccount, postId: id, url: fbPostUrl(id) } });
  expect(result(await read("m-new", "pfbidNEW1"))).toEqual({ likes: 12, comments: 3 });
  expect(result(await read("m-unit", "pfbidUNIT1"))).toEqual({ likes: 45, comments: 6, shares: 2 });
  const gone = error(await read("m-gone", "pfbidGONE3"));
  expect(gone).toMatchObject({ code: "post_gone", stage: "before_submit" });
});

test("the daily cap per account and Pause stop posts before a page opens", async () => {
  await sw.evaluate(async (id) => {
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    await chrome.storage.local.set({ "cb.counts": { day, byAccount: { [id]: 50 } } });
  }, PAGE_ID);
  expect(error(await server.run(fbPost("fb-cap-1")))).toMatchObject({ code: "daily_cap", stage: "before_submit" });
  await sw.evaluate(() => chrome.storage.local.remove("cb.counts"));

  await sw.evaluate(() => chrome.storage.local.set({ "cb.paused": true }));
  expect(error(await server.run(fbPost("fb-pause-1")))).toMatchObject({ code: "paused" });
  await sw.evaluate(() => chrome.storage.local.set({ "cb.paused": false }));
});

test("nothing broke the protocol, no caption or page text was sent, and no outside site was asked", async () => {
  expect(server.invalid).toEqual([]);
  expect(choosers).toBe(0);
  const sent = JSON.stringify(server.received.filter((m) => m.t === "result" || m.t === "error"));
  for (const words of ["honey cake, out of the oven", "Come by today", "Welcome to our bakery"]) expect(sent).not.toContain(words);
  expect(outside.filter((u) => !/cdninstagram\.com|fbcdn\.net|evil\.example/.test(u))).toEqual([]);
});

test("token rotation: the new token is stored, acknowledged and used on the next connection", async () => {
  const next = "tok_" + "r".repeat(40);
  const before = server.received.length;
  server.rotate(next);
  await expect.poll(() => server.received.slice(before).some((m) => m.t === "rotated")).toBe(true);
  expect(await sw.evaluate(() => chrome.storage.local.get("cb.token").then((r) => r["cb.token"]))).toBe(next);
  const hellos = server.received.filter((m) => m.t === "hello").length;
  server.drop();
  await expect.poll(() => server.received.filter((m) => m.t === "hello").length, { timeout: 20_000 }).toBe(hellos + 1);
  expect((server.received.filter((m) => m.t === "hello").at(-1) as Extract<ClientMsg, { t: "hello" }>).token).toBe(next);
  await server.connected();
});

test("(R0) a stopped service worker starts again by itself and reconnects, with no Reload", async () => {
  test.setTimeout(120_000);
  const hellos = server.received.filter((m) => m.t === "hello").length;
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  // the browser stops the extension's worker (as Chrome does after idle time or when the browser starts in the background)
  await cdp.send("ServiceWorker.enable");
  const stopped = new Promise<void>((r) => sw.once("close", () => r()));
  await cdp.send("ServiceWorker.stopAllWorkers");
  await Promise.race([stopped, page.waitForTimeout(10_000)]);
  await page.close();
  // nothing opened, nothing clicked: the keep-alive alarm (every minute) wakes it and it says hello again
  await expect.poll(() => server.received.filter((m) => m.t === "hello").length, { timeout: 90_000, intervals: [1_000] }).toBeGreaterThan(hellos);
  await server.connected();
  sw = context.serviceWorkers().find((w) => w.url().includes(extId)) ?? (await context.waitForEvent("serviceworker"));
});

test("revoked: the extension forgets its token and the popup says it's disconnected", async () => {
  server.revoke();
  await expect.poll(() => sw.evaluate(() => chrome.storage.local.get(["cb.token", "cb.status"]).then((r) => `${r["cb.token"] ?? "none"}:${r["cb.status"]}`))).toBe("none:revoked");
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await expect(popup.locator("#status")).toHaveText("Disconnected from TrendBerry. Pair again to keep posting.");
  await expect(popup.locator("#pairBox")).toBeVisible();
  await popup.close();
});

test("an extension older than the server's minimum is told to update and stops reconnecting", async () => {
  server.minVersion = "2.0.0";
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await popup.fill("#code", GOOD_CODE);
  await popup.click("#pairButton");
  await expect(popup.locator("#status")).toHaveText("Please update the TrendBerry extension");
  await expect(popup.locator("#update")).toContainText("version 2.0.0 or newer");
  const hellos = server.received.filter((m) => m.t === "hello").length;
  await popup.waitForTimeout(3_000);
  expect(server.received.filter((m) => m.t === "hello").length).toBe(hellos);
  await popup.close();
});
