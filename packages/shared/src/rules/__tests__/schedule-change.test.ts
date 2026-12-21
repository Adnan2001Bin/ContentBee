/* (V1 fix round 1, DECISIONS 2026-12-20) A change to a post that is already on the schedule: what was approved is what
   goes out. A new platform, format, media or words are checked with autopilotDecision on every platform; a change that
   needs a person takes the post off the schedule (state machine `offSchedule`). Platform names come from the registry. */
import { describe, expect, it } from "vitest";
import { registry } from "../../platforms/registry";
import type { PlatformId } from "../../platforms/types";
import { allWords, contentChange, offScheduleText, RECOMMENDED_RULES, scheduledChangeNeedsApproval, type PostContent } from "../automation";
import { canTake, nextStatus, postContentOf, refusal } from "../posts";
import { WAITING_FOR_VIDEO } from "../own-video";
import { POST_STATUSES, type ContentItem } from "../../types";

const enabled = registry.enabled();
const [a, b] = enabled;
const platforms = enabled.map((m) => ({ id: m.id, name: m.name }));
const rules = { ...RECOMMENDED_RULES, alwaysAsk: ["Price or discount claims"], minScore: 80 };
const words = (text: string) => ({ captions: { en: text }, hashtags: ["#shop"] });
const before: PostContent = { platforms: [a.id], format: "image", media: ["m1"], words: { [a.id]: words("Soft linen for warm days.") } };
const post = { format: "image" as ContentItem["format"], score: 95, title: "Linen", captions: { en: "Soft linen for warm days." }, step: null, review: null, ai: null };
const after = (c: Partial<PostContent>, over: Partial<typeof post> & { hasOwnVideo?: boolean } = {}) => {
  const content = { ...before, ...c };
  return { ...post, ...content, captions: allWords(content), ...over };
};
const modes = (m: Partial<Record<PlatformId, "autopilot" | "approval">>) => m;

describe("the state machine: offSchedule", () => {
  it("only an approved or scheduled post can leave the schedule, and it goes back to draft", () => {
    expect(nextStatus("scheduled", "offSchedule")).toBe("draft");
    expect(nextStatus("approved", "offSchedule")).toBe("draft");
    for (const s of POST_STATUSES.filter((x) => x !== "scheduled" && x !== "approved")) expect(canTake(s, "offSchedule"), s).toBe(false);
    expect(refusal("published", "offSchedule")).toMatch(/\.$/);
  });
});

