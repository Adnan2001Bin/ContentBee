/* A7.5: provider switching by env, and the analysis provider's honesty rules. Testing never reaches OpenAI or any
   paid service: the vision analysis runs on the fake model here; PRODUCT_ANALYSIS and SCENE_PROVIDER pick the
   providers. */
import { describe, expect, it } from "vitest";
import { MemoryObjectStore } from "@contentbee/media";
import { acceptAnswer, analysisFromEnv, CodeAnalysis, MIN_CONFIDENCE, VisionAnalysis } from "../providers/analysis";
import { createImageEngine } from "../images";
import { FakeLlm } from "../providers/fake";
import { fakeHandlers } from "../runtime";

const cfg = { cutout: { provider: "off" as const, priceUsd: 0 }, scene: { provider: "library" as const, model: "m", quality: "low" as const, priceUsd: 0 } };

describe("providers switched by env (A7.5)", () => {
  it("PRODUCT_ANALYSIS picks code (default) or the configured model's vision", () => {
    const rt = { provider: new FakeLlm(fakeHandlers(), { writer: "fake-writer", fast: "fake-fast" }), meter: null as never };
    expect(analysisFromEnv({}, rt)).toBeInstanceOf(CodeAnalysis);
    expect(analysisFromEnv({ PRODUCT_ANALYSIS: "vision" }, rt)).toBeInstanceOf(VisionAnalysis);
    expect(analysisFromEnv({ PRODUCT_ANALYSIS: "vision" }, null)).toBeInstanceOf(CodeAnalysis);
    expect(createImageEngine(cfg, new MemoryObjectStore(), { NODE_ENV: "test" }).analysisMode).toBe("code");
    expect(createImageEngine({ ...cfg, analysis: "vision" }, new MemoryObjectStore(), { NODE_ENV: "test" }).analysisMode).toBe("vision");
  });
  it("tests never reach the production background service (OpenAI) or a paid cut-out", () => {
    expect(() => createImageEngine({ ...cfg, scene: { ...cfg.scene, provider: "openai", apiKey: "sk-test" } }, new MemoryObjectStore(), { NODE_ENV: "test" })).toThrow(/refused in tests/);
    expect(createImageEngine(cfg, new MemoryObjectStore(), { NODE_ENV: "test" }).scenes.name).toBe("library");
  });
});

describe("analysis answers (A7.5)", () => {
  it("keeps material and finish only with evidence and enough confidence; else unknown", () => {
    const a = acceptAnswer({ material: "glass", materialEvidence: "see-through edges", materialConfidence: 0.9, finish: "glossy", finishEvidence: "", finishConfidence: 0.9 }, "m");
    expect(a.material).toMatchObject({ value: "glass", source: "vision" });
    expect(a.finish.value).toBe("unknown");
    const low = acceptAnswer({ material: "metal", materialEvidence: "a highlight", materialConfidence: MIN_CONFIDENCE - 0.1, finish: "matte", finishEvidence: "no shine", finishConfidence: 0.7 }, "m");
    expect(low.material.value).toBe("unknown");
    expect(low.finish.value).toBe("matte");
  });
});
