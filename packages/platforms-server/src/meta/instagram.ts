/* The Instagram plug-in (Instagram API with Facebook Login, Graph v27.0, checked 2026-12-13). Publishing is the
   container flow: Upload creates the media container(s) (carousel: one per item, then the parent), Processing polls
   `status_code` until FINISHED, Publish calls `media_publish` on the saved container. A container can be published once,
   so a run after a crash reuses it, and `findExisting` sees a PUBLISHED container (jobs.md §4.3). The live daily
   allowance comes from `content_publishing_limit` (Meta's pages say 50 or 100; the API's `quota_total` decides). */
import { validateAgainstManifest } from "@contentbee/shared/platforms/validate";
import type { AccountMetrics, ConnectedAccount, PlatformAdapter, PlatformManifest, PostMetrics, PreparedMedia, PublishContext, PublishResult } from "@contentbee/shared/platforms/types";
import { failureFrom } from "./errors";
import type { Graph } from "./graph";
import { connectUrl, finishLogin, tokenStatus, type MetaLoginConfig } from "./login";
import { needUrls, sinceSeconds, tokenOf } from "./shared";

type Item = { kind: "image" | "video"; url: string };
type Container = { status_code?: "IN_PROGRESS" | "FINISHED" | "ERROR" | "EXPIRED" | "PUBLISHED"; status?: string };

