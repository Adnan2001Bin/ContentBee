/* FFmpeg: where the binary is and how we run it. FFMPEG_PATH wins (the worker image installs ffmpeg with apt); in
   development the ffmpeg-static package's binary; else `ffmpeg` on the PATH. Used by the fallback renderer, the music
   preparation, frame extraction (the product check, covers) and probing. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

let resolved: string | null = null;

export function ffmpegPath(env: Record<string, string | undefined> = process.env): string {
  if (env.FFMPEG_PATH) return env.FFMPEG_PATH;
  if (resolved) return resolved;
  try {
    const req = createRequire(import.meta.url);
    const p = req("ffmpeg-static") as string | null;
    resolved = p || "ffmpeg";
  } catch {
    resolved = "ffmpeg";
  }
  return resolved;
}

export class FfmpegError extends Error {
  constructor(message: string, readonly stderr: string) {
    super(message);
    this.name = "FfmpegError";
  }
}

export type RunOptions = { input?: Buffer; onStderr?: (line: string) => void; onStdoutLine?: (line: string) => void; timeoutMs?: number; signal?: AbortSignal };

/** Runs ffmpeg with arguments; resolves with stdout (binary) and stderr text. Rejects on a non-zero exit. */
export function runFfmpeg(args: string[], o: RunOptions = {}): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), ["-hide_banner", "-nostdin", ...args], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [];
    let err = "";
    let lineBuf = "";
    const timer = o.timeoutMs ? setTimeout(() => child.kill("SIGKILL"), o.timeoutMs) : null;
    o.signal?.addEventListener("abort", () => child.kill("SIGKILL"), { once: true });
    child.stdout.on("data", (d: Buffer) => {
      if (o.onStdoutLine) {
        lineBuf += d.toString("utf8");
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() ?? "";
        for (const l of lines) o.onStdoutLine(l);
      } else out.push(d);
    });
    child.stderr.on("data", (d: Buffer) => {
      const t = d.toString("utf8");
      err += t;
      if (err.length > 200_000) err = err.slice(-100_000);
      o.onStderr?.(t);
    });
    child.on("error", (e) => {
      if (timer) clearTimeout(timer);
      reject(new FfmpegError(`FFmpeg couldn't start (${(e as Error).message}). Set FFMPEG_PATH.`, err));
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr: err });
      else reject(new FfmpegError(`FFmpeg failed (exit ${code}): ${lastLines(err)}`, err));
    });
    child.stdin.on("error", () => {});
    if (o.input) child.stdin.end(o.input);
    else child.stdin.end();
  });
}

const lastLines = (s: string) => s.trim().split(/\r?\n/).slice(-3).join(" | ").slice(0, 400);

/** Duration (seconds) and frame size of a media file, read from ffmpeg's own report. */
export async function probe(file: string): Promise<{ seconds: number; width: number; height: number; audio: boolean }> {
  let stderr = "";
  try {
    await runFfmpeg(["-i", file]);
  } catch (e) {
    // "-i" alone always exits with an error ("At least one output file must be specified"); the report is in stderr
    stderr = e instanceof FfmpegError ? e.stderr : "";
  }
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const v = /Stream #[^\n]*Video:[^\n]*?\b(\d{2,5})x(\d{2,5})\b/.exec(stderr);
  if (!d) throw new FfmpegError("Not a media file FFmpeg can read.", stderr);
  return { seconds: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]), width: v ? Number(v[1]) : 0, height: v ? Number(v[2]) : 0, audio: /Stream #[^\n]*Audio:/.test(stderr) };
}

/** Whether ffmpeg can be run here. */
export async function ffmpegAvailable(): Promise<boolean> {
  try {
    await runFfmpeg(["-version"], { timeoutMs: 15_000 });
    return true;
  } catch {
    return false;
  }
}
