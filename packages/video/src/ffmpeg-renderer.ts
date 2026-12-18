/* The FFmpeg-only renderer (the fallback, specs/ai/providers.md §4 B): no browser. Each scene's plate goes through
   zoompan with the shared camera (the same windows and easing as the Remotion templates, so the product check reads the
   same frames), scenes join with xfade (fade, slide, zoom), the words are PNG layers drawn by sharp, and the prepared
   music track is muxed in. H.264 + AAC, yuv420p, faststart. */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runFfmpeg } from "./ffmpeg";
import { logoOverlay, sceneOverlay } from "./overlay";
import { RenderError, type RenderInput, type RenderResult, type VideoRenderer } from "./types";

const XFADE: Record<string, string> = { fade: "fade", slide: "slideleft", zoom: "zoomin", cut: "fade" };
const n6 = (v: number) => (Math.round(v * 1e6) / 1e6).toString();

export class FfmpegRenderer implements VideoRenderer {
  readonly name = "ffmpeg" as const;
  /** `upscale`: the plate is enlarged before zoompan so its whole-pixel steps are finer (smoother slow moves). */
  constructor(private readonly o: { upscale?: number; crf?: number; preset?: string; timeoutMs?: number } = {}) {}

  async render(input: RenderInput, onProgress?: (share: number) => void): Promise<RenderResult> {
    const started = Date.now();
    const dir = await mkdtemp(join(tmpdir(), "cb-ffr-"));
    try {
      const { width: W, height: H, fps } = input;
      const up = this.o.upscale ?? 2;
      const args: string[] = [];
      const filters: string[] = [];
      let idx = 0;
      // scene clips
      const clipIdx: number[] = [];
      for (let i = 0; i < input.scenes.length; i++) {
        const s = input.scenes[i];
        const f = join(dir, `plate${i}.jpg`);
        await writeFile(f, s.plate);
        args.push("-i", f);
        clipIdx.push(idx++);
      }
      for (let i = 0; i < input.scenes.length; i++) {
        const s = input.scenes[i];
        // a cut is a one-frame fade, so the previous clip lasts one frame longer
        const nextCut = input.scenes[i + 1]?.transition === "cut";
        const out = nextCut ? 1 / fps : s.out;
        const frames = Math.max(1, Math.round((s.end + out - s.start) * fps));
        const [a, b] = s.move;
        const last = Math.max(1, frames - 1);
        // the shared curves (rules/video.ts ease): in-and-out, or fast then settling for the hook's push-in
        const e = s.curve === "out" ? `(1-pow(1-min(on/${last},1),3))` : `((1-cos(PI*min(on/${last},1)))/2)`;
        const lerp = (p: number, q: number) => `(${n6(p)}+(${n6(q - p)})*${e})`;
        const pw = Math.round(s.plateWidth * up / 2) * 2, ph = Math.round(s.plateHeight * up / 2) * 2;
        filters.push(
          `[${clipIdx[i]}:v]scale=${pw}:${ph}:flags=lanczos,zoompan=z='1/${lerp(a.s, b.s)}':x='${lerp(a.x, b.x)}*iw':y='${lerp(a.y, b.y)}*ih':d=${frames}:s=${W}x${H}:fps=${fps},setsar=1,format=yuv420p,trim=end_frame=${frames},setpts=PTS-STARTPTS,fps=${fps},settb=1/${fps}[c${i}]`,
        );
      }
      // join with transitions. (A8 re-test 3, CI) each clip says its constant frame rate (fps + settb): FFmpeg 7's xfade
      // refuses a clip from a single image whose rate is unknown ("current rate of 1/0 is invalid"), 6.1 guessed it
      let last = "c0";
      for (let i = 1; i < input.scenes.length; i++) {
        const s = input.scenes[i];
        const dur = s.transition === "cut" || s.enter <= 0 ? 1 / fps : s.enter;
        filters.push(`[${last}][c${i}]xfade=transition=${XFADE[s.transition] ?? "fade"}:duration=${n6(dur)}:offset=${n6(s.start)}[x${i}]`);
        last = `x${i}`;
      }
      // the words of each scene, then the logo
      for (let i = 0; i < input.scenes.length; i++) {
        const s = input.scenes[i];
        const png = await sceneOverlay({ width: W, height: H, zones: input.zones, text: s.text, sub: s.sub, price: s.price, textStyle: input.textStyle, subtitles: input.subtitles, brand: input.brand, layout: s.layout, words: input.words, ...(s.look ? { look: s.look } : {}), ...(s.tip ? { tip: s.tip } : {}), ...(s.size ? { size: s.size } : {}), style: input.look ?? null, ink: s.ink ?? null, headline: s.headline ?? null, latin: s.latin ?? false });
        const f = join(dir, `words${i}.png`);
        await writeFile(f, png);
        args.push("-loop", "1", "-framerate", String(fps), "-t", n6(input.seconds), "-i", f);
        // the hook's words are there from the first frame
        const a = i === 0 ? 0 : s.start + Math.min(0.2, s.enter + 0.04), b = i === input.scenes.length - 1 ? input.seconds : s.end;
        filters.push(`[${idx}:v]format=rgba,${i === 0 ? "" : `fade=t=in:st=${n6(a)}:d=0.22:alpha=1,`}fade=t=out:st=${n6(Math.max(a + 0.3, b - 0.15))}:d=0.15:alpha=1[w${i}]`);
        filters.push(`[${last}][w${i}]overlay=0:0:enable='between(t,${n6(a)},${n6(b)})'[o${i}]`);
        last = `o${i}`;
        idx++;
      }
      const logo = await logoOverlay({ width: W, height: H, zone: input.zones.logo, brand: input.brand });
      if (logo) {
        const f = join(dir, "logo.png");
        await writeFile(f, logo);
        args.push("-loop", "1", "-framerate", String(fps), "-t", n6(input.seconds), "-i", f);
        filters.push(`[${last}][${idx}:v]overlay=0:0[ol]`);
        last = "ol";
        idx++;
      }
      filters.push(`[${last}]format=yuv420p,trim=duration=${n6(input.seconds)}[vout]`);
      // music (already faded and ducked), else silence so every player gets an audio track
      if (input.music) {
        const f = join(dir, "music.m4a");
        await writeFile(f, input.music);
        args.push("-i", f);
      } else args.push("-f", "lavfi", "-t", n6(input.seconds), "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
      const audio = idx++;
      const outFile = join(dir, "out.mp4");
      const total = input.seconds;
      await runFfmpeg(
        [
          "-y",
          ...args,
          "-filter_complex", filters.join(";"),
          "-map", "[vout]", "-map", `${audio}:a`,
          "-c:v", "libx264", "-preset", this.o.preset ?? "veryfast", "-crf", String(this.o.crf ?? 20), "-pix_fmt", "yuv420p", "-r", String(fps),
          "-c:a", "aac", "-b:a", "160k", "-ar", "48000",
          "-t", n6(total), "-movflags", "+faststart",
          "-progress", "pipe:1", "-nostats",
          outFile,
        ],
        {
          timeoutMs: this.o.timeoutMs ?? 10 * 60_000,
          onStdoutLine: (l) => {
            const m = /^out_time_(?:us|ms)=(\d+)/.exec(l);
            if (m && onProgress) onProgress(Math.min(1, Number(m[1]) / 1e6 / Math.max(0.1, total)));
          },
        },
      );
      const mp4 = await readFile(outFile);
      onProgress?.(1);
      return { mp4, seconds: total, width: W, height: H, renderMs: Date.now() - started };
    } catch (e) {
      throw new RenderError(`The simple video maker failed: ${(e as Error).message}`, "ffmpeg", e);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
