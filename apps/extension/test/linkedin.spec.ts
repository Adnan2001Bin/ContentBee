/* (LI1) LinkedIn driver tests: the real built extension in Chromium, a fake ContentBee server, and LOCAL fixture pages
   answering for www.linkedin.com (context.route). Every other outside request is aborted, so these tests can never
   reach the real site. The fixtures carry the traps the drivers must get right: a post window inside a shadow root, an
   address that doesn't open it, old drafts, hashtag suggestions that swallow words, a limited audience, another account
   with a longer name, missing links after posting, and a person who comments as themselves until they choose the Page. */
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test, type BrowserContext, type Route, type Worker } from "@playwright/test";
import sharp from "sharp";
import type { ClientMsg, Job } from "@contentbee/shared/rules/browser-protocol";
import { FakeServer, GOOD_CODE } from "./fake-server";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXT = join(ROOT, "dist/test-unpacked");
const FIX = join(ROOT, "test/fixtures/linkedin");
const PAGE = { id: "700100200", name: "Bee Bakery", handle: "bee-bakery" };
const ME = { id: "in:jane-doe", name: "Jane Doe", handle: "jane-doe" };

/** An id as LinkedIn makes them: the time is in it. */
const idAt = (ms: number, n = 1) => ((BigInt(ms) << 22n) + BigInt(n)).toString();
const HOUR = 3_600_000;

type Posted = { text: string; actor: string; audience: string; media: { name?: string; type?: string; size?: number; isFile: boolean }[]; open: boolean; path: string; urn: string; activity: string; impressions?: string };
const compose = { actor: "", actorPicture: undefined as string | undefined, audience: "Anyone", shadow: false, autoOpen: true, onlyCreate: false, picker: "page" as "page" | "hook", after: "link" as "link" | "words" | "silent" | "refused", draft: "" as "" | "text" | "photo", swallow: false, badFile: false, adminList: true };
const postPage = { as: "Jane Doe", identities: ["Jane Doe", "Bee Bakery", "Hive Coffee"], switcher: true, actorParam: false, profilePost: false, namelessPicture: false, noSpace: false, stuck: false, replyDraft: false, swallow: false, wrongAlt: false, numbers: "" };
const NUMBERS = '<button type="button" aria-label="1,234 reactions"><span>1,234</span></button> <button type="button" aria-label="37 comments on Bee Bakery’s post">37 comments</button> <button type="button" aria-label="5 reposts of Bee Bakery’s post">5 reposts</button>';
const scenario = { compose: { ...compose }, post: { ...postPage, numbers: NUMBERS }, lang: "en", login: false, check: false, publicList: true, gone: false, stop: false, newHome: false, newPost: false, replyList: false };
const reset = () => {
  scenario.compose = { ...compose };
  scenario.post = { ...postPage, numbers: NUMBERS };
  Object.assign(scenario, { lang: "en", login: false, check: false, publicList: true, gone: false, stop: false, newHome: false, newPost: false, replyList: false });
};

const posts: Posted[] = [];
type Reply = { id: string; to: string; as: string; text: string; path: string };
const replies: Reply[] = [];
const C = { sam: idAt(Date.UTC(2026, 11, 24, 8), 11), bob: idAt(Date.UTC(2026, 11, 24, 9), 12), own: idAt(Date.UTC(2026, 11, 24, 10), 13) };
const COMMENTS = [
  { id: C.sam, author: "Sam Sample", href: "/in/sam-sample-1/", text: "Do you deliver to the old town on Sundays?" },
  { id: C.bob, author: "Bob Buyer", href: "/in/ACoAABobBuyer/", text: "Great!" },
  { id: C.own, author: "Bee Bakery", href: "/company/bee-bakery/", text: "Thanks for all the kind words, everyone!" },
];
const hits: string[] = [];
const outside: string[] = [];
let choosers = 0;

let server: FakeServer;
let context: BrowserContext;
let sw: Worker;
let n = 0;