describe("a change to a post on the schedule", () => {
  const ctx = { platforms, modes: modes({ [a.id]: "autopilot", [b.id]: "approval" }), rules };

  it("adding a platform that is on Approval takes it off the schedule, naming the platform from the registry", () => {
    const d = scheduledChangeNeedsApproval("scheduled", before, after({ platforms: [a.id, b.id], words: { ...before.words, [b.id]: words("Soft linen for warm days.") } }), ctx);
    expect(d).toEqual({ auto: false, reason: `${b.name} is on Approval` });
    expect(offScheduleText(d!.reason)).toBe(`This change needs an approval (${b.name} is on Approval). The post is off the schedule until it's approved: send it for approval.`);
    expect(offScheduleText(d!.reason, "before")).toMatch(/^This change needs an approval \(.+\)\. Saving takes the post off the schedule/);
  });

  it("adding a platform on Autopilot that passes the rules keeps it scheduled", () => {
    const both = { ...ctx, modes: modes({ [a.id]: "autopilot", [b.id]: "autopilot" }) };
    expect(scheduledChangeNeedsApproval("scheduled", before, after({ platforms: [a.id, b.id], words: { ...before.words, [b.id]: words("Soft linen for warm days.") } }), both)).toBeNull();
  });

  it("uploading a video makes it a Reel: Reels that always come to you take it off the schedule; a Reel without its video waits", () => {
    expect(scheduledChangeNeedsApproval("scheduled", before, after({ format: "reel", media: ["v1"] }, { format: "reel", hasOwnVideo: true }), ctx)?.reason).toBe("Reels always come to you");
    const reelsOk = { ...ctx, rules: { ...rules, formats: { ...rules.formats, reel: true } } };
    expect(scheduledChangeNeedsApproval("scheduled", before, after({ format: "reel", media: ["v1"] }, { format: "reel", hasOwnVideo: true }), reelsOk)).toBeNull();
    expect(scheduledChangeNeedsApproval("scheduled", before, after({ format: "reel", media: [] }, { format: "reel", hasOwnVideo: false }), reelsOk)?.reason).toBe(WAITING_FOR_VIDEO);
  });

  it("new words with an always-ask topic on any platform take it off; the same words, the time or the name don't", () => {
    expect(scheduledChangeNeedsApproval("scheduled", before, after({ words: { [a.id]: words("20% off linen this weekend.") } }), ctx)?.reason).toBe("About “Price or discount claims”");
    expect(scheduledChangeNeedsApproval("scheduled", before, after({ words: { [a.id]: words("Linen for the beach.") } }), ctx)).toBeNull();
    expect(scheduledChangeNeedsApproval("scheduled", before, after({}, { title: "20% off", score: 10 }), ctx)).toBeNull(); // nothing published changed
  });

  it("a person-approved post on an Approval platform: any change to what goes out needs the approval again", () => {
    const appr = { ...ctx, modes: modes({ [a.id]: "approval" }) };
    expect(scheduledChangeNeedsApproval("approved", before, after({ words: { [a.id]: words("Linen for the beach.") } }), appr)?.reason).toBe(`${a.name} is on Approval`);
    expect(scheduledChangeNeedsApproval("approved", before, after({}), appr)).toBeNull();
  });

  it("a post that isn't on the schedule is never changed by this rule", () => {
    for (const s of ["idea", "draft", "review", "failed", "reconnect", "publishing", "published"] as ContentItem["status"][]) {
      expect(scheduledChangeNeedsApproval(s, before, after({ platforms: [a.id, b.id] }), ctx), s).toBeNull();
    }
  });

  it("contentChange: added platforms, format, media order and words (empty captions and caption order don't count)", () => {
    const c = contentChange(before, { platforms: [a.id, b.id], format: "reel", media: ["m2"], words: { [a.id]: { captions: { en: "Soft linen for warm days.", es: " " }, hashtags: ["#shop"] } } });
    expect(c).toEqual({ added: [b.id], format: true, media: true, words: [] });
  });

  it("postContentOf reads unsaved versions like the editor (versionFor), so an unchanged save compares equal", () => {
    const p = { platforms: [a.id], format: "image" as const, captions: { en: "Hi" }, versions: undefined, media: [{ id: "m1", src: null, name: "x" }] } as unknown as ContentItem;
    const c = postContentOf(p, (id) => registry.manifest(id), ["#brand", "#two", "#three"]);
    expect(c.media).toEqual(["m1"]);
    expect(c.words[a.id]!.captions).toEqual({ en: "Hi" });
    expect(contentChange(c, postContentOf(p, (id) => registry.manifest(id), ["#brand", "#two", "#three"]))).toEqual({ added: [], format: false, media: false, words: [] });
  });
});

/* (V1 fix round 1, item 2) "a Instagram version": templates with a platform or format name never put "a" before it. */
describe("no article before a registry name", () => {
  it("platform and format messages read right for every enabled platform and format", async () => {
    const { validateAgainstManifest } = await import("../../platforms/validate");
    const { ownVideoChecks } = await import("../own-video");
    const formats = ["text", "image", "carousel", "reel", "story", "video"] as const;
    for (const m of registry.list()) {
      for (const f of formats) {
        const v = validateAgainstManifest(m, { id: "p", platform: m.id, format: f, caption: "Hi", media: [] });
        for (const i of v.issues) expect(i.message, `${m.id} ${f}`).not.toMatch(/\ba [aeiou]/i);
        for (const c of ownVideoChecks(m, f, { seconds: 10, width: 1080, height: 1920, bytes: 1000, mime: "video/mp4" })) expect(`${c.label} ${c.note ?? ""}`, `${m.id} ${f}`).not.toMatch(/\ba [aeiou]/i);
      }
    }
    const img = registry.enabled().find((m) => !m.formats.includes("text"));
    if (img) expect(validateAgainstManifest(img, { id: "p", platform: img.id, format: "text", caption: "Hi", media: [] }).issues.map((i) => i.message)).toContain(`${img.name} can't publish text posts.`);
  });
});
