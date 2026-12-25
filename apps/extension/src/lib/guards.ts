/* Checks on every job before anything runs: only known kinds (the protocol's schema), only the platforms' own URLs,
   only formats a driver supports, not expired. A refused job never opens a tab. */
import { BROWSER_FORMATS, isPlatformUrl, type BrowserPlatform, type ErrorCode, type Job } from "@contentbee/shared/rules/browser-protocol";
import { canRun } from "../drivers/plan";

export type Refusal = { code: ErrorCode; message: string };

/** The most files one post takes, where the platform's own window has a limit (the server checks the manifest's; this
 *  is the last look before a page opens). */
const MAX_FILES: Partial<Record<BrowserPlatform, { n: number; message: string }>> = {
  instagram: { n: 10, message: "Instagram takes at most 10 photos or videos in one post." },
  linkedin: { n: 20, message: "LinkedIn takes at most 20 photos in one post." },
};

export function refuseJob(job: Job, now: number): Refusal | null {
  if (Date.parse(job.expiresAt) <= now) return { code: "expired", message: "This job expired before the browser could run it." };
  const b = job.body;
  if (b.kind === "publish") {
    if (!BROWSER_FORMATS[b.platform].includes(b.format)) return { code: "unsupported_format", message: `This kind of post (${b.format}) can't be posted from the browser yet.` };
    if (b.format !== "text" && b.mode === "post" && b.media.length === 0) return { code: "media_unsupported", message: "This post has no photo or video to attach." };
    const most = MAX_FILES[b.platform];
    if (most && b.media.length > most.n) return { code: "media_unsupported", message: most.message };
    if (b.platform === "linkedin" && b.media.length > 1 && b.media.some((m) => m.kind === "video")) return { code: "media_unsupported", message: "A LinkedIn post takes one video, without photos." };
    if (b.format === "reel" && b.media.some((m) => m.kind !== "video")) return { code: "media_unsupported", message: "A Reel needs a video." };
  }
  if (!canRun(b)) return { code: "internal", message: "This extension can't read that on this platform." };
  if (b.kind === "readMetrics" && !isPlatformUrl(b.url, b.platform)) return { code: "internal", message: "The post link isn't on the platform's own site." };
  // (R4) comments and replies only on the platform's own pages (the workspace's own posts)
  if (b.kind === "readComments" && b.posts.some((p) => !isPlatformUrl(p.url, b.platform))) return { code: "internal", message: "A post link isn't on the platform's own site." };
  if (b.kind === "postReply" && !isPlatformUrl(b.url, b.platform)) return { code: "internal", message: "The post link isn't on the platform's own site." };
  if (b.kind === "postReply" && (/[\r\n]/.test(b.reply) || !b.reply.trim())) return { code: "internal", message: "The reply must be one line." };
  return null;
}

/** The URL a step may open: only the job's platform's hosts. */
export function assertPlatformUrl(url: string, platform: BrowserPlatform): string {
  if (!isPlatformUrl(url, platform)) throw new Error(`refused URL ${url}`);
  return url;
}
