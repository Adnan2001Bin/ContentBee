/* The Facebook Pages plug-in (Pages API, Graph v27.0, checked 2026-12-13; specs/platforms/plugin-contract.md).
   Formats and their calls:
     text      POST /{page}/feed {message}
     image     POST /{page}/photos {url, caption}                       → {id, post_id}
     carousel  Upload: POST /{page}/photos {url, published:false} per photo; Publish: POST /{page}/feed {message, attached_media[i]}
     video     POST /{page}/videos {file_url, description}              → {id}; Confirm polls GET /{video}?fields=status
     reel      Upload: /{page}/video_reels start → rupload (file_url); Processing: upload phase complete;
               Publish: /{page}/video_reels finish (video_state=PUBLISHED); Confirm polls the video status
     story     image: Upload an unpublished photo, Publish POST /{page}/photo_stories {photo_id}
               video: Upload /{page}/video_stories start → rupload, Publish /{page}/video_stories finish
   Facebook has no idempotency key, so after a crash `findExisting` looks for the post we made (jobs.md §4.3). */
import { validateAgainstManifest } from "@contentbee/shared/platforms/validate";
import type { AccountMetrics, ConnectedAccount, PlatformAdapter, PlatformManifest, PlatformPost, PostMetrics, PreparedMedia, PublishContext, PublishResult } from "@contentbee/shared/platforms/types";
import { failureFrom } from "./errors";
import type { Graph } from "./graph";
import { connectUrl, finishLogin, tokenStatus, type MetaLoginConfig } from "./login";
import { needUrls, sinceSeconds, tokenOf } from "./shared";

type VideoStatus = {
  status?: {
    video_status?: string;
    uploading_phase?: { status?: string };
    processing_phase?: { status?: string; error?: { message?: string } };
    publishing_phase?: { status?: string; publish_status?: string };
  };
};

const done = (s?: string) => s === "complete" || s === "completed";

