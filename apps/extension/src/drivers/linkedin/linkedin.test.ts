/* (LI1) The parts of the LinkedIn drivers that need no page: addresses, ids and the time in them, the text as typed and
   compared, the words of every pattern, and which page each kind of job opens first. */
import { describe, expect, it } from "vitest";
import { BROWSER_PLATFORMS, isPlatformUrl, type Job, type JobBody } from "@contentbee/shared/rules/browser-protocol";
import { accountsStep, canRun, firstStep } from "../plan";
import { idTime, linksTo, pictureName, urnIn, urnNumber } from "./page";
import { holdsText, typedText } from "./publish";
import { LINKEDIN } from "./selectors";
import { adminUrl, asPage, composerUrl, isProfile, postListUrls, postUrl, profileId } from "./urls";

const sel = LINKEDIN.en;
const page = { id: "700100200", name: "Bee Bakery", handle: "bee-bakery" };
const me = { id: "in:jane-doe", name: "Jane Doe", handle: "jane-doe" };

describe("addresses", () => {
  it("a Page's work happens in its admin view, a profile's on the home page and its activity list", () => {
    expect(isProfile(me.id)).toBe(true);
    expect(isProfile(page.id)).toBe(false);
    expect(profileId("jane-doe")).toBe(me.id);
    expect(adminUrl(page.id)).toBe("https://www.linkedin.com/company/700100200/admin/dashboard/");
    expect(composerUrl(page)).toBe("https://www.linkedin.com/company/700100200/admin/page-posts/published/?share=true");
    expect(composerUrl(me)).toBe("https://www.linkedin.com/feed/?shareActive=true");
    expect(postListUrls(me)).toEqual(["https://www.linkedin.com/in/jane-doe/recent-activity/all/"]);
    expect(postListUrls(page)).toHaveLength(2);
    // a public name in another script, whose id is a made-up number: the handle is in the address
    expect(postListUrls({ id: "in:c123", handle: "jörg-müller" })[0]).toBe("https://www.linkedin.com/in/j%C3%B6rg-m%C3%BCller/recent-activity/all/");
  });
  it("a post opened as the Page keeps its own address; a profile's isn't changed", () => {
    const url = postUrl("urn:li:share:7541774666956800011");
    expect(asPage(url, page)).toBe(`${url}?actorCompanyId=700100200`);
    expect(asPage(url, me)).toBe(url);
  });
  it("every address the drivers make is LinkedIn's own", () => {
    for (const u of [...postListUrls(page), ...postListUrls(me), composerUrl(page), composerUrl(me), adminUrl(page.id), asPage(postUrl("urn:li:activity:7541774666956800011"), page)]) expect(isPlatformUrl(u, "linkedin"), u).toBe(true);
  });
});

describe("ids", () => {
  it("reads a post's id from an attribute, a link, an encoded link and a public address", () => {
    expect(urnIn(sel, "urn:li:activity:7541774666956800011")).toBe("urn:li:activity:7541774666956800011");
    expect(urnIn(sel, "/feed/update/urn%3Ali%3AugcPost%3A7541774666956800011?utm=1")).toBe("urn:li:ugcPost:7541774666956800011");
    expect(urnIn(sel, "https://www.linkedin.com/posts/bee-bakery_rye-bread-activity-7541774666956800011-AbCd?x=1")).toBe("urn:li:activity:7541774666956800011");
    expect(urnIn(sel, "/company/700100200/")).toBe("");
    expect(urnIn(sel, "%E0%A4%A")).toBe("");
    expect(urnNumber("urn:li:share:42")).toBe("42");
  });
  it("the time in an id", () => {
    const at = Date.UTC(2026, 11, 24, 8, 30);
    expect(idTime(((BigInt(at) << 22n) + 5n).toString())).toBe(at);
    expect(idTime("12345678901")).toBeNull();
    expect(idTime("not a number")).toBeNull();
  });
});

