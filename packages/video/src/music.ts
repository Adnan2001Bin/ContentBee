/* The music library (A8): local files chosen by mood. Testing: test-assets/music (free-licence tracks, git-ignored,
   tagged by `tracks.json` or by file name `<mood>-NN.mp3`); the production source is decided before launch. A track is
   prepared once per render: cut to the video's length, normalised to one loudness, faded in and out and ducked (−9 dB) under the scene words (the shared
   `musicGain` envelope, applied here sample by sample), and encoded as AAC, so both renderers play the same sound. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { isMood, musicGain, MUSIC_LOUDNESS, type MusicMood } from "@contentbee/shared/rules/video";
import { probe, runFfmpeg } from "./ffmpeg";

export type Track = { id: string; file: string; mood: MusicMood; title: string; seconds: number | null };

const RATE = 48000;

/** The tracks in a folder: from its tracks.json ([{file, mood, title}]) when there is one, else every `<mood>-*.mp3`.
 *  Files outside the folder and unknown moods are skipped. */
export function loadMusicLibrary(dir: string): Track[] {
  if (!dir || !existsSync(dir)) return [];
  const root = resolve(dir);
  const inside = (f: string) => {
    const p = resolve(root, f);
    const r = relative(root, p);
    return !r.startsWith("..") && !isAbsolute(r) ? p : null;
  };
  const out: Track[] = [];
  const index = join(root, "tracks.json");
  if (existsSync(index)) {
    let list: unknown;
    try {
      list = JSON.parse(readFileSync(index, "utf8"));
    } catch {
      list = [];
    }
    for (const t of Array.isArray(list) ? list : []) {
      const e = t as { file?: string; mood?: string; title?: string };
      const p = e.file ? inside(e.file) : null;
      if (!p || !existsSync(p) || !isMood(e.mood)) continue;
      out.push({ id: e.file!.replace(/\.[^.]+$/, ""), file: p, mood: e.mood, title: (e.title ?? e.file!).slice(0, 80), seconds: null });
    }
    return uniqueTitles(out);
  }
  for (const f of readdirSync(root)) {
    const m = /^([a-z]+)-(\d+)\.(mp3|m4a|wav|ogg)$/i.exec(f);
    if (!m || !isMood(m[1].toLowerCase())) continue;
    out.push({ id: f.replace(/\.[^.]+$/, ""), file: join(root, f), mood: m[1].toLowerCase() as MusicMood, title: `${m[1][0].toUpperCase()}${m[1].slice(1)} ${Number(m[2])}`, seconds: null });
  }
  return out;
}

/** The studio picks a track by its title: two tracks with the same title get "(2)", "(3)"… */
function uniqueTitles(tracks: Track[]): Track[] {
  const seen = new Map<string, number>();
  for (const t of tracks) {
    const n = (seen.get(t.title) ?? 0) + 1;
    seen.set(t.title, n);
    if (n > 1) t.title = `${t.title} (${n})`;
  }
  return tracks;
}

/** A track's length (read once). */
export async function trackSeconds(t: Track): Promise<number> {
  if (t.seconds == null) t.seconds = (await probe(t.file)).seconds;
  return t.seconds;
}

/** Applies the envelope to interleaved stereo float samples (in place). Exported for tests. */
export function applyEnvelope(samples: Float32Array, seconds: number, sceneStarts: number[], rate = RATE): Float32Array {
  const frames = Math.floor(samples.length / 2);
  for (let i = 0; i < frames; i++) {
    const g = musicGain(i / rate, seconds, sceneStarts);
    samples[2 * i] *= g;
    samples[2 * i + 1] *= g;
  }
  return samples;
}

/** The track cut to `seconds` (from `offset`), with the fades and ducking, as AAC in an MP4 container. */
export async function prepareMusic(file: string, seconds: number, sceneStarts: number[], offset = 0): Promise<Buffer> {
  // (A8 fix) every track at the same loudness first (EBU R128), so a quiet and a loud track sit alike under the words
  const L = MUSIC_LOUDNESS;
  const pcm = await runFfmpeg(["-ss", String(offset), "-i", file, "-t", String(seconds), "-af", `loudnorm=I=${L.i}:TP=${L.tp}:LRA=${L.lra}`, "-ac", "2", "-ar", String(RATE), "-f", "f32le", "pipe:1"]);
  const need = Math.round(seconds * RATE) * 2;
  // short tracks are padded with silence; the whole length always gets the envelope
  const buf = new Float32Array(need);
  const bytes = pcm.stdout.subarray(0, Math.floor(pcm.stdout.length / 4) * 4);
  const got = new Float32Array(new Uint8Array(bytes).buffer);
  buf.set(got.subarray(0, Math.min(need, got.length)));
  applyEnvelope(buf, seconds, sceneStarts);
  const raw = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  // MP4 needs a seekable output: a temporary file
  const dir = await mkdtemp(join(tmpdir(), "cb-music-"));
  try {
    const out = join(dir, "music.m4a");
    await runFfmpeg(["-y", "-f", "f32le", "-ar", String(RATE), "-ac", "2", "-i", "pipe:0", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out], { input: raw });
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
