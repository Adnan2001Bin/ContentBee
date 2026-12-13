/* A stateful stand-in for Meta's Graph API that replays the recorded bodies in fixtures/meta (no network). It keeps
   what was "posted" (Page posts, photos, videos, stories, Instagram containers and media) so findExisting and the
   container flow behave as on Meta, checks every token's appsecret_proof, and fails on demand. */
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Fetch } from "../meta/graph";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../../fixtures/meta");
export const fixture = <T = Record<string, unknown>>(name: string): T => JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")) as T;

export const FAKE_APP = { appId: "100000000000000", appSecret: "test-app-secret-not-real" };
export const FAKE_IDS = { user: "10000000000000001", page: "200000000000001", pageToken: "PAGE-TOKEN-1", ig: "17841400000000001", expiredToken: "EXPIRED-PAGE-TOKEN" };

type Call = { method: string; host: string; path: string; params: Record<string, string>; headers: Record<string, string> };
type Reply = { status: number; body: unknown; headers?: Record<string, string> };
type Failure = { method?: string; path: RegExp; reply: Reply; times?: number };

type FbPost = { id: string; message: string; created_time: string; permalink_url: string };
type Video = { id: string; kind: "video" | "reel" | "story"; description: string; uploaded: boolean; finished: boolean; polls: number; created_time: string };
type ContainerState = "IN_PROGRESS" | "FINISHED" | "ERROR" | "EXPIRED" | "PUBLISHED";
type Container = { id: string; status: ContainerState; polls: number; caption: string; mediaType: string; mediaId?: string };

