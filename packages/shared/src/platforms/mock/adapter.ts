import type { AccountMetrics, ConnectedAccount, PlatformAdapter, PlatformManifest, PostMetrics, PublishErrorClass, PublishResult, PublishState, TokenStatus } from "../types";
import { OAUTH_DENIED_CODE, PermissionDeniedError, SIMULATED_LOGIN_HOST } from "../errors";
import { validateAgainstManifest } from "../validate";

export { PermissionDeniedError };

/* The mock adapter simulates connect, publish and status for any manifest, including failures.
   The scenario panel (src/mocks/scenario.ts) flips these switches; tests can too. */
export const mockControls = {
  /** Platforms whose next publish fails ("*" = any platform). Each failure uses up one entry. An entry may name the
   *  error class after a colon ("instagram:permanent", "*:auth"); the default is transient (jobs.md §5). */
  failNext: [] as string[],
  /** How long a publish stays "processing" (ms of real time). */
  processingMs: 0,
  /** OAuth code that simulates the owner refusing access. */
  deniedCode: OAUTH_DENIED_CODE,
  reset() {
    this.failNext = [];
    this.processingMs = 0;
  },
};

/** The sentence a simulated failure shows, per error class. */
const MOCK_REASONS: Record<PublishErrorClass, (name: string) => string> = {
  transient: (name) => `${name} took too long to process the post. Nothing was posted.`,
  permanent: (name) => `${name} refused the image: it is larger than it allows. Nothing was posted.`,
  auth: (name) => `${name} access has ended. Reconnect ${name} and try again.`,
  unknown: (name) => `${name} didn't answer in time, so we don't know yet if it posted.`,
};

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
      secret: { access: `mock-access-${manifest.id}-${++seq}` },
    },
  ];

  return {
    manifest,
    async connect(workspaceId) {
      const state = `${manifest.id}-${workspaceId}-${++seq}`;
      pending.add(state);
      return { redirectUrl: `https://${SIMULATED_LOGIN_HOST}/${manifest.id}/authorize?state=${encodeURIComponent(state)}`, state };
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
        return { ok: false, publishId, reason: `${manifest.name} access has ended. Reconnect ${manifest.name} and try again.`, retryable: false, errorClass: "auth", code: "token_expired" };
      }
      const v = validateAgainstManifest(manifest, post);
      if (!v.ok) {
        const res: PublishResult = {
          ok: false,
          publishId,
          reason: v.issues.filter((i) => i.severity === "error").map((i) => i.message).join(" "),
          retryable: false,
          errorClass: "permanent",
          code: v.issues.find((i) => i.severity === "error")?.code,
        };
        results.set(jobKey, res);
        return res;
      }
      const failIdx = mockControls.failNext.findIndex((p) => { const id = p.split(":")[0]; return id === manifest.id || id === "*"; });
      if (failIdx >= 0) {
        const cls = (mockControls.failNext[failIdx].split(":")[1] || "transient") as PublishErrorClass;
        mockControls.failNext.splice(failIdx, 1);
        failed.add(publishId);
        // Not cached: a retry with the same job key tries again.
        return { ok: false, publishId, retryable: cls === "transient", errorClass: cls, code: `mock_${cls}`, reason: MOCK_REASONS[cls](manifest.name) };
      }
      failed.delete(publishId);
      const res: PublishResult = { ok: true, publishId, url: `https://${manifest.id}.mock.example/p/${publishId}`, idempotent: false };
      publishedAt.set(publishId, now());
      results.set(jobKey, res);
      return res;
    },
    async findExisting(_post, _account, jobKey) {
      const prev = results.get(jobKey);
      return prev?.ok ? { ...prev, idempotent: true } : null;
    },
    async status(publishId): Promise<PublishState> {
      const at = publishedAt.get(publishId);
      if (at == null) return "failed";
      return now() - at < mockControls.processingMs ? "processing" : "published";
    },
    async accountMetrics(account, from): Promise<AccountMetrics> {
      // Steady made-up numbers: a little more reach at the weekend, followers growing by a few a day.
      const day = Math.floor(from.getTime() / 864e5);
      const reach = 900 + (hash(`${account.id}:${day}`) % 700) + ([0, 6].includes(from.getUTCDay()) ? 250 : 0);
      return { followers: 1200 + (day % 1000) * 3, reach, engagement: Math.round(reach * 0.05), linkClicks: Math.round(reach * 0.02) };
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
