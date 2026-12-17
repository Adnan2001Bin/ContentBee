/* A8 browser-test fixes on the page side: a post whose media is its video takes the video's ratio from the registry,
   a post without a product gets a video of its own words (never other products), the Telegram message for a new video
   says what it is (code-written), and "approve <title>" targets the post it names. */
import { describe, expect, it } from "vitest";
import { registry } from "../../platforms/registry";
import { planWordScenes, versionFor, videoRatio } from "../studio";
import { videoNote } from "../telegram";
import { approvalTarget } from "../telegram-chat";

const reelPlatforms = registry.enabled().filter((m) => m.formats.includes("reel") && m.media.video);

describe("a reel's versions take the video's ratio", () => {
  it("from the registry, matching the video's shape", () => {
    for (const m of reelPlatforms) {
      expect(videoRatio(m, { width: 1080, height: 1920 })).toBe(m.media.video!.ratios.find((r) => r === "9:16") ?? m.media.video!.ratios[0]);
      expect(videoRatio(m)).toBe(m.media.video!.ratios[0]);
    }
  });

  it("versionFor: a post using its video gets the video ratio (an old image ratio is replaced); without the video the image ratio stays", () => {
    const m = reelPlatforms[0];
    const video = { mediaId: "v1", width: 1080, height: 1920 } as never;
    const fresh = versionFor({ captions: { en: "Hi" }, media: [{ id: "v1", src: "x", name: "v", kind: "video" }], video }, m, []);
    expect(fresh.ratio).toBe(videoRatio(m, { width: 1080, height: 1920 }));
    const saved = versionFor({ captions: { en: "Hi" }, versions: { [m.id]: { captions: { en: "Hi" }, hashtags: [], ratio: "4:5" } }, media: [{ id: "v1", src: "x", name: "v", kind: "video" }], video }, m, []);
    expect(saved.ratio).toBe(videoRatio(m, { width: 1080, height: 1920 }));
    // the video isn't the post's media (e.g. "Use the AI image" again): the image ratio
    const notUsed = versionFor({ captions: { en: "Hi" }, versions: { [m.id]: { captions: { en: "Hi" }, hashtags: [], ratio: "4:5" } }, media: [], video }, m, []);
    expect(notUsed.ratio).toBe("4:5");
  });
});

describe("a post without a product: a video of its own words", () => {
  it("title first, then short caption sentences; no hashtags or links; no product", () => {
    const s = planWordScenes("Showcase", "Open late this Friday", "We stay open until 10 pm. Come by after work! https://x.example #friday #late", 15);
    expect(s.map((x) => x.text)).toEqual(["Open late this Friday", "We stay open until 10 pm.", "Come by after work!"]);
    expect(s.every((x) => x.productId === "")).toBe(true);
    expect(s.at(-1)!.to).toBeLessThanOrEqual(15);
    expect(s[0].from).toBe(0);
    expect(s.some((x) => x.price)).toBe(false);
  });

  it("long sentences are cut at a word; nothing to say → no scenes", () => {
    const long = "This is a very long sentence about our shop that keeps going and going well past the limit of a scene";
    const s = planWordScenes("Lookbook", "", long, 12);
    expect(s).toHaveLength(1);
    expect(s[0].text.length).toBeLessThanOrEqual(61);
    expect(s[0].text.endsWith("…")).toBe(true);
    expect(planWordScenes("Showcase", "  ", "#only #tags", 15)).toEqual([]);
  });
});

describe("Telegram: what a new video is", () => {
  it("the code-written label cut at a sentence, with its length", () => {
    const label = "Your product photos, cut out and placed on backgrounds, with gentle camera moves. Simple scene text: the AI is off. Music: “Calm 1”.";
    expect(videoNote({ label, seconds: 14.6 }, 300)).toBe(`${label} (15 s)`);
    expect(videoNote({ label, seconds: 15 }, 90)).toBe("Your product photos, cut out and placed on backgrounds, with gentle camera moves. (15 s)");
    expect(videoNote(null)).toBe("");
  });
});

describe("'approve <title>' targets the post it names", () => {
  it("a named post waiting wins over the post the chat looks at", () => {
    expect(approvalTarget({ named: ["b"], focus: "a", waiting: ["a", "b"] })).toEqual({ id: "b", waiting: true });
  });
  it("a named post that isn't waiting is said, never swapped for another", () => {
    expect(approvalTarget({ named: ["c"], focus: "a", waiting: ["a", "b"] })).toEqual({ id: "c", waiting: false });
  });
  it("no post named: the looked-at post when it waits, else the first waiting, else none", () => {
    expect(approvalTarget({ named: [], focus: "b", waiting: ["a", "b"] })).toEqual({ id: "b", waiting: true });
    expect(approvalTarget({ named: [], focus: "z", waiting: ["a"] })).toEqual({ id: "a", waiting: true });
    expect(approvalTarget({ named: [], focus: null, waiting: [] })).toBeNull();
  });
  it("code's loose title matches count only when the match waits (\"approve it\" matching an old post's title isn't a name)", () => {
    expect(approvalTarget({ named: [], matches: ["old"], focus: "a", waiting: ["a", "b"] })).toEqual({ id: "a", waiting: true });
    expect(approvalTarget({ named: [], matches: ["old", "b"], focus: "a", waiting: ["a", "b"] })).toEqual({ id: "b", waiting: true });
  });
});
