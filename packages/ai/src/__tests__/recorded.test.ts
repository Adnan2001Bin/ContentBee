/* Agent tests on recorded answers (specs/ai/testing.md §2): the photo agent replays a stored answer for a fixed photo
   and code cleans it (no price, at most 6 lowercase tags, material as a guess). A prompt change without a new
   recording fails here instead of replaying a stale answer. */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readProductPhoto } from "../agents/brain";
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
