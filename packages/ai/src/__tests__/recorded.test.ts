/* Agent tests on recorded answers (specs/ai/testing.md §2): the photo agent replays a stored answer for a fixed photo
   and code cleans it (no price, at most 6 lowercase tags, material as a guess). A prompt change without a new
   recording fails here instead of replaying a stale answer. */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { registry } from "@contentbee/shared/platforms/registry";
import { readProductPhoto } from "../agents/brain";
import { editCaption, writeCaptions } from "../agents/text";
import { BRAIN, POST_FACTS } from "./text-fixtures";
import type { Meter } from "../meter";
import { loadRecordings, MissingRecordingError, RecordedLlm } from "../providers/recorded";

const DIR = fileURLToPath(new URL("../../test/recordings", import.meta.url));
const meter = { reserve: async () => "r1", record: async () => {}, release: async () => {} } as unknown as Meter;
const img = { mime: "image/png" as const, data: Buffer.from("recorded-sample-photo-1") };

describe("photo agent on a recorded answer", () => {
  const provider = new RecordedLlm(loadRecordings(DIR));
  it("replays and cleans the answer", async () => {
    const r = await readProductPhoto({ provider, meter }, { workspaceId: "w", memberId: null }, { images: [img], language: "en", categories: ["Dress", "Top"] });
    expect(r.suggestion).toMatchObject({ name: "Floral Wrap Dress", category: "Dress", shape: "dress", colorHex: "#C94F7C", material: "Possibly viscose", isProduct: true });
    expect(r.suggestion.description).not.toMatch(/\$|49/);
    expect(r.suggestion.tags).toEqual(["floral", "wrap dress", "summer", "dress", "midi", "pink"]);
  });
  it("another photo or prompt has no recording", async () => {
    await expect(readProductPhoto({ provider, meter }, { workspaceId: "w", memberId: null }, { images: [{ ...img, data: Buffer.from("other") }], language: "en", categories: ["Dress", "Top"] })).rejects.toBeInstanceOf(MissingRecordingError);
  });
});

/* A2: the text agent replays a real answer recorded with `AI_RECORD=1` from the @live suite (claude-haiku-5-5,
   2026-12-15; caption-3 / rewrite-2 re-recorded after the browser-test fixes), for the same post facts and brain block. */
describe("text agent on recorded answers", () => {
  const provider = new RecordedLlm(loadRecordings(DIR));
  const ref = { workspaceId: "w", memberId: null };
  it("captions for two platforms in English and Bangla pass the code checks, prices only from the product", async () => {
    const r = await writeCaptions({ provider, meter }, ref, POST_FACTS, BRAIN);
    for (const id of POST_FACTS.platforms) {
      for (const lang of POST_FACTS.languages) {
        const set = r.versions[id]!.captions[lang];
        expect(set.options).toHaveLength(3);
        for (const o of set.options) {
          expect(o.text).not.toMatch(/[%٪]/);
          for (const x of o.text.matchAll(/\$\s?(\d+(?:\.\d+)?)/g)) expect(Number(x[1])).toBe(54);
        }
      }
      expect(r.versions[id]!.captions.bn.options[0].text).toMatch(/\p{Script=Bengali}/u);
      expect(r.versions[id]!.hashtags[0]).toBe("#FashionStore");
      // caption-3: the angle ("Weekend offer") shapes them, no shop claims without one in the brain, reasons in the interface language.
      expect(r.versions[id]!.captions.en.options.some((o) => /weekend/i.test(o.text))).toBe(true);
      for (const o of r.versions[id]!.captions.en.options) expect(o.text).not.toMatch(/in[- ]store|visit (us|our)|try (it|them|one) on|pick (it|them) up/i);
      for (const o of r.versions[id]!.captions.bn.options) expect(o.reason).toMatch(/^\p{Script=Latin}/u);
    }
  });
  it("the translation into Bangla", async () => {
    const r = await writeCaptions({ provider, meter }, ref, POST_FACTS, BRAIN);
    const en = r.versions.facebook!.captions.en;
    const t = await editCaption({ provider, meter }, ref, { kind: "translate", text: "", source: en.options[en.best].text, lang: "bn", max: registry.manifest("instagram").text.maxCaption, facts: POST_FACTS }, BRAIN);
    expect(t.text).toMatch(/\p{Script=Bengali}/u);
  });
});
