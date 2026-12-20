/* (V1, own videos) The owner's uploaded video, read with FFmpeg: its length, frame size (turned upright when the phone
   stored a rotation), video and audio codecs, and a cover frame. This is not video making: the video itself is never
   changed (DECISIONS 2026-12-20). FFMPEG_PATH wins; in development the ffmpeg-static package's binary; else `ffmpeg`
   on the PATH (the worker image installs it). */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { THUMB_EDGE } from "@contentbee/shared/rules/media";
import { MediaRejected } from "./process";

let resolved: string | null = null;

/** The FFmpeg binary to run. */
export function ffmpegBinary(env: Record<string, string | undefined> = process.env): string {
  if (env.FFMPEG_PATH) return env.FFMPEG_PATH;
  if (resolved) return resolved;
  try {
    resolved = (createRequire(import.meta.url)("ffmpeg-static") as string | null) || "ffmpeg";
  } catch {
    resolved = "ffmpeg";
  }
  return resolved;
}

function run(args: string[], timeoutMs = 60_000): Promise<{ code: number | null; stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBinary(), ["-hide_banner", "-nostdin", ...args], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [];
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => {
      err += d.toString("utf8");
      if (err.length > 200_000) err = err.slice(-100_000);
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`FFmpeg couldn't start (${e.message}). Set FFMPEG_PATH.`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out), stderr: err });
    });
  });
}

export type VideoInfo = {
  seconds: number;
  /** Upright size (a rotation the phone stored is applied). */
  width: number;
  height: number;
  /** FFmpeg's codec names: "h264", "hevc", "vp9", "av1"… */
  videoCodec: string;
  audioCodec: string | null;
  rotation: number;
};

/** Reads FFmpeg's report of a file (`ffmpeg -i`, which always ends with "an output file must be specified"). */
export function parseReport(stderr: string): VideoInfo | null {
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const v = /Stream #[^\n]*?Video:\s*([a-z0-9_]+)[^\n]*?\b(\d{2,5})x(\d{2,5})\b/i.exec(stderr);
  if (!d || !v) return null;
  const a = /Stream #[^\n]*?Audio:\s*([a-z0-9_]+)/i.exec(stderr);
  const rot = /rotation of (-?\d+(?:\.\d+)?) degrees/i.exec(stderr) ?? /rotate\s*:\s*(-?\d+)/i.exec(stderr);
  const rotation = rot ? ((Math.round(Number(rot[1])) % 360) + 360) % 360 : 0;
  const w = Number(v[2]);
  const h = Number(v[3]);
  const turned = rotation === 90 || rotation === 270;
  return {
    seconds: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]),
    width: turned ? h : w,
    height: turned ? w : h,
    videoCodec: v[1].toLowerCase(),
    audioCodec: a ? a[1].toLowerCase() : null,
    rotation,
  };
}

/** Probes an uploaded video and takes its cover (a frame early in the video, as a small WebP like photo thumbnails).
 *  Refuses (MediaRejected) a file FFmpeg can't read as a video. */
export async function readOwnVideo(body: Buffer): Promise<{ info: VideoInfo; cover: { body: Buffer; mime: string; width: number; height: number } }> {
  const dir = await mkdtemp(join(tmpdir(), "cb-video-"));
  const file = join(dir, "in");
  try {
    await writeFile(file, body);
    const report = await run(["-i", file], 60_000);
    const info = parseReport(report.stderr);
    if (!info || !(info.seconds > 0)) throw new MediaRejected("We couldn't read this video. Save it as an MP4 and upload it again.");
    // the cover: one second in (the very first frame is often black), or the first frame of a short clip
    const at = info.seconds > 2 ? 1 : 0;
    const frame = await run(["-ss", String(at), "-i", file, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"], 60_000);
    if (frame.code !== 0 || !frame.stdout.length) throw new MediaRejected("We couldn't read this video. Save it as an MP4 and upload it again.");
    const img = sharp(frame.stdout).resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 });
    const { data, info: o } = await img.toBuffer({ resolveWithObject: true });
    return { info, cover: { body: data, mime: "image/webp", width: o.width, height: o.height } };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** A tiny test video made with FFmpeg (tests only; never committed as a big file): a colour clip with a tone. */
export async function makeTestVideo(o: { seconds: number; width: number; height: number; format?: "mp4" | "mov" | "webm"; codec?: "h264" | "vp9" | "mpeg4" }): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "cb-testvid-"));
  const fmt = o.format ?? "mp4";
  const out = join(dir, `t.${fmt}`);
  try {
    const codec = o.codec ?? (fmt === "webm" ? "vp9" : "h264");
    const v = codec === "h264" ? ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"] : codec === "vp9" ? ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-b:v", "50k"] : ["-c:v", "mpeg4"];
    const a = fmt === "webm" ? ["-c:a", "libopus"] : ["-c:a", "aac"];
    const r = await run(["-f", "lavfi", "-i", `testsrc=size=${o.width}x${o.height}:rate=10:duration=${o.seconds}`, "-f", "lavfi", "-i", `sine=frequency=440:duration=${o.seconds}`, ...v, ...a, "-shortest", "-y", out], 120_000);
    if (r.code !== 0) throw new Error(`FFmpeg couldn't make the test video: ${r.stderr.slice(-300)}`);
    const { readFile } = await import("node:fs/promises");
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