async function answer(route: Route) {
  const req = route.request();
  const url = new URL(req.url());
  const p = url.pathname;
  const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  if (p === "/__post" && req.method() === "POST") {
    const at = Date.now();
    const made = { ...(JSON.parse(req.postData() ?? "{}") as Posted), urn: `urn:li:share:${idAt(at, posts.length + 1)}`, activity: `urn:li:activity:${idAt(at, posts.length + 500)}` };
    posts.push(made);
    return json({ urn: made.urn });
  }
  if (p === "/__reply" && req.method() === "POST") {
    const made = { ...(JSON.parse(req.postData() ?? "{}") as Reply), id: idAt(Date.now(), replies.length + 900) };
    replies.push(made);
    return json(made);
  }
  let file: string | null = null;
  const admin = /^\/company\/(\w+)\/admin(?:\/|$)/.exec(p);
  if (scenario.login) file = "login.html";
  else if (scenario.check) file = "check.html";
  else if (p === "/feed/") file = scenario.newHome ? "feed-new.html" : "feed.html";
  else if (p === "/company/hive-coffee/" || p === "/company/not-mine/") {
    // a Page's own address: LinkedIn sends someone who manages it on to its admin view (here the page takes that
    // address itself, so nothing leaves the fake), anyone else sees the public page
    hits.push(p);
    const mine = p === "/company/hive-coffee/";
    const page = await readFile(join(FIX, mine ? "admin.html" : "public.html"), "utf8");
    const moved = mine ? '<script>history.replaceState(null, "", "/company/700100201/admin/dashboard/")</script>' : "";
    const cfg = JSON.stringify({ ...scenario.compose, actor: mine ? "Hive Coffee" : "Jane Doe" }).replaceAll("<", "\\u003c");
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: page.replace("<head>", `<head>${moved}`).replaceAll("{{LANG}}", scenario.lang).replaceAll("{{CFG}}", cfg).replaceAll("{{POSTS}}", "[]").replaceAll("{{STOP}}", "").replace("{{COMPOSER}}", () => composerJs) });
  }
  else if (/^\/in\/(me|jane-doe)\/$/.test(p)) file = "profile.html";
  else if (admin) file = admin[1] === "700100200" || admin[1] === "700100201" ? "admin.html" : "public.html";
  else if (/^\/in\/jane-doe\/recent-activity\/all\/$/.test(p) || /^\/company\/700100200\/posts\/$/.test(p)) file = "posts.html";
  else if (/^\/feed\/update\/urn:li:(activity|share):\d+\/$/.test(p)) file = scenario.gone ? "gone.html" : scenario.newPost ? "post-new.html" : "post.html";
  else if (/^\/analytics\/post-summary\//.test(p)) file = "analytics.html";
  // (LI1 live test) a Page answers from its admin list of posts: here that list shows the own post with its comments
  const replyList = scenario.replyList && p === "/company/700100200/admin/page-posts/published/";
  if (replyList) file = "post.html";
  if (!file) {
    outside.push(url.href);
    return route.abort();
  }
  hits.push(p + url.search);
  const urn = /urn:li:(?:activity|share):\d+/.exec(replyList ? OWN_POST : p)?.[0] ?? "";
  // LinkedIn's lists know a post by another number than the link it gave after posting
  const listed = p.includes("/posts/") && !scenario.publicList ? [] : [...posts].reverse();
  const actor = scenario.compose.actor || (admin ? { "700100200": "Bee Bakery", "700100201": "Hive Coffee" }[admin[1]] : "Jane Doe");
  const cfg = file === "post.html" ? { ...scenario.post, urn } : { ...scenario.compose, actor };
  let body = await readFile(join(FIX, file), "utf8");
  if (body.includes("{{COMPOSER}}")) body = body.replace("{{COMPOSER}}", () => composerJs);
  const inline = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c");
  body = body
    .replaceAll("{{LANG}}", scenario.lang)
    .replaceAll("{{URN}}", urn)
    .replaceAll("{{CFG}}", () => inline(cfg))
    .replaceAll("{{POSTS}}", () => inline(listed))
    .replaceAll("{{REPLIES}}", () => inline(replies))
    .replaceAll("{{COMMENTS}}", () => inline(COMMENTS))
    .replaceAll("{{STOP}}", scenario.stop ? '<div role="dialog"><h2>Let\'s do a quick security check</h2></div>' : "");
  // the admin list shows other posts too, with their own photo and comment box: they never count for who replies
  if (replyList) body = body.replace("</body>", '<section class="other-post"><p>Another post</p><img alt="View image" src="https://media.licdn.com/dms/image/v2/OTHERPOST123/feedshare/0/1.jpg" width="40" height="40"><div contenteditable="true" role="textbox" aria-label="Text editor for creating content" data-placeholder="Comment as Jane Doe…" style="min-width:300px;min-height:24px"></div></section></body>');
  return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body });
}
let composerJs = "";

