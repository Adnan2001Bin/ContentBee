/* B9: the bot's shared rules (also used by the mock): link codes, typed instructions, times offered by Change time. */
import { describe, expect, it } from "vitest";
import { appendSentence, changeIntro, keepWhen, newLinkCode, normalizeLinkCode, parseInstruction, timeOptions } from "../telegram";

const ctx = { scheduledAt: "2026-04-07T18:00", nowWall: "2026-04-06T15:00", defaultLanguage: "en", captionLanguages: ["en", "es"] };

describe("link codes", () => {
  it("are TB- and 6 easy characters", () => {
    const code = newLinkCode((n) => Uint8Array.from({ length: n }, (_, i) => i * 37));
    expect(code).toMatch(/^TB-[A-HJ-KMNP-Z2-9]{6}$/);
    expect(code.slice(3)).not.toMatch(/[01OIL]/);
  });

  it("are read back however they were typed or sent with /start", () => {
    expect(normalizeLinkCode("TB-ABC234")).toBe("TB-ABC234");
    expect(normalizeLinkCode("/start TB-ABC234")).toBe("TB-ABC234");
    expect(normalizeLinkCode(" tb abc234 ")).toBe("TB-ABC234");
    expect(normalizeLinkCode("tbabc234")).toBe("TB-ABC234");
    // a slip of the finger is still a code (the bot says it doesn't work)
    expect(normalizeLinkCode("TB-ABCO34")).toBe("TB-ABCO34");
    expect(normalizeLinkCode("hello")).toBeNull();
    expect(normalizeLinkCode("TB-ABC23")).toBeNull();
  });

  it("(BR1) an ordinary message is never taken for a code", () => {
    for (const t of ["tbc today", "TBD later", "tb report", "trend report", "TB", "tb-", "post it at 9 pm"]) expect(normalizeLinkCode(t), t).toBeNull();
  });
});

describe("typed instructions", () => {
  it("a time moves the post on its own day; a passed time is refused", () => {
    expect(parseInstruction("post it at 9 pm instead", ctx)).toEqual({ kind: "time", at: "2026-04-07T21:00" });
    expect(parseInstruction("at 13:30 please", ctx)).toEqual({ kind: "time", at: "2026-04-07T13:30" });
    expect(parseInstruction("12 am", ctx)).toEqual({ kind: "time", at: "2026-04-07T00:00" });
    expect(parseInstruction("at 9 am", { ...ctx, scheduledAt: "2026-04-06T18:00" })).toEqual({ kind: "past" });
  });

  it("a language from the registry; known only if the workspace writes in it", () => {
    expect(parseInstruction("write it in Spanish", ctx)).toEqual({ kind: "translate", lang: "es", known: true });
    expect(parseInstruction("in French please", ctx)).toMatchObject({ kind: "translate", known: false });
    expect(parseInstruction("in English", ctx)).toEqual({ kind: "append", text: "in English" }); // already the default
  });

  it("rewrites, and anything else is added to the caption", () => {
    expect(parseInstruction("make it shorter", ctx)).toEqual({ kind: "rewrite", steps: ["shorter"] });
    expect(parseInstruction("shorter and add the price", ctx)).toEqual({ kind: "rewrite", steps: ["shorter", "price"] });
    expect(parseInstruction("more emoji", ctx)).toEqual({ kind: "rewrite", steps: ["emoji"] });
    expect(parseInstruction("more professional", ctx)).toEqual({ kind: "rewrite", steps: ["pro"] });
    expect(parseInstruction("mention free delivery", ctx)).toEqual({ kind: "append", text: "mention free delivery" });
    expect(appendSentence("Fresh linen.", "free delivery")).toBe("Fresh linen. Free delivery.");
    expect(changeIntro(["shorter"], false)).toMatch(/shorter/);
  });
});

describe("Change time", () => {
  it("offers times still ahead, not the current one, the first marked best", () => {
    const opts = timeOptions("2026-04-06T20:30", "2026-04-06T21:30", (t) => t);
    expect(opts.map((o) => o.value)).toEqual(["2026-04-07T13:00", "2026-04-07T20:30"]);
    expect(opts[0].label).toBe("⭐ 2026-04-07T13:00 (best)");
    expect(opts.every((o) => o.action === "time")).toBe(true);
  });
});

describe("the Keep button after a move", () => {
  const f = { time: (t: string) => t.slice(11), when: (t: string) => `${t.slice(0, 10)} · ${t.slice(11)}` };
  it("names only the old time when the day stays", () => {
    expect(keepWhen("2026-04-07T18:00", "2026-04-07T21:00", f)).toBe("18:00");
  });
  it("names the old day too when the move changed the day (real-bot test: Wed 20:00 → Thu 20:00 read “Keep 20:00”)", () => {
    expect(keepWhen("2026-12-23T20:00", "2026-12-17T20:00", f)).toBe("2026-12-23 · 20:00");
  });
});