export function createFacebookAdapter(graph: Graph, login: MetaLoginConfig, manifest: PlatformManifest): PlatformAdapter {
  const name = manifest.name;
  const page = (a: ConnectedAccount) => a.id;
  const postUrl = (id: string) => `https://www.facebook.com/${id}`;
  const isVideo = (p: PlatformPost) => p.media[0]?.kind === "video";

  async function permalink(id: string, token: string, fallback: string) {
    return graph
      .get<{ permalink_url?: string }>(id, { fields: "permalink_url" }, token)
      .then((r) => r.permalink_url || fallback)
      .catch(() => fallback);
  }

  /** Starts a video upload session (Reels or video stories) and hands Meta the file's public link to pull. */
  async function videoSession(edge: "video_reels" | "video_stories", a: ConnectedAccount, fileUrl: string): Promise<string> {
    const token = tokenOf(a);
    const start = await graph.post<{ video_id: string }>(`${page(a)}/${edge}`, { upload_phase: "start" }, token);
    await graph.uploadFromUrl<{ success: boolean }>(start.video_id, fileUrl, token);
    return start.video_id;
  }

  return {
    manifest,
    async connect() {
      return connectUrl(graph, login, manifest);
    },
    async handleCallback(code) {
      const { userId, pages } = await finishLogin(graph, login, manifest, code);
      return pages
        .filter((p) => !p.tasks || p.tasks.includes("CREATE_CONTENT"))
        .map((p) => ({
          id: p.id,
          platform: manifest.id,
          name: p.name,
          handle: p.username ? `@${p.username}` : "",
          accountType: "page" as const,
          followers: p.followers_count ?? p.fan_count ?? 0,
          token: { state: "ok" as const, expiresAt: null },
          secret: { access: p.access_token },
          ownerId: userId,
        }));
    },
    async refresh(account) {
      return tokenStatus(graph, account.secret?.access);
    },
    async disconnect() {
      /* Meta can only take back the whole app from the person (DELETE /{user}/permissions), which would also end the
         Instagram connection made with the same login. Disconnecting forgets our tokens; the owner can remove the app
         in their Facebook settings (the accounts page says so). */
    },
    validate(post) {
      return validateAgainstManifest(manifest, post);
    },
    async prepareMedia(post): Promise<PreparedMedia> {
      return { postId: post.id, items: needUrls(post) };
    },

    async upload(post, prepared, account) {
      try {
        const token = tokenOf(account);
        if (post.format === "carousel" || (post.format === "story" && !isVideo(post))) {
          const parts: string[] = [];
          for (const m of prepared.items) {
            const r = await graph.post<{ id: string }>(`${page(account)}/photos`, { url: m.url, published: false }, token);
            parts.push(r.id);
          }
          return { ok: true, upload: { ref: parts[0], parts } };
        }
        if (post.format === "reel") return { ok: true, upload: { ref: await videoSession("video_reels", account, prepared.items[0].url) } };
        if (post.format === "story") return { ok: true, upload: { ref: await videoSession("video_stories", account, prepared.items[0].url) } };
        return { ok: true, upload: { ref: "" } }; // one-call formats: nothing to upload first
      } catch (err) {
        return failureFrom(name, err);
      }
    },

    async uploadStatus(upload, account) {
      if (!upload.ref || upload.parts) return { state: "ready" };
      const r = await graph.get<VideoStatus>(upload.ref, { fields: "status" }, tokenOf(account));
      const st = r.status;
      if (st?.video_status === "error" || st?.video_status === "upload_failed" || st?.uploading_phase?.status === "error") {
        return { state: "failed", reason: `${name} couldn't take the video${st?.processing_phase?.error?.message ? `: ${st.processing_phase.error.message}` : ""}. Nothing was posted.`, code: "video_failed" };
      }
      if (st?.video_status === "expired") return { state: "expired", reason: `${name} let the upload expire. Nothing was posted.` };
      return done(st?.uploading_phase?.status) || st?.video_status === "upload_complete" || st?.video_status === "processing" || st?.video_status === "ready" ? { state: "ready" } : { state: "processing" };
    },

    async publish(post, account, _jobKey, ctx: PublishContext = {}): Promise<PublishResult> {
      try {
        const token = tokenOf(account);
        const items = ctx.prepared?.items ?? needUrls(post);
        switch (post.format) {
          case "text": {
            const r = await graph.post<{ id: string }>(`${page(account)}/feed`, { message: post.caption }, token);
            return { ok: true, publishId: r.id, url: await permalink(r.id, token, postUrl(r.id)), idempotent: false };
          }
          case "image": {
            const r = await graph.post<{ id: string; post_id?: string }>(`${page(account)}/photos`, { url: items[0].url, caption: post.caption }, token);
            const id = r.post_id ?? r.id;
            return { ok: true, publishId: id, url: await permalink(id, token, postUrl(id)), idempotent: false };
          }
          case "carousel": {
            const parts = ctx.upload?.parts ?? [];
            const attached = Object.fromEntries(parts.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })]));
            const r = await graph.post<{ id: string }>(`${page(account)}/feed`, { message: post.caption, ...attached }, token);
            return { ok: true, publishId: r.id, url: await permalink(r.id, token, postUrl(r.id)), idempotent: false };
          }
          case "video": {
            const r = await graph.post<{ id: string }>(`${page(account)}/videos`, { file_url: items[0].url, description: post.caption }, token);
            return { ok: true, publishId: r.id, url: `https://www.facebook.com/${page(account)}/videos/${r.id}`, idempotent: false };
          }
          case "reel": {
            const videoId = ctx.upload?.ref ?? "";
            await graph.post<{ success: boolean }>(`${page(account)}/video_reels`, { upload_phase: "finish", video_id: videoId, video_state: "PUBLISHED", description: post.caption }, token);
            return { ok: true, publishId: videoId, url: `https://www.facebook.com/reel/${videoId}`, idempotent: false };
          }
          case "story": {
            const r = isVideo(post)
              ? await graph.post<{ success: boolean; post_id?: string }>(`${page(account)}/video_stories`, { upload_phase: "finish", video_id: ctx.upload?.ref ?? "" }, token)
              : await graph.post<{ success: boolean; post_id?: string }>(`${page(account)}/photo_stories`, { photo_id: ctx.upload?.ref ?? "" }, token);
            const id = r.post_id ?? ctx.upload?.ref ?? "";
            return { ok: true, publishId: id, url: postUrl(id), idempotent: false };
          }
        }
      } catch (err) {
        return failureFrom(name, err);
      }
    },

    async findExisting(post, account, _jobKey, ctx: PublishContext = {}) {
      const token = tokenOf(account);
      const since = sinceSeconds(ctx.calledAt);
      // A reel or video story we finished: the upload session shows it went to publishing.
      if ((post.format === "reel" || (post.format === "story" && isVideo(post))) && ctx.upload?.ref) {
        const r = await graph.get<VideoStatus>(ctx.upload.ref, { fields: "status" }, token);
        const ph = r.status?.publishing_phase;
        if (ph && ph.status && ph.status !== "not_started") return { ok: true, publishId: ctx.upload.ref, url: post.format === "reel" ? `https://www.facebook.com/reel/${ctx.upload.ref}` : postUrl(ctx.upload.ref), idempotent: true };
        return null;
      }
      if (post.format === "story") {
        const r = await graph.get<{ data: { post_id?: string; creation_time?: string; media_type?: string }[] }>(`${page(account)}/stories`, { since }, token);
        const hit = r.data.find((s) => s.post_id && (!s.creation_time || Date.parse(s.creation_time) / 1000 >= since));
        return hit?.post_id ? { ok: true, publishId: hit.post_id, url: postUrl(hit.post_id), idempotent: true } : null;
      }
      if (post.format === "video") {
        const r = await graph.get<{ data: { id: string; description?: string }[] }>(`${page(account)}/videos`, { fields: "id,description,created_time", since, limit: 25 }, token);
        const hit = r.data.find((v) => (v.description ?? "").trim() === post.caption.trim());
        return hit ? { ok: true, publishId: hit.id, url: `https://www.facebook.com/${page(account)}/videos/${hit.id}`, idempotent: true } : null;
      }
      // text, image, carousel: the Page's own posts since the call, matched on the exact text.
      const r = await graph.get<{ data: { id: string; message?: string; permalink_url?: string }[] }>(`${page(account)}/posts`, { fields: "id,message,created_time,permalink_url", since, limit: 25 }, token);
      const hit = r.data.find((p) => (p.message ?? "").trim() === post.caption.trim());
      return hit ? { ok: true, publishId: hit.id, url: hit.permalink_url || postUrl(hit.id), idempotent: true } : null;
    },

    async status(publishId, account) {
      if (!account) return "published";
      // Only videos and reels keep processing after the call; a post id answers without a video status.
      const r = await graph.get<VideoStatus>(publishId, { fields: "status" }, tokenOf(account)).catch(() => null);
      const st = r?.status;
      if (!st?.video_status) return "published";
      if (st.video_status === "error" || st.processing_phase?.status === "error" || st.publishing_phase?.status === "error") return "failed";
      if (st.video_status === "ready" && (!st.publishing_phase || done(st.publishing_phase.status))) return "published";
      return "processing";
    },

    async metrics(postRef, account): Promise<PostMetrics> {
      const token = tokenOf(account);
      const counts = await graph
        .get<{ reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } }; shares?: { count?: number } }>(
          postRef,
          { fields: "reactions.limit(0).summary(total_count),comments.limit(0).summary(true),shares" },
          token,
        )
        .catch(() => ({}) as Record<string, never>);
      const reach = await graph
        .get<{ data: { name: string; values: { value: number }[] }[] }>(`${postRef}/insights`, { metric: "post_total_media_view_unique" }, token)
        .then((r) => r.data.find((d) => d.name === "post_total_media_view_unique")?.values?.[0]?.value ?? 0)
        .catch(() => 0);
      return {
        reach,
        likes: counts.reactions?.summary?.total_count ?? 0,
        comments: counts.comments?.summary?.total_count ?? 0,
        shares: counts.shares?.count ?? 0,
        saves: 0,
      };
    },

    /** Page insights for one day (Graph v27): unique media viewers, post engagements, new follows and CTA/contact
     *  clicks, plus the follower count. Small Pages (under 100 likes) get no insights: those stay 0. */
    async accountMetrics(account, from, to): Promise<AccountMetrics> {
      const token = tokenOf(account);
      const metric = "page_total_media_view_unique,page_post_engagements,page_total_actions";
      const values = await graph
        .get<{ data: { name: string; values?: { value: number }[] }[] }>(`${page(account)}/insights`, { metric, period: "day", since: Math.floor(from.getTime() / 1000), until: Math.floor(to.getTime() / 1000) }, token)
        .then((r) => Object.fromEntries(r.data.map((d) => [d.name, (d.values ?? []).reduce((n, v) => n + (typeof v.value === "number" ? v.value : 0), 0)])) as Record<string, number>)
        .catch(() => ({}) as Record<string, number>);
      const followers = await graph
        .get<{ followers_count?: number }>(page(account), { fields: "followers_count" }, token)
        .then((r) => r.followers_count ?? 0)
        .catch(() => 0);
      return { followers, reach: values.page_total_media_view_unique ?? 0, engagement: values.page_post_engagements ?? 0, linkClicks: values.page_total_actions ?? 0 };
    },
  };
}
