/* The Remotion renderer (primary, specs/ai/providers.md §4 A): our React templates rendered by headless Chrome on the
   worker with @remotion/renderer. The template bundle is made once (REMOTION_BUNDLE_DIR in the worker image, made at
   build time; otherwise bundled on first use and kept for the process). Plates, the logo and the music are served to
   the browser for the render only, from a local server on 127.0.0.1 with a random path. Licence: free for a company
   of up to 3 people (owner, 2026-12-17); re-check before B12. */
import { randomBytes } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { frameOf } from "@contentbee/shared/rules/video";
import type { ReelProps } from "./remotion/props";
import { RenderError, type RenderInput, type RenderResult, type VideoRenderer } from "./types";

export type RemotionOptions = {
  /** A bundle made beforehand (the worker image); else bundled on first use. */
  bundleDir?: string;
  /** Frames rendered at once (Chrome tabs). Keep low on small machines. */
  concurrency?: number;
  /** A Chrome to use instead of Remotion's own headless shell. */
  browserExecutable?: string;
  crf?: number;
  timeoutMs?: number;
};

let bundling: Promise<string> | null = null;

/** The template bundle (made once per process). */
export function remotionBundle(dir?: string): Promise<string> {
  if (dir) {
    if (!existsSync(join(dir, "index.html"))) return Promise.reject(new RenderError(`No Remotion bundle in ${dir} (REMOTION_BUNDLE_DIR).`, "remotion"));
    return Promise.resolve(dir);
  }
  if (!bundling) {
    bundling = (async () => {
      const here = dirname(fileURLToPath(import.meta.url));
      const entryPoint = resolve(here, "remotion", "index.ts");
      if (!existsSync(entryPoint)) throw new RenderError("The Remotion templates aren't here: set REMOTION_BUNDLE_DIR to a bundle made at build time.", "remotion");
      const { bundle } = await import("@remotion/bundler");
      return bundle({ entryPoint, onProgress: () => {} });
    })();
    bundling.catch(() => {
      bundling = null;
    });
  }
  return bundling;
}

/** Serves the files of one folder under a random path on 127.0.0.1 (only while a render runs). */
async function assetServer(dir: string): Promise<{ url: (name: string) => string; close: () => Promise<void> }> {
  const token = randomBytes(12).toString("hex");
  const types: Record<string, string> = { jpg: "image/jpeg", png: "image/png", m4a: "audio/mp4" };
  const server: Server = createServer((req, res) => {
    const m = new RegExp(`^/${token}/([\\w.-]+)$`).exec((req.url ?? "").split("?")[0]);
    const file = m ? join(dir, basename(m[1])) : null;
    if (!file || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    void stat(file).then((st) => {
      res.writeHead(200, { "content-type": types[file.split(".").pop() ?? ""] ?? "application/octet-stream", "content-length": st.size, "access-control-allow-origin": "*" });
      createReadStream(file).pipe(res);
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  return { url: (name) => `http://127.0.0.1:${port}/${token}/${name}`, close: () => new Promise((ok) => server.close(() => ok())) };
}

let browserReady: Promise<void> | null = null;

export class RemotionRenderer implements VideoRenderer {
  readonly name = "remotion" as const;
  constructor(private readonly o: RemotionOptions = {}) {}

  /** Makes sure the bundle and a browser are there (the first call downloads Chrome Headless Shell when none is set). */
  async warm(): Promise<void> {
    await remotionBundle(this.o.bundleDir);
    if (!this.o.browserExecutable) {
      if (!browserReady) {
        browserReady = import("@remotion/renderer").then(async (r) => {
          await r.ensureBrowser();
        });
        browserReady.catch(() => {
          browserReady = null;
        });
      }
      await browserReady;
    }
  }

  async render(input: RenderInput, onProgress?: (share: number) => void): Promise<RenderResult> {
    const started = Date.now();
    const dir = await mkdtemp(join(tmpdir(), "cb-rmr-"));
    let server: Awaited<ReturnType<typeof assetServer>> | null = null;
    try {
      await this.warm();
      const serveUrl = await remotionBundle(this.o.bundleDir);
      server = await assetServer(dir);
      const fps = input.fps;
      const scenes: ReelProps["scenes"] = [];
      for (let i = 0; i < input.scenes.length; i++) {
        const s = input.scenes[i];
        await writeFile(join(dir, `plate${i}.jpg`), s.plate);
        if (s.layers) {
          await writeFile(join(dir, `back${i}.jpg`), s.layers.back);
          await writeFile(join(dir, `front${i}.png`), s.layers.front);
        }
        const from = frameOf(s.start, fps);
        const next = input.scenes[i + 1];
        scenes.push({
          plate: server.url(`plate${i}.jpg`),
          ...(s.layers ? { back: server.url(`back${i}.jpg`), front: server.url(`front${i}.png`), backMove: s.layers.backMove } : {}),
          curve: s.curve,
          layout: s.layout,
          first: i === 0,
          ...(s.look ? { look: s.look } : {}),
          plateWidth: s.plateWidth,
          plateHeight: s.plateHeight,
          from,
          frames: Math.max(1, frameOf(s.end + s.out, fps) - from),
          own: Math.max(1, (next ? frameOf(next.start, fps) : frameOf(input.seconds, fps)) - from),
          enter: frameOf(s.enter, fps),
          transition: s.transition,
          move: s.move,
          text: s.text,
          sub: s.sub,
          price: s.price,
          ...(s.tip ? { tip: s.tip } : {}),
          ...(s.size ? { size: s.size } : {}),
        });
      }
      let logo: string | null = null;
      if (input.brand.logo && input.brand.showLogo) {
        await writeFile(join(dir, "logo.png"), input.brand.logo);
        logo = server.url("logo.png");
      }
      let music: string | null = null;
      if (input.music) {
        await writeFile(join(dir, "music.m4a"), input.music);
        music = server.url("music.m4a");
      }
      const props: ReelProps = {
        width: input.width,
        height: input.height,
        fps,
        frames: frameOf(input.seconds, fps),
        scenes,
        brand: { name: input.brand.name, initials: input.brand.initials, colors: input.brand.colors, logo, showLogo: input.brand.showLogo, displayFont: input.brand.displayFont, textFont: input.brand.textFont, rtl: input.brand.rtl },
        textStyle: input.textStyle,
        subtitles: input.subtitles,
        template: input.template,
        words: input.words,
        music,
        zones: input.zones,
      };
      const { renderMedia, selectComposition } = await import("@remotion/renderer");
      const inputProps = props as unknown as Record<string, unknown>;
      const common = { serveUrl, inputProps, logLevel: "error" as const, timeoutInMilliseconds: this.o.timeoutMs ?? 60_000, ...(this.o.browserExecutable ? { browserExecutable: this.o.browserExecutable } : {}) };
      const composition = await selectComposition({ ...common, id: "Reel" });
      const out = join(dir, "out.mp4");
      await renderMedia({
        ...common,
        composition,
        codec: "h264",
        audioCodec: "aac",
        pixelFormat: "yuv420p",
        audioBitrate: "160k",
        crf: this.o.crf ?? 20,
        outputLocation: out,
        concurrency: Math.max(1, this.o.concurrency ?? 1),
        onProgress: ({ progress }) => onProgress?.(progress),
      });
      const mp4 = await readFile(out);
      return { mp4, seconds: input.seconds, width: input.width, height: input.height, renderMs: Date.now() - started };
    } catch (e) {
      throw e instanceof RenderError ? e : new RenderError(`The video maker failed: ${(e as Error).message}`, "remotion", e);
    } finally {
      await server?.close().catch(() => {});
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