describe("the text", () => {
  it("is typed as written, with a space after a line that ends in a hashtag or a mention", () => {
    expect(typedText("One #Rye\nTwo @bee\r\n\r\nThree\n")).toBe("One #Rye \nTwo @bee \n\nThree");
    expect(typedText("Preis 5 €\n#Brötchen")).toBe("Preis 5 €\n#Brötchen ");
    expect(typedText("Nothing to do.")).toBe("Nothing to do.");
  });
  it("counts as the approved one word for word, whatever the spaces, line ends and emoji pictures", () => {
    expect(holdsText("One #Rye \n\nTwo\u00a0loaves\n", "One #Rye\nTwo loaves")).toBe(true);
    expect(holdsText("Fresh bread\n", "Fresh bread 🥖")).toBe(true);
    // the invisible sign that asks for a colour picture
    expect(holdsText("\u2600 open today", "\u2600\uFE0F open today")).toBe(true);
    expect(holdsText("Fresh #breadmaking", "Fresh #bread")).toBe(false);
    expect(holdsText("Fresh", "Fresh bread")).toBe(false);
    // only emoji: nothing left to compare without them
    expect(holdsText("🍞", "🥖")).toBe(false);
    // a reply LinkedIn started with the commenter's name
    expect(holdsText("Sam Sample Yes, on Sundays.", "Yes, on Sundays.", true)).toBe(true);
    expect(holdsText("Sam Sample Yes, on Sundays. And", "Yes, on Sundays.", true)).toBe(false);
  });
});

describe("names and links", () => {
  it("a picture's description gives the name alone", () => {
    for (const alt of ["Photo of Jane Doe", "Jane Doe", "View Jane Doe’s profile", "Jane Doe, #OPEN_TO_WORK".replace("#OPEN_TO_WORK", "Open to work"), "Profile photo of Jane Doe"]) expect(pictureName(sel, alt), alt).toBe("Jane Doe");
    for (const alt of ["Bee Bakery logo", "Bee Bakery", "Logo for Bee Bakery"]) expect(pictureName(sel, alt), alt).toBe("Bee Bakery");
  });
  it("a link belongs to the account by its number or its public name, and a Page is never a person", () => {
    expect(linksTo(page, "https://www.linkedin.com/company/700100200/posts")).toBe(true);
    expect(linksTo(page, "/company/Bee-Bakery/")).toBe(true);
    expect(linksTo(page, "/company/bee-bakery-test/")).toBe(false);
    expect(linksTo(page, "/in/bee-bakery/")).toBe(false);
    expect(linksTo(me, "/in/jane-doe?miniProfileUrn=x")).toBe(true);
    expect(linksTo(me, "/in/jane-doe-2/")).toBe(false);
    expect(linksTo(me, null)).toBe(false);
  });
});

describe("words", () => {
  it("a person's own words never look like a public audience, and both kinds are told apart", () => {
    expect(sel.audiencePublic.test("Post to Anyone")).toBe(true);
    for (const t of ["Post to Connections only", "Post to Group", "Targeted Audience"]) expect(sel.audienceLimited.test(t), t).toBe(true);
    expect(sel.audienceLimited.test("Post to Anyone")).toBe(false);
  });
  it("“Create” offers a post and other things: only the post is taken", () => {
    const text = sel.createPost.text!;
    for (const t of ["Start a post Share an update", "Create a post", "Post Share an update"]) expect(text.test(t), t).toBe(true);
    for (const t of ["Post a job", "Create an event", "Postings"]) expect(text.test(t), t).toBe(false);
  });
  it("the counts, from a label, a line or a number next to its word", () => {
    const n = (res: RegExp[], t: string) => res.map((re) => re.exec(t)?.[1]).find(Boolean)?.trim();
    expect(n(sel.reactions, "1,234 reactions")).toBe("1,234");
    expect(n(sel.reposts, "5 reposts of Bee Bakery’s post")).toBe("5");
    expect(n(sel.impressions, "12.4KImpressions")).toBe("12.4K");
    expect(n(sel.impressions, "Impressions 2,310")).toBe("2,310");
    expect(n(sel.impressions, "Impressions 12%")).toBeUndefined();
    expect(n(sel.comments, "Comment")).toBeUndefined();
  });
  it("what LinkedIn says when it refuses a file, and what it says when it doesn't", () => {
    for (const t of ["File type not supported", "The image is too large", "Upload failed", "This file exceeds the maximum size"]) expect(sel.mediaError.test(t), t).toBe(true);
    for (const t of ["Select files to begin", "Share images or a single video in your post.", "1 of 3"]) expect(sel.mediaError.test(t), t).toBe(false);
  });
  it("a security check is told from a normal page", () => {
    for (const t of ["Let's do a quick security check", "Your account has been temporarily restricted", "Verify your identity"]) expect(sel.blockedText.test(t), t).toBe(true);
    for (const t of ["Start a post", "Page posts", "Bee Bakery"]) expect(sel.blockedText.test(t), t).toBe(false);
  });
});

