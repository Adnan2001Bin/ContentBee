/* (R4) The comment helper's pure rules: the jobs' strict shapes, the human-pace planner, what is kept, classify,
   dedupe keys, the reply checks and the reply guards (never twice blindly). */
import { describe, expect, it } from "vitest";
import { COMMENTS_MIN_VERSION, REPLY_MIN_VERSION, CommentsData, JOB_KINDS, PostReplyJob, ReadCommentsJob, RESULT_SCHEMA, versionAtLeast } from "../browser-protocol";
import {
  postUrlKey,
  classifyComment,
  cleanComment,
  codeFlag,
  commentKey,
  commentsPlatforms,
  commentTexts,
  fillText,
  isOwn,
  oneLineReply,
  planNextComments,
  replyOutcome,
  replyProblem,
  ruleReply,
  type CommentsPlanInput,
} from "../comments";
import { trendPace } from "../trends";

const account = { id: "a1", name: "Mug House", handle: "mughouse" };

describe("protocol", () => {
  it("knows the two new kinds, gated to the new version", () => {
    expect(JOB_KINDS).toContain("readComments");
    expect(JOB_KINDS).toContain("postReply");
    expect(versionAtLeast("1.0.22", COMMENTS_MIN_VERSION)).toBe(false);
    expect(versionAtLeast("1.0.23", COMMENTS_MIN_VERSION)).toBe(true);
    // (R4 fix 1) replies only from 1.0.24 (replies as the Page through Business Suite, identity guard)
    expect(versionAtLeast("1.0.23", REPLY_MIN_VERSION)).toBe(false);
    expect(versionAtLeast("1.0.24", REPLY_MIN_VERSION)).toBe(true);
  });
  it("a read job is strict: own posts only by link, at most 3", () => {
    const ok = { kind: "readComments", platform: "instagram", account, posts: [{ postId: "p1", url: "https://www.instagram.com/p/abc/" }], maxPages: 1, pauseMs: { min: 0, max: 0 }, dailyPages: 30 };
    expect(ReadCommentsJob.safeParse(ok).success).toBe(true);
    expect(ReadCommentsJob.safeParse({ ...ok, posts: [{ postId: "p1", url: "https://evil.example/p/abc/" }] }).success).toBe(false);
    expect(ReadCommentsJob.safeParse({ ...ok, posts: Array.from({ length: 4 }, (_, i) => ({ postId: `p${i}`, url: "https://www.instagram.com/p/abc/" })) }).success).toBe(false);
    expect(ReadCommentsJob.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
  it("a reply is one line, short, to one comment", () => {
    const ok = { kind: "postReply", platform: "facebook", account, url: "https://www.facebook.com/photo/?fbid=1", comment: { id: "c1", author: "Ann", start: "Love it" }, reply: "Thank you!", mode: "post" };
    expect(PostReplyJob.safeParse(ok).success).toBe(true);
    expect(PostReplyJob.safeParse({ ...ok, reply: "a\nb" }).success).toBe(false);
    expect(PostReplyJob.safeParse({ ...ok, reply: "x".repeat(601) }).success).toBe(false);
    expect(PostReplyJob.safeParse({ ...ok, comment: { ...ok.comment, id: "bad id" } }).success).toBe(false);
  });
  it("the read's answer carries only text and a handle", () => {
    expect(RESULT_SCHEMA.readComments).toBe(CommentsData);
    const good = { pages: 1, posts: [{ url: "https://www.instagram.com/p/abc/", comments: [{ id: "c1", author: "ann", text: "Love it" }] }] };
    expect(CommentsData.parse(good).posts[0].comments[0].replied).toBe(false);
    expect(CommentsData.safeParse({ ...good, posts: [{ ...good.posts[0], comments: [{ id: "c1", author: "ann", text: "x", avatar: "https://x" }] }] }).success).toBe(false);
  });
});

describe("platforms and planner", () => {
  it("comments come from the manifests", () => {
    expect(commentsPlatforms()).toEqual(["facebook", "instagram", "linkedin"]);
  });
  const pace = trendPace({});
  const base: CommentsPlanInput = {
    now: 1_000_000_000,
    hour: 12,
    on: true,
    targets: [
      { platform: "instagram", accountId: "a", externalId: "x", posts: [{ postId: "p1", url: "u1" }, { postId: "p2", url: "u2" }, { postId: "p3", url: "u3" }, { postId: "p4", url: "u4" }], lastAttemptAt: null, inBrowser: true },
      { platform: "facebook", accountId: "b", externalId: "y", posts: [{ postId: "p5", url: "u5" }], lastAttemptAt: 999_000_000, inBrowser: true },
    ],
    stopped: [],
    pagesToday: {},
    pace,
    refreshMs: 4 * 3600_000,
    nextAt: null,
    openJob: false,
    publishSoon: false,
    browserOnline: true,
  };
  it("reads the platform read longest ago, at most 3 posts", () => {
    const p = planNextComments(base);
    expect("read" in p && p.read.platform).toBe("instagram");
    expect("read" in p && p.read.posts.map((x) => x.postId)).toEqual(["p1", "p2", "p3"]);
  });
  it("waits for the same reasons as trend reading", () => {
    expect(planNextComments({ ...base, on: false })).toEqual({ wait: "off" });
    expect(planNextComments({ ...base, targets: [] })).toEqual({ wait: "no_account" });
    expect(planNextComments({ ...base, targets: base.targets.map((t) => ({ ...t, posts: [] })) })).toEqual({ wait: "no_posts" });
    expect(planNextComments({ ...base, openJob: true })).toEqual({ wait: "open_job" });
    expect(planNextComments({ ...base, hour: 3 })).toEqual({ wait: "hours" });
    expect(planNextComments({ ...base, publishSoon: true })).toEqual({ wait: "publish_soon" });
    expect(planNextComments({ ...base, browserOnline: false })).toEqual({ wait: "offline" });
    expect(planNextComments({ ...base, nextAt: base.now + 1 })).toEqual({ wait: "gap" });
    expect(planNextComments({ ...base, targets: base.targets.map((t) => ({ ...t, lastAttemptAt: null })), stopped: ["instagram"] })).toMatchObject({ read: { platform: "facebook" } });
    expect(planNextComments({ ...base, stopped: ["instagram", "facebook"] })).toEqual({ wait: "stopped" });
    expect(planNextComments({ ...base, pagesToday: { instagram: 30, facebook: 30 } })).toEqual({ wait: "limit" });
    expect(planNextComments({ ...base, targets: base.targets.map((t) => ({ ...t, inBrowser: false })) })).toEqual({ wait: "not_in_browser" });
    expect(planNextComments({ ...base, targets: base.targets.map((t) => ({ ...t, lastAttemptAt: base.now - 1000 })) })).toEqual({ wait: "done" });
  });
  it("the page budget left limits the posts", () => {
    const p = planNextComments({ ...base, pagesToday: { instagram: 29 } });
    expect("read" in p && p.maxPages).toBe(1);
  });
});

describe("what is kept", () => {
  it("one line, short, the handle without @", () => {
    const c = cleanComment({ id: "c1", author: "@@ann", text: `  Love\n\nthis ${"x".repeat(600)}`, replied: false });
    expect(c.author).toBe("ann");
    expect(c.text.startsWith("Love this")).toBe(true);
    expect(c.text.length).toBe(500);
  });
  it("dedupe keys ignore the link's query and slash", () => {
    expect(commentKey("instagram", "https://www.instagram.com/p/abc/?img_index=1", "c1")).toBe(commentKey("instagram", "https://www.instagram.com/p/abc", "c1"));
    expect(commentKey("instagram", "u", "c1")).not.toBe(commentKey("facebook", "u", "c1"));
  });
  it("the account's own comments are recognised", () => {
    expect(isOwn("@MugHouse", account)).toBe(true);
    expect(isOwn("Mug House", account)).toBe(true);
    expect(isOwn("ann", account)).toBe(false);
  });
});

describe("classify", () => {
  it("spam, abuse, questions, praise, other", () => {
    expect(classifyComment("Follow me for free followers", "en")).toBe("spam");
    expect(classifyComment("great pics, check bit.ly/xyz", "en")).toBe("spam");
    expect(classifyComment("This shop is a scam", "en")).toBe("abuse");
    expect(classifyComment("Do you ship to Canada", "en")).toBe("question");
    expect(classifyComment("Price?", "en")).toBe("question");
    expect(classifyComment("¿Cuánto cuesta?", "es")).toBe("question");
    expect(classifyComment("Love this mug", "en")).toBe("praise");
    expect(classifyComment("😍😍", "en")).toBe("praise");
    expect(classifyComment("I bought one last year", "en")).toBe("other");
    expect(codeFlag("spam")).toBe("spam");
    expect(codeFlag("abuse")).toBe("abuse");
    expect(codeFlag("question")).toBeNull();
  });
  it("a language without words: links and ? only", () => {
    expect(classifyComment("ভালো", "bn")).toBe("other");
    expect(classifyComment("www.spam.com", "bn")).toBe("spam");
  });
});

describe("reply checks", () => {
  const c = { lang: "en", banned: ["cheap"], price: 24, region: { currency: "EUR", locale: "en-IE" }, offerSet: false };
  it("a kind short reply passes", () => {
    expect(replyProblem("Thank you, Ann! Glad you like it.", c)).toBeNull();
    expect(replyProblem("It's €24, glazed by hand.", c)).toBeNull();
  });
  it("catches what a reply must never have", () => {
    expect(replyProblem("  ", c)).toBe("empty");
    expect(replyProblem("a\nb", c)).toBe("lines");
    expect(replyProblem("x".repeat(400), c, { max: 300 })).toBe("long");
    expect(replyProblem("See www.shop.com", c)).toBe("link");
    expect(replyProblem("It's €19 today", c)).toBe("price");
    expect(replyProblem("Use code SAVE20 for 20% off", c)).toBe("offer");
    expect(replyProblem("Guaranteed to last forever", c)).toBe("promise");
    expect(replyProblem("Not cheap at all", c)).toBe("banned");
    expect(replyProblem("Ask @bob too", c)).toBe("mention");
  });
  it("one line for the extension", () => {
    expect(oneLineReply(" Thanks\r\n so  much ")).toBe("Thanks so much");
  });
  it("code's own reply: thanks for praise only, stable per comment", () => {
    expect(ruleReply("praise", "en", "k1")).toBe(ruleReply("praise", "en", "k1"));
    expect(commentTexts().bad.promise).toBeTruthy();
    expect(ruleReply("question", "en", "k1")).toBeNull();
    expect(ruleReply("praise", "bn", "k1")).toBeNull();
  });
});

describe("reply guards", () => {
  it("never types twice blindly", () => {
    expect(replyOutcome({ code: "network", stage: "before_submit" })).toBe("retry_ok");
    expect(replyOutcome({ code: "network", stage: "after_submit" })).toBe("check_first");
    expect(replyOutcome({ code: "timeout", stage: "before_submit" })).toBe("check_first");
    expect(replyOutcome({ code: "ui_changed", stage: "before_submit" })).toBe("stopped");
  });
  it("texts fill their names", () => {
    expect(fillText(commentTexts().replied, { author: "ann", platform: "Instagram" })).toBe("✅ Replied to ann on Instagram.");
  });
});

describe("post links (R4 live fix)", () => {
  it("keeps the identity parameters of a photo post and drops the rest", () => {
    expect(postUrlKey("https://www.facebook.com/photo/?fbid=122114530269573362&set=a.122108887347573362")).toBe("https://www.facebook.com/photo?fbid=122114530269573362");
    expect(postUrlKey("https://www.facebook.com/photo?fbid=1&__cft__[0]=AZ#x")).toBe("https://www.facebook.com/photo?fbid=1");
    expect(postUrlKey("https://www.facebook.com/permalink.php?story_fbid=5&id=9&comment_id=7")).toBe("https://www.facebook.com/permalink.php?story_fbid=5&id=9");
    expect(postUrlKey("https://www.instagram.com/abtech2001/p/DhQC_BACPX5/?img_index=1")).toBe("https://www.instagram.com/abtech2001/p/DhQC_BACPX5");
  });
  it("two photo posts never share a comment key", () => {
    expect(commentKey("facebook", "https://www.facebook.com/photo/?fbid=1", "c")).not.toBe(commentKey("facebook", "https://www.facebook.com/photo/?fbid=2", "c"));
  });
});
