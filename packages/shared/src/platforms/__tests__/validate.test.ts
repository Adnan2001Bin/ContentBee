import { describe, expect, it } from "vitest";
import { registry } from "../registry";
import { countHashtags, validateAgainstManifest } from "../validate";

const ig = registry.manifest("instagram");
const image = (ratio = "4:5", sizeMB = 1) => [{ kind: "image" as const, ratio, sizeMB, type: "jpeg" }];
const tags = (n: number) => Array.from({ length: n }, (_, i) => `#t${i}`).join(" ");

describe("validateAgainstManifest", () => {
  it("counts hashtags", () => {
    expect(countHashtags("New in #summer #linen and #sale!")).toBe(3);
    expect(countHashtags("no tags")).toBe(0);
  });

  it("rejects a post without media where the platform needs it", () => {
    expect(validateAgainstManifest(ig, { id: "p", platform: "instagram", format: "image", caption: "hi", media: [] }).ok).toBe(false);
  });

  it("warns above the advised hashtag count and errors above the maximum", () => {
    const advised = validateAgainstManifest(ig, { id: "p", platform: "instagram", format: "image", caption: `Fresh linen for summer. ${tags(8)}`, media: image() });
    expect(advised.ok).toBe(true);
    expect(advised.issues.some((i) => i.severity === "warning")).toBe(true);
    expect(validateAgainstManifest(ig, { id: "p", platform: "instagram", format: "image", caption: tags(31), media: image() }).ok).toBe(false);
  });

  it("never sends a caption without words: empty or only hashtags (a story needs none) (live 2026-12-22)", () => {
    const run = (caption: string, format: "image" | "story" = "image") => validateAgainstManifest(ig, { id: "p", platform: "instagram", format, caption, media: image() });
    const only = run("#FashionStore #SummerCollection #LinenSeason #OOTD");
    expect(only.ok).toBe(false);
    expect(only.issues.find((i) => i.code === "caption_empty")?.message).toMatch(/only hashtags/);
    expect(run("  ").issues.find((i) => i.code === "caption_empty")?.message).toMatch(/is empty/);
    expect(run("@beebakery ✨ !!").ok).toBe(false);
    expect(run("Linen season is here ✨ #OOTD").ok).toBe(true);
    expect(run("2026 #OOTD").ok).toBe(true);
    expect(run("", "story").issues.some((i) => i.code === "caption_empty")).toBe(false);
  });

  it("checks image size and aspect ratio", () => {
    const r = validateAgainstManifest(ig, { id: "p", platform: "instagram", format: "image", caption: "hi", media: image("1:3", 50) });
    expect(r.ok).toBe(false);
    expect(r.issues.filter((i) => i.severity === "error").length).toBeGreaterThanOrEqual(2);
  });

  it("checks the carousel item count", () => {
    expect(validateAgainstManifest(ig, { id: "p", platform: "instagram", format: "carousel", caption: "hi", media: image("1:1") }).ok).toBe(false);
  });
});