const result = (m: ClientMsg) => {
  expect(m.t, JSON.stringify(m)).toBe("result");
  return (m as Extract<ClientMsg, { t: "result" }>).data as Record<string, unknown>;
};
const error = (m: ClientMsg) => {
  expect(m.t, JSON.stringify(m)).toBe("error");
  return m as Extract<ClientMsg, { t: "error" }>;
};
const jid = () => `li-${++n}`;
const media = (token: string, kind: "image" | "video" = "image") => ({ token: `${token}_${"m".repeat(24)}`, kind, mime: kind === "video" ? "video/mp4" : "image/jpeg", name: kind === "video" ? "clip.mp4" : `${token}.jpg` });
const job = (key: string, o: Record<string, unknown> = {}) => ({ jobId: jid(), key, body: { kind: "publish" as const, platform: "linkedin" as const, account: PAGE, format: "text" as const, caption: "We changed one thing about our rye loaf.", media: [] as ReturnType<typeof media>[], mode: "post" as const, ...o } });
const scan = () => ({ jobId: jid(), key: jid(), body: { kind: "listAccounts" as const, platforms: ["linkedin" as const] } });
const read = (body: Omit<Extract<Job["body"], { kind: "readMetrics" }>, "kind" | "platform" | "postId">) => ({ jobId: jid(), key: jid(), body: { kind: "readMetrics" as const, platform: "linkedin" as const, postId: "p", ...body } });
const TEXT = "Our rye loaf took nine tries.\n\nHere is what changed:\n• more water\n• a longer rest 🥖\n\nWhat would you try next?\n\n#Bakery #SmallBusiness";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  composerJs = await readFile(join(FIX, "composer.js"), "utf8");
  server = new FakeServer(4891);
  await server.start();
  const jpeg = await sharp({ create: { width: 640, height: 640, channels: 3, background: { r: 10, g: 102, b: 194 } } }).jpeg().toBuffer();
  for (const t of ["photo1", "photo2", "photo3"]) server.media.set(`${t}_${"m".repeat(24)}`, { body: jpeg, mime: "image/jpeg" });
  server.media.set(`video1_${"m".repeat(24)}`, { body: Buffer.from("00000018667479706d703432000000006d703432".repeat(64), "hex"), mime: "video/mp4" });
  context = await chromium.launchPersistentContext("", { channel: "chromium", headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "www.linkedin.com") return answer(route);
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1" || ["chrome-extension:", "about:", "blob:", "data:"].includes(u.protocol)) return route.continue();
    outside.push(u.href);
    return route.abort();
  });
  context.on("page", (p) => p.on("filechooser", () => choosers++));
  [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker");
  await sw.evaluate(() => chrome.storage.local.set({ "cb.dev": { fastPace: true, betweenJobsMs: 0, windowMode: "tab" } }));
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${sw.url().split("/")[2]}/popup.html`);
  await popup.fill("#code", GOOD_CODE);
  await popup.click("#pairButton");
  await server.connected();
  await popup.close();
});
test.afterAll(async () => {
  await context?.close();
  await server?.stop();
});
test.beforeEach(() => reset());

/* ---------- accounts ---------- */

test("finds the Company Pages the person manages and their own profile, each from its own page", async () => {
  const from = hits.length;
  const j = scan();
  const data = result(await server.run(j));
  // the home page, the own profile, then each Page's admin view; a link inside someone's post is never followed
  expect(hits.slice(from)).toEqual(["/feed/", "/in/me/", "/company/700100200/admin/dashboard/", "/company/700100201/admin/dashboard/", "/company/700100999/admin/dashboard/"]);
  expect(data).toEqual({
    accounts: [
      { platform: "linkedin", id: "700100200", name: "Bee Bakery", handle: "bee-bakery", type: "page", avatarUrl: "https://media.licdn.com/dms/image/v2/LOGO700100200/company-logo_100_100/0/1.png" },
      { platform: "linkedin", id: "700100201", name: "Hive Coffee", handle: "hive-coffee", type: "page", avatarUrl: "https://media.licdn.com/dms/image/v2/LOGO700100201/company-logo_100_100/0/1.png" },
      { platform: "linkedin", id: "in:jane-doe", name: "Jane Doe", handle: "jane-doe", type: "profile", avatarUrl: "https://media.licdn.com/dms/image/v2/JANEPIC12345/profile-displayphoto-shrink_100_100/0/1.jpg" },
    ],
    loggedIn: { linkedin: true },
  });
  expect(server.progressOf(j.jobId)).toEqual(expect.arrayContaining(["pages_listed:3", "profile_read", "page_read_1", "page_not_managed_3"]));
});

test("the newer home page: Pages from its \"Manage\" box by their public address, never from an ad", async () => {
  scenario.newHome = true;
  const from = hits.length;
  const data = result(await server.run(scan()));
  expect(hits.slice(from)).toEqual(["/feed/", "/in/me/", "/company/hive-coffee/", "/company/not-mine/"]);
  expect(outside.filter((u) => !u.startsWith("https://media.licdn.com/"))).toEqual([]);
  expect(data.accounts).toEqual([
    { platform: "linkedin", id: "700100201", name: "Hive Coffee", handle: "hive-coffee", type: "page", avatarUrl: "https://media.licdn.com/dms/image/v2/LOGO700100201/company-logo_100_100/0/1.png" },
    expect.objectContaining({ id: "in:jane-doe", type: "profile" }),
  ]);
});

test("logged out: no accounts and logged out, nothing opened after the first page; a security check stops at once", async () => {
  scenario.login = true;
  let from = hits.length;
  expect(result(await server.run(scan()))).toEqual({ accounts: [], loggedIn: { linkedin: false } });
  expect(hits.slice(from)).toEqual(["/feed/"]);
  scenario.login = false;
  scenario.check = true;
  from = hits.length;
  expect(error(await server.run(scan()))).toMatchObject({ code: "blocked_by_platform", stage: "before_submit" });
  expect(hits.slice(from)).toEqual(["/feed/"]);
  scenario.check = false;
  scenario.lang = "de_DE";
  expect(error(await server.run(scan()))).toMatchObject({ code: "unsupported_language" });
});

/* ---------- posts ---------- */

test("text as the Page: every word as approved (hashtag suggestions can't change it), LinkedIn's own link comes back", async () => {
  const j = job("li-text-1", { caption: TEXT });
  const data = result(await server.run(j));
  expect(posts).toHaveLength(1);
  // line by line as written; only invisible spaces after a line that ends in a hashtag
  expect(posts[0].text.split("\n").map((l) => l.trimEnd())).toEqual(TEXT.split("\n"));
  expect(posts[0]).toMatchObject({ actor: "Bee Bakery", audience: "Anyone", media: [], open: false, path: "/company/700100200/admin/page-posts/published/" });
  // the link without LinkedIn's tracking parameter
  expect(data).toEqual({ found: true, url: `https://www.linkedin.com/feed/update/${posts[0].urn}/`, postId: posts[0].urn });
  const steps = server.progressOf(j.jobId);
  expect(steps).toEqual(expect.arrayContaining(["composer_found", "account_ok", "caption_focus_trusted", "caption_trusted", "caption_typed", "submitted", "post_trusted", "posted"]));
  expect(steps).not.toContain("audience_unknown");
  expect(steps).not.toContain("debugger_unavailable");
});