describe("the planner", () => {
  const url = postUrl("urn:li:share:7541774666956800011");
  const pace = { maxPages: 1, pauseMs: { min: 0, max: 0 }, dailyPages: 10 };
  const publish = (o: Partial<Extract<JobBody, { kind: "publish" }>> = {}): Job["body"] => ({ kind: "publish", platform: "linkedin", account: page, format: "text", caption: "x", media: [], mode: "post", ...o });
  const first = (b: Job["body"]) => {
    if (b.kind === "ping" || b.kind === "listAccounts") throw new Error("no first page");
    return firstStep(b);
  };
  it("LinkedIn: each kind of job opens its own page", () => {
    expect(first(publish())).toMatchObject({ platform: "linkedin", url: composerUrl(page), action: "publish" });
    expect(first(publish({ mode: "check" }))).toMatchObject({ url: postListUrls(page)[0], action: "latest", data: { mode: "check" } });
    expect(first(publish({ account: me }))).toMatchObject({ url: composerUrl(me) });
    expect(first({ kind: "readMetrics", platform: "linkedin", account: page, postId: "p", url })).toMatchObject({ url, action: "metrics" });
    expect(first({ kind: "readComments", platform: "linkedin", account: page, posts: [{ postId: "p", url }], ...pace })).toMatchObject({ url, action: "comments" });
    expect(first({ kind: "postReply", platform: "linkedin", account: page, url, comment: { id: "1", author: "Sam", start: "Hi" }, reply: "Yes", mode: "post" })).toMatchObject({ url: postListUrls(page)[0], action: "reply" });
    expect(first({ kind: "postReply", platform: "linkedin", account: me, url, comment: { id: "1", author: "Sam", start: "Hi" }, reply: "Yes", mode: "post" })).toMatchObject({ url: asPage(url, me), action: "reply" });
    expect(accountsStep("linkedin")).toMatchObject({ platform: "linkedin", action: "accounts" });
  });
  it("Facebook and Instagram open the same pages as before", () => {
    const fb = { id: "123", name: "Bee Bakery", handle: "", assetId: "456" };
    const ig = { id: "beebakery", name: "Bee Bakery", handle: "@beebakery" };
    expect(first(publish({ platform: "facebook", account: fb })).url).toContain("business.facebook.com/latest/composer");
    expect(first(publish({ platform: "facebook", account: { ...fb, assetId: undefined } })).action).toBe("publish");
    expect(first(publish({ platform: "facebook", account: fb, mode: "check" }))).toMatchObject({ action: "locate", data: { mode: "check" } });
    expect(first(publish({ platform: "instagram", account: ig, format: "image" }))).toMatchObject({ url: "https://www.instagram.com/", action: "publish" });
    expect(first(publish({ platform: "instagram", account: ig, format: "image", mode: "check" }))).toMatchObject({ url: "https://www.instagram.com/beebakery/", action: "latest", data: { mode: "check" } });
    expect(first({ kind: "readTrends", platform: "instagram", target: { kind: "hashtag", value: "#bread" }, ...pace })).toMatchObject({ url: "https://www.instagram.com/explore/tags/bread/", action: "trendsGrid" });
    expect(first({ kind: "readTrends", platform: "instagram", target: { kind: "explore", value: "" }, ...pace })).toMatchObject({ url: "https://www.instagram.com/explore/" });
    expect(first({ kind: "readTrends", platform: "facebook", target: { kind: "competitor", value: "@other" }, ...pace } as Job["body"])).toMatchObject({ url: "https://www.facebook.com/other", action: "trendsPage" });
    expect(first({ kind: "readInsights", platform: "instagram", account: ig, ...pace })).toMatchObject({ url: "https://www.instagram.com/beebakery/", action: "insightsProfile" });
    expect(first({ kind: "readInsights", platform: "facebook", account: fb, ...pace })).toMatchObject({ action: "insightsResults" });
    expect(first({ kind: "readInsights", platform: "facebook", account: { ...fb, assetId: undefined }, ...pace })).toMatchObject({ action: "insightsFeed" });
  });
  it("every platform can look for its accounts, on its own site", () => {
    for (const p of BROWSER_PLATFORMS) expect(isPlatformUrl(accountsStep(p).url, p), p).toBe(true);
    expect(canRun({ kind: "readTrends", platform: "linkedin", target: { kind: "hashtag", value: "x" }, ...pace })).toBe(false);
  });
});
