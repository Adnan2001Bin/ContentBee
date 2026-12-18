import { describe, expect, it } from "vitest";
import { ENGINE_OFF_LOCKED, studioEditing } from "@/lib/video";

/* A8 re-test 3: with the video engine off, the studio's options never promise a re-render it can't make. */

describe("video studio options with the engine off", () => {
  it("a file made before the engine was turned off: the options are locked and nothing says Re-render to apply", () => {
    expect(studioEditing({ engine: "off", hasFile: true, stale: true })).toEqual({ locked: true, why: ENGINE_OFF_LOCKED, saved: "Saved" });
  });
  it("no file (a scene preview): the options change the preview, and the line says it is a preview", () => {
    const e = studioEditing({ engine: "off", hasFile: false, stale: true });
    expect(e.locked).toBe(false);
    expect(e.saved).not.toMatch(/Re-render/);
    expect(e.saved).toMatch(/Preview only/);
  });
  it("the engine on (or the demo): edits wait for a re-render", () => {
    expect(studioEditing({ engine: "on", hasFile: true, stale: true })).toEqual({ locked: false, why: null, saved: "Saved · Re-render to apply" });
    expect(studioEditing({ hasFile: false, stale: false }).saved).toBe("Saved");
  });
});