export function createInstagramAdapter(graph: Graph, login: MetaLoginConfig, manifest: PlatformManifest): PlatformAdapter {
  const name = manifest.name;
  const ig = (a: ConnectedAccount) => a.id;
  const mediaParam = (m: Item) => (m.kind === "video" ? { video_url: m.url } : { image_url: m.url });

  async function permalink(id: string, token: string) {
    return graph
      .get<{ permalink?: string }>(id, { fields: "permalink" }, token)
      .then((r) => r.permalink ?? "")
      .catch(() => "");
  }

  return {
    manifest,
    async connect() {
      return connectUrl(graph, login, manifest);
    },
    async handleCallback(code) {
      const { userId, pages } = await finishLogin(graph, login, manifest, code);
      return pages
        .filter((p) => p.instagram_business_account?.id)
        .map((p) => {
          const a = p.instagram_business_account!;
          return {
            id: a.id,
            platform: manifest.id,
            name: a.name || a.username || p.name,
            handle: a.username ? `@${a.username}` : "",
            accountType: "business_profile" as const,
            followers: a.followers_count ?? 0,
            token: { state: "ok" as const, expiresAt: null },
            // The linked Page's token: with Facebook Login, Instagram calls use it.
            secret: { access: p.access_token },
            ownerId: userId,
          };
        });
    },
    async refresh(account) {
      return tokenStatus(graph, account.secret?.access);
    },
    async disconnect() {
      /* See the Facebook plug-in: Meta can only take back the whole app, which would also end the Facebook connection. */
    },
    validate(post) {
      return validateAgainstManifest(manifest, post);
    },
    async prepareMedia(post): Promise<PreparedMedia> {
      return { postId: post.id, items: needUrls(post) };
    },

    async upload(post, prepared, account) {
      const items: Item[] = prepared.items.map((m) => ({ kind: m.kind, url: m.url }));
      try {
        const token = tokenOf(account);
        if (post.format === "carousel") {
          const parts: string[] = [];
          for (const m of items) {
            const c = await graph.post<{ id: string }>(`${ig(account)}/media`, { ...mediaParam(m), ...(m.kind === "video" ? { media_type: "VIDEO" } : {}), is_carousel_item: true }, token);
            parts.push(c.id);
          }
          const parent = await graph.post<{ id: string }>(`${ig(account)}/media`, { media_type: "CAROUSEL", children: parts.join(","), caption: post.caption }, token);
          return { ok: true, upload: { ref: parent.id, parts } };
        }
        const params =
          post.format === "reel"
            ? { media_type: "REELS", video_url: items[0].url, caption: post.caption }
            : post.format === "story"
              ? { media_type: "STORIES", ...mediaParam(items[0]) }
              : { image_url: items[0].url, caption: post.caption };
        const c = await graph.post<{ id: string }>(`${ig(account)}/media`, params, token);
        return { ok: true, upload: { ref: c.id } };
      } catch (err) {
        return failureFrom(name, err);
      }
    },

    async uploadStatus(upload, account) {
      const r = await graph.get<Container>(upload.ref, { fields: "status_code,status" }, tokenOf(account));
      switch (r.status_code) {
        case "FINISHED":
        case "PUBLISHED":
          return { state: "ready" };
        case "ERROR":
          return { state: "failed", reason: `${name} couldn't process the media${r.status ? ` (${r.status})` : ""}. Nothing was posted.`, code: "container_error" };
        case "EXPIRED":
          return { state: "expired", reason: `${name} let the upload expire. Nothing was posted.` };
        default:
          return { state: "processing" };
      }
    },

    async publish(post, account, _jobKey, ctx: PublishContext = {}): Promise<PublishResult> {
      const creation = ctx.upload?.ref;
      if (!creation) return { ok: false, publishId: "", reason: `${name} has no upload to publish. Nothing was posted.`, retryable: true, errorClass: "transient", code: "upload_expired" };
      try {
        const token = tokenOf(account);
        const r = await graph.post<{ id: string }>(`${ig(account)}/media_publish`, { creation_id: creation }, token);
        return { ok: true, publishId: r.id, url: await permalink(r.id, token), idempotent: false };
      } catch (err) {
        return failureFrom(name, err);
      }
    },

    async findExisting(post, account, _jobKey, ctx: PublishContext = {}) {
      if (!ctx.upload?.ref) return null;
      const token = tokenOf(account);
      const c = await graph.get<Container>(ctx.upload.ref, { fields: "status_code" }, token);
      if (c.status_code !== "PUBLISHED") return null; // not published: publishing the same container again is safe
      const since = sinceSeconds(ctx.calledAt);
      // Stories aren't in the media list; they have their own (for 24 hours).
      const edge = post.format === "story" ? "stories" : "media";
      const r = await graph.get<{ data: { id: string; caption?: string; timestamp?: string; permalink?: string }[] }>(`${ig(account)}/${edge}`, { fields: "id,caption,timestamp,permalink", limit: 10 }, token);
      const recent = r.data.filter((m) => !m.timestamp || Date.parse(m.timestamp) / 1000 >= since);
      const hit = post.format === "story" ? recent[0] : recent.find((m) => (m.caption ?? "").trim() === post.caption.trim());
      // Published, but not in the list: adopt the container so it is never published twice.
      return hit ? { ok: true, publishId: hit.id, url: hit.permalink ?? "", idempotent: true } : { ok: true, publishId: ctx.upload.ref, url: "", idempotent: true };
    },

    async status() {
      return "published"; // media_publish answers once the media is live
    },

    async quota(account) {
      const r = await graph.get<{ data: { quota_usage?: number; config?: { quota_total?: number } }[] }>(`${ig(account)}/content_publishing_limit`, { fields: "config,quota_usage" }, tokenOf(account));
      const d = r.data[0];
      if (!d?.config?.quota_total) return null;
      return { used: d.quota_usage ?? 0, limit: d.config.quota_total };
    },

    async metrics(postRef, account): Promise<PostMetrics> {
      const token = tokenOf(account);
      const insights = await graph
        .get<{ data: { name: string; values?: { value: number }[]; total_value?: { value: number } }[] }>(`${postRef}/insights`, { metric: "reach,likes,comments,shares,saved" }, token)
        .then((r) => Object.fromEntries(r.data.map((d) => [d.name, d.total_value?.value ?? d.values?.[0]?.value ?? 0])) as Record<string, number>)
        .catch(() => null);
      if (insights) return { reach: insights.reach ?? 0, likes: insights.likes ?? 0, comments: insights.comments ?? 0, shares: insights.shares ?? 0, saves: insights.saved ?? 0 };
      // Carousels ("albums") have no insights: the counts on the media itself.
      const m = await graph.get<{ like_count?: number; comments_count?: number }>(postRef, { fields: "like_count,comments_count" }, token).catch(() => ({}) as { like_count?: number; comments_count?: number });
      return { reach: 0, likes: m.like_count ?? 0, comments: m.comments_count ?? 0, shares: 0, saves: 0 };
    },

    /** Account insights for one day (Graph v27): people reached and total interactions (`total_value`), plus the
     *  follower count. Instagram has no website-click metric any more, so link clicks stay 0. */
    async accountMetrics(account, from, to): Promise<AccountMetrics> {
      const token = tokenOf(account);
      const range = { period: "day", metric_type: "total_value", since: Math.floor(from.getTime() / 1000), until: Math.floor(to.getTime() / 1000) };
      const values = await graph
        .get<{ data: { name: string; total_value?: { value: number }; values?: { value: number }[] }[] }>(`${account.id}/insights`, { metric: "reach,total_interactions", ...range }, token)
        .then((r) => Object.fromEntries(r.data.map((d) => [d.name, d.total_value?.value ?? (d.values ?? []).reduce((n, v) => n + (v.value ?? 0), 0)])) as Record<string, number>)
        .catch(() => ({}) as Record<string, number>);
      const followers = await graph
        .get<{ followers_count?: number }>(account.id, { fields: "followers_count" }, token)
        .then((r) => r.followers_count ?? 0)
        .catch(() => 0);
      return { followers, reach: values.reach ?? 0, engagement: values.total_interactions ?? 0, linkClicks: 0 };
    },
  };
}
