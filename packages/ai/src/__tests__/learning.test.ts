/* A9: the learning agent (code decides on every explanation and lesson), on a fake and on a recorded real answer, and
   the strategy and caption prompts with lessons (an undone lesson is never sent). */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkLearn, fakeLearnAnswer, learnAi, signalLine } from "../agents/learning";
import { planWeekAi, toWeekPlan, type WeekFacts } from "../agents/strategy";
import { captionInput } from "../prompts/caption";
import { FakeLlm } from "../providers/fake";
import { loadRecordings, RecordedLlm } from "../providers/recorded";
import type { Meter } from "../meter";
import { BRAIN, LEARN_FACTS, STRATEGY_WEEK } from "./text-fixtures";
import { registry } from "@contentbee/shared/platforms/registry";
import { codeItems } from "../agents/reviewer";

const DIR = fileURLToPath(new URL("../../test/recordings", import.meta.url));
const meter = { reserve: async () => "r1", record: async () => {}, release: async () => {} } as unknown as Meter;
const ref = { workspaceId: "w", memberId: null };

describe("learning agent: code decides", () => {
  it("keeps an explanation only with the insight's own numbers, a lesson only with two real signals", () => {
    const r = checkLearn(
      {
        explanations: [
          { insight: "I1", text: "Across 18 posts, 13:00 posts got 40% less engagement than 20:00 posts, so evenings are the safer pick." },
          { insight: "I2", text: "Carousels got 3 times the reach because your customers love swiping on their phones." },
          { insight: "I9", text: "No such insight." },
        ],
        lessons: [
          { area: "caption", text: "Keep captions short and get to the point.", evidence: ["S1", "S2"], same: "" },
          { area: "timing", text: "Avoid lunchtime posts.", evidence: ["S3"], same: "" },
          { area: "caption", text: "Use fewer emojis.", evidence: ["S1", "S2"], same: "L1" },
        ],
      },
      LEARN_FACTS,
    );
    expect(r.explanations).toHaveLength(2);
    expect(r.explanations[0].problem).toBeNull();
    expect(r.explanations[1].problem).toMatch(/number|people/);
    expect(r.lessons.map((l) => l.text)).toEqual(["Keep captions short and get to the point.", "Use fewer emojis."]);
    expect(r.lessons[1].same).toBe("l1");
    expect(r.dropped).toEqual([{ text: "Avoid lunchtime posts.", why: "evidence" }]);
  });
  it("the team's texts travel as untrusted data; the fake explains every insight", async () => {
    const fake = new FakeLlm({ "learn.lessons": fakeLearnAnswer });
    const r = await learnAi({ provider: fake, meter }, ref, LEARN_FACTS, BRAIN);
    const req = fake.calls[0].req;
    expect(req.input.some((p) => "untrusted" in p && p.untrusted.includes("Linen Midi Dress"))).toBe(true);
    expect(req.input.some((p) => "text" in p && p.text.includes("(undone by the owner)"))).toBe(true);
    expect(r.explanations.map((e) => e.insightId)).toEqual(["i1", "i2"]);
    expect(r.explanations.every((e) => !e.problem)).toBe(true);
    expect(signalLine(LEARN_FACTS.signals[3])).toMatch(/reasons Timing, Tone; note: lunch posts/);
  });
  it("a recorded real answer (claude-haiku-5-5, learn-1) passes code's checks", async () => {
    const provider = new RecordedLlm(loadRecordings(DIR));
    const r = await learnAi({ provider, meter }, ref, LEARN_FACTS, BRAIN);
    expect(r.explanations).toHaveLength(2);
    for (const e of r.explanations) expect(e.problem).toBeNull();
    // the AI's timing lesson named an hour no signal held: code dropped it
    for (const l of r.lessons) expect(l.evidence.length).toBeGreaterThanOrEqual(2);
  });
});

describe("the strategy agent with lessons", () => {
  const week = STRATEGY_WEEK as WeekFacts;
  it("lists only the lessons it is given (active ones) and keeps code's hours off an avoided hour", async () => {
    const fake = new FakeLlm({ "plan.week": () => ({ slots: [{ day: "D2", platforms: [], pillar: "Product", format: "image", topic: "Linen dress up close", product: "P1", why: "Follows L1.", basis: ["L1"] }] }) });
    const r = await planWeekAi({ provider: fake, meter }, ref, { ...week, lessons: [{ id: "l1", text: "Write shorter captions." }] }, BRAIN);
    const text = fake.calls[0].req.input.map((p) => ("text" in p ? p.text : "")).join("\n");
    expect(text).toContain("- L1: Write shorter captions.");
    expect(r.value.length).toBeGreaterThan(0);
    const without = new FakeLlm({ "plan.week": () => ({ slots: [] }) });
    await planWeekAi({ provider: without, meter }, ref, week, BRAIN).catch(() => null);
    expect(without.calls[0].req.input.map((p) => ("text" in p ? p.text : "")).join("\n")).not.toContain("Lessons from the team");
  });
  it("toWeekPlan never picks an avoided hour while another is free", () => {
    const answer = { slots: [{ day: "D2", platforms: [], pillar: "Product", format: "image", topic: "Linen dress up close", product: "P1", why: "", basis: [] }] };
    const free = toWeekPlan(answer, week);
    const hour = Number(free[0].at.slice(11, 13));
    const avoided = toWeekPlan(answer, { ...week, avoid: [hour] });
    expect(Number(avoided[0].at.slice(11, 13))).not.toBe(hour);
  });
});

describe("captions with lessons and the hook experiment", () => {
  const base = { title: "Linen dress", format: "image", pillar: "Product", brief: "", campaign: null, product: null, giveaway: null, offerSet: false, platforms: [{ manifest: registry.manifest("instagram"), ctas: [], hashtags: 3 }], languages: ["en"], uiLanguage: "en" } as unknown as Parameters<typeof captionInput>[0];
  it("adds them only when there are any (recorded runs keep their exact input)", () => {
    expect(captionInput(base)).not.toMatch(/Lessons from|experiment/);
    const t = captionInput({ ...base, lessons: ["Write shorter captions."], experiment: "Open the caption with a question to the reader." });
    expect(t).toContain("- Write shorter captions.");
    expect(t).toMatch(/this week's small experiment: Open the caption with a question/);
  });
  it("(follow-up 1) the reviewer fails the AI's invented detail and tips a person's", () => {
    const t = { key: "k", platform: "instagram" as const, lang: "en", text: "The Gold Link Watch, with Roman numerals on the dial." };
    expect(codeItems(t, [], "", null, { backing: "Gold Link Watch gold", ai: true }).find((i) => i.kind === "claims")?.status).toBe("fail");
    expect(codeItems(t, [], "", null, { backing: "Gold Link Watch gold", ai: false }).find((i) => i.kind === "claims")?.status).toBe("warn");
    expect(codeItems(t, [], "", null, { backing: "Gold Link Watch with roman numerals", ai: true }).some((i) => i.kind === "claims")).toBe(false);
  });
});
