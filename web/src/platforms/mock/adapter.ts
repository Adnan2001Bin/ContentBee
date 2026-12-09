import type { ConnectedAccount, PlatformAdapter, PlatformManifest, PostMetrics, PublishResult, PublishState, TokenStatus } from "../types";
import { validateAgainstManifest } from "../validate";

/* The mock adapter simulates connect, publish and status for any manifest, including failures.
   The scenario panel (src/mocks/scenario.ts) flips these switches; tests can too. */
export const mockControls = {
  /** Platforms whose next publish fails ("*" = any platform). Each failure uses up one entry. */
  failNext: [] as string[],
  /** How long a publish stays "processing" (ms of real time). */
  processingMs: 0,
  /** OAuth code that simulates the owner refusing access. */
  deniedCode: "denied",
  reset() {
    this.failNext = [];
    this.processingMs = 0;
  },
};

export class PermissionDeniedError extends Error {
  constructor(platform: string) {
    super(`${platform}: access was not allowed.`);
    this.name = "PermissionDeniedError";
  }
}

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const DAY = 864e5;

export type MockAdapterOptions = {
  /** Accounts the mock OAuth returns (defaults to one test account). */
  accounts?: () => ConnectedAccount[];
  /** Current time in ms (defaults to Date.now). */
  now?: () => number;
};

export function createMockAdapter(manifest: PlatformManifest, opts: MockAdapterOptions = {}): PlatformAdapter {
  const now = opts.now ?? (() => Date.now());
  const results = new Map<string, PublishResult>();
  const publishedAt = new Map<string, number>();
  const failed = new Set<string>();
  const pending = new Set<string>(); // open OAuth states
  let seq = 0;

  const defaultAccounts = (): ConnectedAccount[] => [
    {
      id: `${manifest.id}-acc-1`,
      platform: manifest.id,
      name: `${manifest.name} test ${manifest.accountLabel.toLowerCase()}`,
      handle: `@test.${manifest.id}`,
      accountType: manifest.accountTypes[0],
      followers: 1200,
      token: { state: "ok", expiresAt: new Date(now() + 60 * DAY).toISOString() },
    },
  ];

  return {
    manifest,
    async connect(workspaceId) {
      const state = `${manifest.id}-${workspaceId}-${++seq}`;
      pending.add(state);
      return { redirectUrl: `https://oauth.mock.example/${manifest.id}/authorize?state=${encodeURIComponent(state)}`, state };
    },
    async handleCallback(code, state) {
      if (!pending.has(state)) throw new Error("This login link has expired. Please try connecting again.");
      pending.delete(state);
      if (code === mockControls.deniedCode) throw new PermissionDeniedError(manifest.name);
      return (opts.accounts ?? defaultAccounts)();
    },
    async refresh(): Promise<TokenStatus> {
      return { state: "ok", expiresAt: new Date(now() + 60 * DAY).toISOString() };
    },
    async disconnect() {
      /* nothing to revoke in the mock */
    },
    validate(post) {
      return validateAgainstManifest(manifest, post);
    },
    async prepareMedia(post) {
      return { postId: post.id, items: post.media.map((m, i) => ({ ...m, url: `https://media.mock.example/${post.id}/${i}` })) };
    },
    async publish(post, account, jobKey) {
      const prev = results.get(jobKey);
      if (prev) return prev.ok ? { ...prev, idempotent: true } : prev;
      const publishId = `${manifest.id}-pub-${hash(jobKey).toString(36)}`;

      if (account.token.state === "expired") {
        return { ok: false, publishId, reason: `${manifest.name} access has ended. Reconnect ${manifest.name} and try again.`, retryable: false };
      }
      const v = validateAgainstManifest(manifest, post);
      if (!v.ok) {
        const res: PublishResult = {
          ok: false,
          publishId,
          reason: v.issues.filter((i) => i.severity === "error").map((i) => i.message).join(" "),
          retryable: false,
        };
        results.set(jobKey, res);
        return res;
      }
      const failIdx = mockControls.failNext.findIndex((p) => p === manifest.id || p === "*");
      if (failIdx >= 0) {
        mockControls.failNext.splice(failIdx, 1);
        failed.add(publishId);
        // Not cached: a retry with the same job key tries again.
        return { ok: false, publishId, reason: `${manifest.name} took too long to process the post. Nothing was posted.`, retryable: true };
      }
      failed.delete(publishId);
      const res: PublishResult = { ok: true, publishId, url: `https://${manifest.id}.mock.example/p/${publishId}`, idempotent: false };
      publishedAt.set(publishId, now());
      results.set(jobKey, res);
      return res;
    },
    async status(publishId): Promise<PublishState> {
      const at = publishedAt.get(publishId);
      if (at == null) return "failed";
      return now() - at < mockControls.processingMs ? "processing" : "published";
    },
    async metrics(postRef): Promise<PostMetrics> {
      const reach = 800 + (hash(postRef) % 5200);
      return {
        reach,
        likes: Math.round(reach * 0.08),
        comments: Math.round(reach * 0.01),
        shares: Math.round(reach * 0.004),
        saves: Math.round(reach * 0.012),
      };
    },
  };
}
