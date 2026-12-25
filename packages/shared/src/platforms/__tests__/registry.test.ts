import { describe, expect, it } from "vitest";
import { registry } from "../registry";

describe("platform registry", () => {
  it("lists the enabled platforms: the first release's two, and LinkedIn (LI1), which a business joins itself", () => {
    expect(registry.enabled().map((p) => p.id)).toEqual(["facebook", "instagram", "linkedin"]);
    expect(registry.enabled().filter((p) => p.optIn).map((p) => p.id)).toEqual(["linkedin"]);
  });

  it("lists the coming-soon platforms in display order", () => {
    const soon = registry.comingSoon();
    expect(soon.map((p) => p.id)).toEqual(["tiktok", "youtube", "threads", "pinterest", "x"]);
    expect(soon.every((p) => p.status === "coming_soon")).toBe(true);
  });

  it("hides the mock platform unless asked", () => {
    expect(registry.list().some((p) => p.id === "mock")).toBe(false);
    expect(registry.enabled({ includeMock: true }).map((p) => p.id)).toContain("mock");
  });

  it("lets a workspace feature switch hide a platform", () => {
    expect(registry.enabled({ switches: { instagram: false } }).map((p) => p.id)).toEqual(["facebook", "linkedin"]);
  });

  it("returns manifests and adapters by id, and rejects unknown ids", () => {
    expect(registry.manifest("instagram").name).toBe("Instagram");
    expect(registry.get("facebook").manifest.id).toBe("facebook");
    expect(registry.has("myspace")).toBe(false);
    expect(() => registry.manifest("myspace" as never)).toThrow(/Unknown platform/);
  });

  it("lets a plug-in register its own adapter", () => {
    const original = registry.get("facebook");
    const replacement = { ...original };
    registry.register(replacement);
    expect(registry.get("facebook")).toBe(replacement);
    registry.resetAdapters();
    expect(registry.get("facebook")).not.toBe(replacement);
  });
});
