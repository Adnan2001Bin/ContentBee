/* The fake renderer (tests and the e2e server): no browser, no FFmpeg. It returns a tiny real MP4 that browsers play,
   says it has the asked length and size (so the platform checks run on the asked numbers), reports progress, and can
   fail on purpose (the fallback tests). */
import { TINY_MP4_BASE64 } from "./fake-mp4";
import { RenderError, type RenderInput, type RenderResult, type VideoRenderer } from "./types";

export const TINY_MP4 = Buffer.from(TINY_MP4_BASE64, "base64");

export class FakeRenderer implements VideoRenderer {
  readonly calls: RenderInput[] = [];
  private failures = 0;
  constructor(readonly name: "remotion" | "ffmpeg" | "fake" = "fake", private readonly o: { delayMs?: number } = {}) {}

  /** The next `n` renders fail. */
  failNext(n = 1): this {
    this.failures += n;
    return this;
  }

  async render(input: RenderInput, onProgress?: (share: number) => void): Promise<RenderResult> {
    this.calls.push(input);
    for (const p of [0.25, 0.5, 0.75]) {
      if (this.o.delayMs) await new Promise((r) => setTimeout(r, this.o.delayMs! / 4));
      onProgress?.(p);
    }
    if (this.failures > 0) {
      this.failures--;
      throw new RenderError("The fake renderer was told to fail.", this.name);
    }
    onProgress?.(1);
    return { mp4: TINY_MP4, seconds: input.seconds, width: input.width, height: input.height, renderMs: 1, fake: true };
  }
}