export function fakeGraph(opts: { containerPolls?: number; videoPolls?: number } = {}) {
  const calls: Call[] = [];
  const failures: Failure[] = [];
  const posts: FbPost[] = [];
  const unpublishedPhotos = new Set<string>();
  const videos = new Map<string, Video>();
  const stories: { post_id: string; creation_time: string }[] = [];
  const containers = new Map<string, Container>();
  const igMedia: { id: string; caption: string; timestamp: string; permalink: string }[] = [];
  const igStories: typeof igMedia = [];
  const declined = new Set<string>();
  const invalidTokens = new Set<string>([FAKE_IDS.expiredToken]);
  let quotaUsage = 2;
  let seq = 1000;
  const id = () => String(++seq);
  const now = () => new Date().toISOString();
  const ok = (body: unknown, headers?: Record<string, string>): Reply => ({ status: 200, body, headers });
  const err = (name: string, status = 400, headers?: Record<string, string>): Reply => ({ status, body: fixture(name), headers });

  function route(c: Call): Reply {
    const p = c.params;
    const parts = c.path.split("/").filter(Boolean); // ["v27.0", ...]
    const [, a, b] = parts;
    const token = p.access_token ?? c.headers.authorization?.replace(/^OAuth /, "");
    if (token && invalidTokens.has(token) && a !== "debug_token") return err("error_token_expired");

    if (c.host === "rupload.facebook.com") {
      const v = videos.get(parts[2]);
      if (!v || !c.headers.file_url) return err("error_transient", 400);
      v.uploaded = true;
      return ok({ success: true });
    }
    if (a === "oauth" && b === "access_token") {
      if (p.client_secret !== FAKE_APP.appSecret) return { status: 400, body: { error: { message: "Error validating client secret.", type: "OAuthException", code: 1 } } };
      if (p.grant_type === "fb_exchange_token") return ok(fixture("oauth_long"));
      if (p.code === "bad-code") return { status: 400, body: { error: { message: "This authorization code has been used.", type: "OAuthException", code: 100, error_subcode: 36009 } } };
      return ok(fixture("oauth_short"));
    }
    if (a === "me" && b === "permissions") {
      const f = fixture<{ data: { permission: string; status: string }[] }>("me_permissions");
      return ok({ data: f.data.map((x) => (declined.has(x.permission) ? { ...x, status: "declined" } : x)) });
    }
    if (a === "me" && b === "accounts") return ok(fixture("me_accounts"));
    if (a === "me") return ok(fixture("me"));
    if (a === "debug_token") return ok(fixture(invalidTokens.has(p.input_token) ? "debug_token_invalid" : "debug_token_page"));

    /* ---- Facebook Page ---- */
    if (a === FAKE_IDS.page && c.method === "POST") {
      if (b === "feed") {
        const pid = `${FAKE_IDS.page}_${id()}`;
        for (const [k, v] of Object.entries(p)) if (k.startsWith("attached_media[")) unpublishedPhotos.delete(JSON.parse(v).media_fbid);
        posts.push({ id: pid, message: p.message ?? "", created_time: now(), permalink_url: `https://www.facebook.com/${pid}` });
        return ok({ id: pid });
      }
      if (b === "photos") {
        const photo = id();
        if (p.published === "false") {
          unpublishedPhotos.add(photo);
          return ok({ id: photo });
        }
        const pid = `${FAKE_IDS.page}_${id()}`;
        posts.push({ id: pid, message: p.caption ?? "", created_time: now(), permalink_url: `https://www.facebook.com/${pid}` });
        return ok({ id: photo, post_id: pid });
      }
      if (b === "videos") {
        const v = id();
        videos.set(v, { id: v, kind: "video", description: p.description ?? "", uploaded: true, finished: true, polls: 0, created_time: now() });
        return ok({ id: v });
      }
      if (b === "video_reels" || b === "video_stories") {
        if (p.upload_phase === "start") {
          const v = id();
          videos.set(v, { id: v, kind: b === "video_reels" ? "reel" : "story", description: "", uploaded: false, finished: false, polls: 0, created_time: now() });
          return ok({ video_id: v, upload_url: `https://rupload.facebook.com/video-upload/v27.0/${v}` });
        }
        const v = videos.get(p.video_id);
        if (!v || !v.uploaded) return { status: 400, body: { error: { message: "Invalid video id", type: "OAuthException", code: 100 } } };
        v.finished = true;
        v.description = p.description ?? "";
        if (v.kind === "story") {
          const post_id = id();
          stories.push({ post_id, creation_time: now() });
          return ok({ success: true, post_id });
        }
        return ok({ success: true });
      }
      if (b === "photo_stories") {
        if (!unpublishedPhotos.delete(p.photo_id)) return { status: 400, body: { error: { message: "Invalid photo id", type: "OAuthException", code: 100 } } };
        const post_id = id();
        stories.push({ post_id, creation_time: now() });
        return ok({ success: true, post_id });
      }
    }
    if (a === FAKE_IDS.page && c.method === "GET") {
      const since = Number(p.since ?? 0) * 1000;
      if (b === "posts") return ok({ data: posts.filter((x) => Date.parse(x.created_time) >= since).reverse() });
      if (b === "videos") return ok({ data: [...videos.values()].filter((v) => v.kind === "video" && Date.parse(v.created_time) >= since).map((v) => ({ id: v.id, description: v.description, created_time: v.created_time })) });
      if (b === "stories") return ok({ data: stories.filter((x) => Date.parse(x.creation_time) >= since) });
    }
    /* ---- one object by id ---- */
    if (c.method === "GET" && a && !b) {
      const fields = p.fields ?? "";
      const v = videos.get(a);
      if (v && fields.includes("status")) {
        v.polls++;
        const ready = v.polls > (opts.videoPolls ?? 1);
        return ok({
          id: v.id,
          status: {
            video_status: !v.uploaded ? "uploading" : !v.finished ? "upload_complete" : ready ? "ready" : "processing",
            uploading_phase: { status: v.uploaded ? "complete" : "in_progress" },
            processing_phase: { status: v.finished && ready ? "complete" : "not_started" },
            publishing_phase: { status: v.finished ? (ready ? "complete" : "in_progress") : "not_started" },
          },
        });
      }
      const ct = containers.get(a);
      if (ct && fields.includes("status_code")) {
        ct.polls++;
        if (ct.status === "IN_PROGRESS" && ct.polls > (opts.containerPolls ?? 1)) ct.status = "FINISHED";
        return ok({ id: ct.id, status_code: ct.status, ...(ct.status === "ERROR" ? { status: "Error: Media download has failed." } : {}) });
      }
      if (fields.includes("permalink_url")) return ok({ id: a, permalink_url: `https://www.facebook.com/${a}` });
      if (fields.includes("permalink")) return ok({ id: a, permalink: `https://www.instagram.com/p/${a}/` });
      if (fields.includes("reactions")) return ok({ ...fixture<Record<string, unknown>>("fb_post_counts"), id: a });
      if (fields.includes("like_count")) return ok({ id: a, like_count: 40, comments_count: 3 });
    }
    if (c.method === "GET" && b === "insights") return ok(fixture(p.metric?.startsWith("post_") ? "fb_post_insights" : "ig_media_insights"));

    /* ---- Instagram ---- */
    if (a === FAKE_IDS.ig) {
      if (c.method === "POST" && b === "media") {
        if (p.children) for (const child of p.children.split(",")) if (!containers.has(child)) return { status: 400, body: { error: { message: "Invalid children", type: "OAuthException", code: 100 } } };
        const cid = id();
        const isVideo = !!p.video_url;
        containers.set(cid, { id: cid, status: isVideo || p.media_type === "CAROUSEL" ? "IN_PROGRESS" : "FINISHED", polls: 0, caption: p.caption ?? "", mediaType: p.media_type ?? "IMAGE" });
        return ok({ id: cid });
      }
      if (c.method === "POST" && b === "media_publish") {
        const ct = containers.get(p.creation_id);
        if (!ct || ct.status === "EXPIRED") return err("error_ig_not_ready");
        if (ct.status !== "FINISHED") return err("error_ig_not_ready");
        if (quotaUsage >= 50) return err("error_ig_daily_limit");
        const mid = id();
        ct.status = "PUBLISHED";
        ct.mediaId = mid;
        quotaUsage++;
        (ct.mediaType === "STORIES" ? igStories : igMedia).unshift({ id: mid, caption: ct.caption, timestamp: now(), permalink: ct.mediaType === "STORIES" ? `https://www.instagram.com/stories/fashionstore.test/${mid}/` : `https://www.instagram.com/p/${mid}/` });
        return ok({ id: mid });
      }
      if (c.method === "GET" && b === "media") return ok({ data: igMedia.slice(0, Number(p.limit ?? 25)) });
      if (c.method === "GET" && b === "stories") return ok({ data: igStories.slice(0, Number(p.limit ?? 25)) });
      if (c.method === "GET" && b === "content_publishing_limit") {
        const f = fixture<{ data: { quota_usage: number; config: object }[] }>("content_publishing_limit");
        return ok({ data: [{ ...f.data[0], quota_usage: quotaUsage }] });
      }
    }
    return { status: 400, body: { error: { message: `fake graph: no route for ${c.method} ${c.path}`, type: "GraphMethodException", code: 100 } } };
  }

  const doFetch: Fetch = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method ?? "GET";
    const params: Record<string, string> = Object.fromEntries(u.searchParams);
    if (init.body) for (const [k, v] of new URLSearchParams(init.body)) params[k] = v;
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const call: Call = { method, host: u.host, path: u.pathname, params, headers };
    calls.push(call);
    let reply: Reply;
    const f = failures.find((x) => (!x.method || x.method === method) && x.path.test(u.pathname));
    if (f) {
      reply = f.reply;
      if (--f.times! <= 0) failures.splice(failures.indexOf(f), 1);
    } else if (params.access_token && params.appsecret_proof !== createHmac("sha256", FAKE_APP.appSecret).update(params.access_token).digest("hex")) {
      reply = { status: 400, body: { error: { message: "Invalid appsecret_proof provided in the API argument", type: "GraphMethodException", code: 100 } } };
    } else reply = route(call);
    const h = Object.fromEntries(Object.entries(reply.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return { ok: reply.status < 400, status: reply.status, headers: { get: (n: string) => h[n.toLowerCase()] ?? null }, text: async () => JSON.stringify(reply.body) };
  };

  return {
    fetch: doFetch,
    calls,
    posts,
    containers,
    igMedia,
    stories,
    /** The next matching call answers with this recorded error (once by default). */
    failNext(path: RegExp, name: string, o: { method?: string; status?: number; headers?: Record<string, string>; times?: number } = {}) {
      failures.push({ path, method: o.method, reply: { status: o.status ?? 400, body: fixture(name), headers: o.headers }, times: o.times ?? 1 });
    },
    /** The person unticks a permission on the login page. */
    decline: (permission: string) => declined.add(permission),
    invalidate: (token: string) => invalidTokens.add(token),
    setQuotaUsage: (n: number) => (quotaUsage = n),
    setContainer: (cid: string, status: ContainerState) => {
      const ct = containers.get(cid);
      if (ct) ct.status = status;
    },
    /** Calls that created something public (to prove "never twice"). */
    published: () => posts.length + igMedia.length + igStories.length + stories.length + [...videos.values()].filter((v) => v.finished && v.kind !== "story").length,
  };
}
export type FakeGraph = ReturnType<typeof fakeGraph>;
