/* LI1: which texts a post has when a platform has its own way of writing (rules/writing.ts): a change typed in the chat
   is made once per text, the preview shows every text, and Undo gives each version back what it had. */
import { describe, expect, it } from "vitest";
import { registry } from "../../platforms/registry";
import { otherTexts, ownWriting, textGroups, undoneTexts, undoTexts, type VersionTexts } from "../writing";

const OWN = registry.enabled().find((m) => m.writing)!.id;
const [A, B] = registry.enabled().filter((m) => !m.writing).map((m) => m.id);
const v = (platform: VersionTexts["platform"], en: string, more: Record<string, string> = {}): VersionTexts => ({ platform, captions: { en, ...more } });

describe("platforms with their own way of writing", () => {
  it("come from the manifests, once each; an unknown id is nobody's", () => {
    expect(ownWriting([A, B])).toEqual([]);
    expect(ownWriting([A, OWN, OWN, "nowhere"])).toEqual([{ id: OWN, name: registry.manifest(OWN).name, tone: registry.manifest(OWN).writing!.tone }]);
  });
});

describe("the texts of a post", () => {
  it("the usual platforms share the shown text, even when theirs differ a little; the other one stands alone", () => {
    expect(textGroups([v(A, "Short."), v(B, "Short!"), v(OWN, "A longer text.")], "en")).toEqual([
      { platforms: [A, B], text: "Short." },
      { platforms: [OWN], text: "A longer text." },
    ]);
  });

  it("the same text everywhere, or none there yet, is one text", () => {
    expect(textGroups([v(A, "Short."), v(OWN, " Short. ")], "en")).toEqual([{ platforms: [A, OWN], text: "Short." }]);
    expect(textGroups([v(A, "Short."), v(OWN, "")], "en")).toEqual([{ platforms: [A, OWN], text: "Short." }]);
    expect(textGroups([v(A, "Short."), v(OWN, "A longer text.")], "es")).toEqual([{ platforms: [A, OWN], text: "" }]);
  });

  it("whichever comes first is the one shown", () => {
    expect(textGroups([v(OWN, "A longer text."), v(A, "Short."), v(B, "Short.")], "en")).toEqual([
      { platforms: [OWN], text: "A longer text." },
      { platforms: [A, B], text: "Short." },
    ]);
    expect(textGroups([v(OWN, "A longer text.")], "en")).toEqual([{ platforms: [OWN], text: "A longer text." }]);
    expect(textGroups([], "en")).toEqual([]);
  });

  it("a preview names the texts besides the shown one, and nothing for a post without such a platform", () => {
    expect(otherTexts([v(A, "Short."), v(B, "Short!"), v(OWN, "A longer text.")], "en")).toEqual([{ platforms: [OWN], text: "A longer text." }]);
    expect(otherTexts([v(A, "Short."), v(B, "Short!")], "en")).toEqual([]);
  });
});

describe("Undo in the chat", () => {
  it("gives every version back exactly what it had, in every language", () => {
    const before = [v(A, "Short.", { es: "Corto." }), v(B, "Short!", { es: "Corto." }), v(OWN, "A longer text.", { es: "Un texto más largo." })];
    const undo = undoTexts(before);
    for (const x of before) expect(undoneTexts(undo, x.platform)).toEqual(x.captions);
  });

  it("the same texts everywhere are kept once, as before", () => {
    const undo = undoTexts([v(A, "Short."), v(B, "Short.")]);
    expect(undo).toEqual({ en: "Short." });
    // one stored before LI1, and a platform added since: the shown texts
    expect(undoneTexts({ en: "Short." }, B)).toEqual({ en: "Short." });
    expect(undoneTexts(undoTexts([v(A, "Short."), v(B, "Other.")]), OWN)).toEqual({ en: "Short." });
    expect(undoTexts([])).toEqual({});
  });
});