test("the same job again: the stored answer, never a second post", async () => {
  expect(result(await server.run(job("li-text-1", { caption: TEXT })))).toMatchObject({ found: true, repeated: true });
  expect(posts).toHaveLength(1);
});

test("several photos as the Page, with LinkedIn's post window inside a shadow root and a picker that never opens", async () => {
  scenario.compose = { ...compose, shadow: true, picker: "hook" };
  const j = job("li-photos-1", { format: "carousel", caption: "Three loaves, one oven.\n#Rye", media: [media("photo1"), media("photo2"), media("photo3")] });
  expect(result(await server.run(j)).found).toBe(true);
  expect(posts.at(-1)).toMatchObject({ actor: "Bee Bakery", text: expect.stringMatching(/^Three loaves, one oven\.\n#Rye\s*$/), media: [{ name: "photo1.jpg", type: "image/jpeg" }, { name: "photo2.jpg" }, { name: "photo3.jpg" }] });
  expect(posts.at(-1)!.media.every((m) => m.isFile && m.size! > 500)).toBe(true);
  expect(server.progressOf(j.jobId)).toEqual(expect.arrayContaining(["picker_caught", "uploading", "media_shown:3", "caption_trusted", "post_trusted", "posted"]));
  expect(choosers).toBe(0);
});

test("a photo as the person, when the address doesn't open the post window: “Start a post” is pressed", async () => {
  scenario.compose = { ...compose, autoOpen: false };
  const j = job("li-profile-1", { account: ME, format: "image", caption: "Nine tries at one loaf.", media: [media("photo1")] });
  expect(result(await server.run(j)).found).toBe(true);
  expect(posts.at(-1)).toMatchObject({ actor: "Jane Doe", path: "/feed/", text: "Nine tries at one loaf.", media: [{ type: "image/jpeg" }] });
  expect(server.progressOf(j.jobId)).toEqual(expect.arrayContaining(["picker_found", "media_shown:1"]));
});

test("a video, from an admin view with only a “Create” button, and no link after posting: found in the newest posts", async () => {
  scenario.compose = { ...compose, autoOpen: false, onlyCreate: true, after: "words" };
  const j = job("li-video-1", { format: "video", caption: "How we shape a rye loaf in 40 seconds.", media: [media("video1", "video")] });
  const data = result(await server.run(j));
  expect(posts.at(-1)!.media).toEqual([expect.objectContaining({ type: "video/mp4", isFile: true })]);
  expect(data).toEqual({ found: true, url: `https://www.linkedin.com/feed/update/${posts.at(-1)!.activity}/`, postId: posts.at(-1)!.activity });
  expect(server.progressOf(j.jobId)).toContain("post_found");
});

test("no words after posting at all: the window that closed is enough, and the Page's public list is the second look", async () => {
  scenario.compose = { ...compose, after: "silent", adminList: false };
  const from = hits.length;
  const data = result(await server.run(job("li-silent-1", { caption: "Open on Saturday from eight." })));
  expect(data.url).toBe(`https://www.linkedin.com/feed/update/${posts.at(-1)!.activity}/`);
  expect(hits.slice(from)).toEqual(["/company/700100200/admin/page-posts/published/?share=true", "/company/700100200/admin/page-posts/published/", "/company/700100200/posts/?feedView=all&viewAsMember=true"]);
});

test("check mode looks through the newest posts and never posts; an older post with the same words doesn't count", async () => {
  const before = posts.length;
  const since = new Date(Date.now() - 5 * 60_000).toISOString();
  expect(result(await server.run(job("li-check-1", { mode: "check", caption: "Open on Saturday from eight.", since })))).toMatchObject({ found: true, postId: posts.at(-1)!.activity });
  expect(result(await server.run(job("li-check-2", { mode: "check", caption: "Never posted anywhere", since })))).toEqual({ found: false });
  expect(result(await server.run(job("li-check-3", { mode: "check", account: ME, caption: "Nine tries at one loaf.", since })))).toMatchObject({ found: true });
  const old = { ...posts[0], text: "Last month's words", activity: `urn:li:activity:${idAt(Date.now() - 30 * 24 * HOUR)}` };
  posts.unshift(old);
  try {
    expect(result(await server.run(job("li-check-4", { mode: "check", caption: "Last month's words", since })))).toEqual({ found: false });
  } finally {
    posts.shift();
  }
  expect(posts.length).toBe(before);
});

test("stops with nothing posted: another account, one with a longer name, a limited audience, an old draft with a photo, a file LinkedIn refuses", async () => {
  const before = posts.length;
  const stop = async (key: string, o: Partial<typeof compose>, extra: Record<string, unknown> = {}) => {
    scenario.compose = { ...compose, ...o };
    const e = error(await server.run(job(key, extra)));
    expect(e.stage).toBe("before_submit");
    return e;
  };
  const wrong = await stop("li-wrong-1", { actor: "Jane Doe" });
  expect(wrong.code).toBe("wrong_account");
  expect(wrong.message).toContain("would post as Jane Doe instead of Bee Bakery");
  // "Bee Bakery Test" is not "Bee Bakery"
  expect((await stop("li-wrong-2", { actor: "Bee Bakery Test" })).code).toBe("wrong_account");
  expect((await stop("li-limited-1", { audience: "Connections only" }, { account: ME })).code).toBe("limited_audience");
  const draft = await stop("li-draft-1", { draft: "photo" });
  expect(draft.code).toBe("ui_changed");
  expect(draft.message).toContain("unfinished draft");
  const file = await stop("li-file-1", { badFile: true }, { format: "image", media: [media("photo1")] });
  expect(file.code).toBe("media_unsupported");
  expect(file.message).toContain("File type not supported");
  expect(posts.length).toBe(before);
});

test("an old draft's text is cleared first; text the editor changed is never posted", async () => {
  scenario.compose = { ...compose, draft: "text" };
  const j = job("li-draft-2", { caption: "Fresh words only." });
  expect(result(await server.run(j)).found).toBe(true);
  expect(posts.at(-1)!.text).toBe("Fresh words only.");
  expect(server.progressOf(j.jobId)).toContain("draft_cleared");
  const before = posts.length;
  scenario.compose = { ...compose, swallow: true };
  const e = error(await server.run(job("li-swallow-1", { caption: "First line\nsecond line" })));
  expect(e).toMatchObject({ code: "ui_changed", stage: "before_submit" });
  expect(e.message).toContain("something else than the approved text");
  expect(posts.length).toBe(before);
});

test("LinkedIn refuses after the button: “maybe posted”, so TrendBerry looks before anyone tries again", async () => {
  scenario.compose = { ...compose, after: "refused" };
  expect(error(await server.run(job("li-refused-1", { caption: "This one is refused." })))).toMatchObject({ code: "upload_failed", stage: "after_submit" });
});

test("a Page the person doesn't manage, logged out, a security check: nothing posted", async () => {
  const before = posts.length;
  const e = error(await server.run(job("li-gone-page", { account: { id: "700100999", name: "Not Mine Any More", handle: "" } })));
  expect(e).toMatchObject({ code: "account_not_found", stage: "before_submit" });
  expect(e.message).toContain("may not manage it any more");
  scenario.login = true;
  expect(error(await server.run(job("li-login-1")))).toMatchObject({ code: "not_logged_in", stage: "before_submit" });
  scenario.login = false;
  scenario.check = true;
  expect(error(await server.run(job("li-check-page")))).toMatchObject({ code: "blocked_by_platform", stage: "before_submit" });
  expect(posts.length).toBe(before);
});

test("without debugger mode the text goes in the page's own way", async () => {
  await sw.evaluate(() => chrome.storage.local.set({ "cb.dev": { fastPace: true, betweenJobsMs: 0, windowMode: "tab", noDebugger: true } }));
  try {
    const j = job("li-dom-1", { caption: "Typed without the debugger." });
    expect(result(await server.run(j)).found).toBe(true);
    expect(posts.at(-1)!.text).toBe("Typed without the debugger.");
    expect(server.progressOf(j.jobId)).toEqual(expect.arrayContaining(["debugger_unavailable", "caption_dom", "post_dom"]));
  } finally {
    await sw.evaluate(() => chrome.storage.local.set({ "cb.dev": { fastPace: true, betweenJobsMs: 0, windowMode: "tab" } }));
  }
});

/* ---------- results ---------- */

test("a Page post's results: reactions, comments and reposts from its page, impressions from the Page's list; never a comment's or another post's numbers", async () => {
  const first = posts[0];
  first.impressions = "12.4K";
  const url = `https://www.linkedin.com/feed/update/${first.activity}/`;
  expect(result(await server.run(read({ account: PAGE, url })))).toEqual({ likes: 1234, comments: 37, shares: 5, views: 12400 });
  // LinkedIn shows the impressions on the post itself: no second page
  scenario.post.numbers = `${NUMBERS}<div><span>2,050 impressions</span></div>`;
  const from = hits.length;
  expect(result(await server.run(read({ account: PAGE, url })))).toMatchObject({ views: 2050 });
  expect(hits.length - from).toBe(1);
  // nothing on it yet, and not in the list: no numbers, no error
  scenario.post.numbers = "";
  expect(result(await server.run(read({ account: PAGE, url: `https://www.linkedin.com/feed/update/urn:li:activity:${idAt(Date.now(), 77)}/` })))).toEqual({});
});

test("(live test) the newer post page without card marks: its numbers from the post's own counts", async () => {
  scenario.newPost = true;
  const url = `https://www.linkedin.com/feed/update/urn:li:share:${idAt(Date.now(), 9)}/`;
  expect(result(await server.run(read({ account: PAGE, url })))).toMatchObject({ likes: 1, comments: 3 });
});

test("a profile post's results: the others who reacted, impressions from its analytics page; a deleted post says so", async () => {
  const url = `https://www.linkedin.com/feed/update/urn:li:share:${idAt(Date.now(), 5)}/`;
  scenario.post = { ...postPage, profilePost: true, numbers: '<button type="button">Sam Sample and 11 others</button> <button type="button">1 comment</button> <a href="/analytics/post-summary/urn:li:activity:7100000000000000009/">View analytics</a>' };
  expect(result(await server.run(read({ account: ME, url })))).toEqual({ likes: 12, comments: 1, views: 2310 });
  scenario.gone = true;
  expect(error(await server.run(read({ account: ME, url })))).toMatchObject({ code: "post_gone", stage: "before_submit" });
});

/* ---------- comments and replies ---------- */

const OWN_POST = `https://www.linkedin.com/feed/update/urn:li:share:${idAt(Date.UTC(2026, 11, 24, 7))}/`;
const commentsJob = (o: Record<string, unknown> = {}) => ({ jobId: jid(), key: jid(), body: { kind: "readComments" as const, platform: "linkedin" as const, account: PAGE, posts: [{ postId: "p1", url: OWN_POST }], maxPages: 1, pauseMs: { min: 2_000, max: 2_400 }, dailyPages: 30, ...o } });
const replyJob = (key: string, o: Record<string, unknown> = {}) => {
  // a Page answers from its admin list of posts
  scenario.replyList = true;
  return { jobId: jid(), key, body: { kind: "postReply" as const, platform: "linkedin" as const, account: PAGE, url: OWN_POST, comment: { id: C.sam, author: "Sam Sample", start: "Do you deliver to the old town" }, reply: "Yes, every Sunday until noon.", mode: "post" as const, ...o } };
};

test("comments on the own post: number, name, words and time; the Page's own comment left out, an answered one marked, nothing else about people", async () => {
  replies.push({ id: idAt(Date.UTC(2026, 11, 24, 11), 3), to: C.bob, as: "Bee Bakery", text: "Thank you, Bob!", path: "" });
  const data = result(await server.run(commentsJob())) as { pages: number; posts: { url: string; comments: unknown[] }[] };
  expect(data).toEqual({
    pages: 1,
    posts: [
      {
        url: OWN_POST,
        comments: [
          { id: C.sam, author: "Sam Sample", text: "Do you deliver to the old town on Sundays?", at: "2026-12-24T08:00:00.000Z", replied: false },
          { id: C.bob, author: "Bob Buyer", text: "Great!", at: "2026-12-24T09:00:00.000Z", replied: true },
        ],
      },
    ],
  });
  for (const w of ["sam-sample-1", "ACoAA", "Head of something", "kind words", "Thank you, Bob"]) expect(JSON.stringify(data)).not.toContain(w);
});

test("an approved reply goes out as the Page: the person's own identity is changed to the Page first, typed in that comment's box, sent with its button, then seen; never twice", async () => {
  const before = replies.length;
  expect(result(await server.run(replyJob("li-reply-0", { mode: "check" })))).toEqual({ found: false });
  expect(replies.length).toBe(before);
  const j = replyJob("li-reply-1");
  expect(result(await server.run(j))).toEqual({ found: true });
  expect(replies.length).toBe(before + 1);
  expect(replies.at(-1)).toMatchObject({ to: C.sam, as: "Bee Bakery", text: "Sam Sample Yes, every Sunday until noon." });
  expect(server.progressOf(j.jobId)).toEqual(expect.arrayContaining(["comment_found", "identity_chosen", "identity_ok", "reply_trusted", "reply_sent", "reply_seen"]));
  // the same job, and another browser's memory: the reply is on the page already
  expect(result(await server.run(replyJob("li-reply-1")))).toEqual({ found: true, repeated: true });
  await sw.evaluate(() => chrome.storage.local.remove("cb.done"));
  expect(result(await server.run(replyJob("li-reply-2")))).toEqual({ found: true, repeated: true });
  expect(result(await server.run(replyJob("li-reply-3", { mode: "check" })))).toEqual({ found: true });
  expect(replies.length).toBe(before + 1);
  // the same words for another comment on this post are an answer of their own: not there yet, then typed under it
  const bob = { comment: { id: C.bob, author: "Bob Buyer", start: "Great!" } };
  expect(result(await server.run(replyJob("li-reply-3b", { ...bob, mode: "check" })))).toEqual({ found: false });
  expect(result(await server.run(replyJob("li-reply-3c", bob)))).toEqual({ found: true });
  expect(replies.length).toBe(before + 2);
  expect(replies.at(-1)).toMatchObject({ to: C.bob, as: "Bee Bakery" });
});

test("the Page's admin list of posts acts as the Page already: no identity change; a name without a space after it gets one", async () => {
  replies.splice(0);
  await sw.evaluate(() => chrome.storage.local.remove("cb.done"));
  scenario.post = { ...postPage, actorParam: true, noSpace: true };
  const from = hits.length;
  const j = replyJob("li-reply-4");
  expect(result(await server.run(j))).toEqual({ found: true });
  expect(hits.slice(from)).toEqual(["/company/700100200/admin/page-posts/published/"]);
  expect(server.progressOf(j.jobId)).not.toContain("identity_chosen");
  expect(replies).toEqual([expect.objectContaining({ as: "Bee Bakery", text: "Sam Sample Yes, every Sunday until noon." })]);
});

test("(live test) the Page's own logo next to the reply box counts as the Page, even named after the commenter", async () => {
  replies.splice(0);
  await sw.evaluate(() => chrome.storage.local.remove("cb.done"));
  scenario.post = { ...postPage, actorParam: true, wrongAlt: true };
  expect(result(await server.run(replyJob("li-reply-wrong-alt")))).toEqual({ found: true });
  expect(replies).toEqual([expect.objectContaining({ to: C.sam, as: "Bee Bakery" })]);
});

test("pictures without a name: the Page is told by its own logo; the person's picture is not enough", async () => {
  replies.splice(0);
  await sw.evaluate(() => chrome.storage.local.remove("cb.done"));
  scenario.post = { ...postPage, actorParam: true, namelessPicture: true };
  expect(result(await server.run(replyJob("li-reply-5")))).toEqual({ found: true });
  expect(replies).toHaveLength(1);
  replies.splice(0);
  await sw.evaluate(() => chrome.storage.local.remove("cb.done"));
  scenario.post = { ...postPage, namelessPicture: true, switcher: false };
  const e = error(await server.run(replyJob("li-reply-6")));
  expect(e).toMatchObject({ code: "wrong_account", stage: "before_submit" });
  expect(e.message).toContain("couldn't be sure that LinkedIn would reply as your Page Bee Bakery");
  expect(replies).toHaveLength(0);
});

test("never as someone else: no way to choose the Page, or the Page isn't in the list, stops before typing", async () => {
  for (const o of [{ switcher: false }, { identities: ["Jane Doe", "Hive Coffee"] }]) {
    scenario.post = { ...postPage, ...o };
    const e = error(await server.run(replyJob(jid())));
    expect(e).toMatchObject({ code: "wrong_account", stage: "before_submit" });
    expect(e.message).toContain("would reply as Jane Doe instead of your Page Bee Bakery");
  }
  expect(replies).toHaveLength(0);
});

test("a reply as the person on their own post; a send LinkedIn didn't take is told apart; a comment that is gone types nothing", async () => {
  scenario.post = { ...postPage, profilePost: true, switcher: false };
  expect(result(await server.run(replyJob("li-reply-7", { account: ME })))).toEqual({ found: true });
  expect(replies).toEqual([expect.objectContaining({ as: "Jane Doe", to: C.sam })]);
  replies.splice(0);
  await sw.evaluate(() => chrome.storage.local.remove("cb.done"));
  scenario.post = { ...postPage, actorParam: true, stuck: true };
  expect(error(await server.run(replyJob("li-reply-8")))).toMatchObject({ code: "ui_changed", stage: "after_submit" });
  scenario.post = { ...postPage, actorParam: true };
  expect(error(await server.run(replyJob("li-reply-9", { comment: { id: "7000000000000000000", author: "Nobody Here", start: "Deleted words" } })))).toMatchObject({ code: "ui_changed", stage: "before_submit" });
  expect(replies).toHaveLength(0);
});

test("an old answer in the reply box is cleared first; a reply LinkedIn changed while typing is never sent", async () => {
  replies.splice(0);
  await sw.evaluate(() => chrome.storage.local.remove("cb.done"));
  scenario.post = { ...postPage, actorParam: true, swallow: true };
  // the change comes late in the text: only comparing every word finds it
  const e = error(await server.run(replyJob("li-reply-10", { reply: "Yes, every Sunday from eight, and we ring the bell at noon." })));
  expect(e).toMatchObject({ code: "ui_changed", stage: "before_submit" });
  expect(e.message).toContain("something else than the approved reply");
  expect(replies).toHaveLength(0);
  scenario.post = { ...postPage, actorParam: true, replyDraft: true };
  const j = replyJob("li-reply-11");
  expect(result(await server.run(j))).toEqual({ found: true });
  expect(server.progressOf(j.jobId)).toContain("draft_cleared");
  expect(replies).toEqual([expect.objectContaining({ as: "Bee Bakery", text: "Yes, every Sunday until noon." })]);
});

test("a security check on an own post stops reading on LinkedIn until Resume; a deleted post is skipped", async () => {
  scenario.stop = true;
  expect(error(await server.run(commentsJob()))).toMatchObject({ code: "checkpoint", stage: "before_submit" });
  scenario.stop = false;
  const from = hits.length;
  expect(error(await server.run(commentsJob()))).toMatchObject({ code: "checkpoint" });
  expect(hits.length).toBe(from);
  scenario.gone = true;
  expect(result(await server.run(commentsJob({ resumedAt: new Date(Date.now() + 1_000).toISOString() })))).toEqual({ pages: 1, posts: [{ url: OWN_POST, comments: [] }] });
  await sw.evaluate(() => chrome.storage.local.remove(["cb.trendPages", "cb.trendHard", "cb.trendStop"]));
});

test("kinds LinkedIn has no driver for are refused before a page opens", async () => {
  const from = hits.length;
  const pace = { maxPages: 2, pauseMs: { min: 2_000, max: 2_400 }, dailyPages: 30 };
  expect(error(await server.run({ jobId: jid(), key: jid(), body: { kind: "readTrends", platform: "linkedin", target: { kind: "hashtag", value: "bread" }, ...pace } }))).toMatchObject({ code: "internal", stage: "before_submit" });
  expect(error(await server.run({ jobId: jid(), key: jid(), body: { kind: "readInsights", platform: "linkedin", account: PAGE, ...pace } }))).toMatchObject({ code: "internal" });
  expect(error(await server.run(job("li-story-1", { format: "story", media: [media("photo1")] })))).toMatchObject({ code: "unsupported_format" });
  expect(hits.length).toBe(from);
});

test("nothing broke the protocol, no words of a post or comment were sent with a post's answer, no file window opened, no outside site was asked", async () => {
  expect(server.invalid).toEqual([]);
  expect(choosers).toBe(0);
  const sent = JSON.stringify(server.received.filter((m) => m.t === "progress" || m.t === "error"));
  for (const words of ["rye loaf took nine", "nobody finished", "old town", "Someone Else", "Evil Page"]) expect(sent).not.toContain(words);
  expect(outside.filter((u) => !/^https:\/\/media\.licdn\.com\//.test(u))).toEqual([]);
});
