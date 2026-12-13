/* Platform plug-in contract (specs/platforms/plugin-contract.md).
   The rest of the app talks only to the registry and these types; it never names a platform. */

export const PLATFORM_IDS = ["facebook", "instagram", "tiktok", "youtube", "linkedin", "pinterest", "threads", "x", "mock"] as const;
export type PlatformId = (typeof PLATFORM_IDS)[number];

export type PlatformStatus = "enabled" | "beta" | "coming_soon" | "off";
export type AccountType = "page" | "business_profile" | "channel" | "board" | "profile";
export const FORMATS = ["text", "image", "carousel", "video", "reel", "story"] as const;
/** Display names for formats (English UI copy). */
export const FORMAT_LABEL = { text: "Text", image: "Image", carousel: "Carousel", video: "Video", reel: "Reel", story: "Story" } as const;
export type Format = (typeof FORMATS)[number];

export type PlatformManifest = {
  id: PlatformId;
  name: string;
  /** SVG path data (24×24 viewBox, stroked) drawn white on `color`. */
  icon: string;
  color: string;
  /** Optional background for the icon tile (e.g. a gradient); falls back to `color`. */
  iconBackground?: string;
  status: PlatformStatus;
  /** Display order in registry lists (lower first). */
  order: number;
  accountTypes: AccountType[];
  /** Plain-words label for the account kind, e.g. "Page" or "Professional account". */
  accountLabel: string;
  /** What the owner needs before connecting, in plain words. */
  requirements: string;
  formats: Format[];
  text: { maxCaption: number; maxHashtags?: number; hashtagsAdvised?: number; linksClickable: boolean; textOnlyPosts: boolean };
  media: {
    image?: { ratios: string[]; maxMB: number; types: string[] };
    carousel?: { min: number; max: number };
    video?: { ratios: string[]; minSec: number; maxSec: number; maxMB: number };
  };
  limits: { postsPer24h?: number; notes?: string };
  oauth: { scopes: string[]; reviewRequired: boolean };
  cost: { model: "free" | "per_post"; note?: string };
  /** Things only "assisted posting" can do. */
  apiGaps: string[];
  /** Date (YYYY-MM-DD) the values were checked against the official docs; "" = not checked yet. */
  docsCheckedOn: string;
  /** Where the values came from. */
  docs?: string[];
};

/* ---------- adapter (behaviour) ---------- */
export type TokenStatus = { state: "ok" | "expiring" | "expired"; expiresAt: string | null };

export type ConnectedAccount = {
  id: string;
  platform: PlatformId;
  name: string;
  handle: string;
  accountType: AccountType;
  followers: number;
  token: TokenStatus;
  /** Server only: the tokens the adapter calls the platform with. Stored encrypted, never sent to the browser or logged. */
  secret?: { access: string; refresh?: string };
};

export type MediaKind = "image" | "video";
export type MediaRef = { kind: MediaKind; ratio: string; sizeMB: number; type: string; durationSec?: number };

/** One platform version of a content item. */
export type PlatformPost = {
  id: string;
  platform: PlatformId;
  format: Format;
  caption: string;
  media: MediaRef[];
};

export type ValidationIssue = { code: string; message: string; severity: "error" | "warning" };
export type ValidationResult = { ok: boolean; issues: ValidationIssue[] };

export type PreparedMedia = { postId: string; items: Array<MediaRef & { url: string }> };

export type PublishResult =
  | { ok: true; publishId: string; url: string; idempotent: boolean }
  | {
      ok: false;
      publishId: string;
      /** A sentence for the owner. */
      reason: string;
      retryable: boolean;
      /** How the engine reacts (specs/backend/jobs.md §5). Missing = transient when retryable, else permanent. */
      errorClass?: PublishErrorClass;
      /** The platform's own error code, for the attempt history. */
      code?: string;
      /** The platform asked us to wait (Retry-After, rate limit). */
      retryAfterMs?: number;
    };

/** transient: try again later · permanent: the content was refused · auth: the login ended · unknown: we don't know if it posted. */
export type PublishErrorClass = "transient" | "permanent" | "auth" | "unknown";

export type PublishState = "processing" | "published" | "failed";

export type PostMetrics = { reach: number; likes: number; comments: number; shares: number; saves: number };

export interface PlatformAdapter {
  manifest: PlatformManifest;
  connect(workspaceId: string): Promise<{ redirectUrl: string; state: string }>;
  handleCallback(code: string, state: string): Promise<ConnectedAccount[]>;
  refresh(account: ConnectedAccount): Promise<TokenStatus>;
  disconnect(account: ConnectedAccount): Promise<void>;
  validate(post: PlatformPost): ValidationResult;
  prepareMedia(post: PlatformPost): Promise<PreparedMedia>;
  /** Idempotent: the same jobKey never publishes twice. */
  publish(post: PlatformPost, account: ConnectedAccount, jobKey: string): Promise<PublishResult>;
  status(publishId: string): Promise<PublishState>;
  metrics(postRef: string): Promise<PostMetrics>;
  /** For platforms with no idempotency key: after a crash between "publish called" and "result saved", finds the post we
   *  already made for this job (null = it was not made, so publishing again is safe). jobs.md §4.3. */
  findExisting?(post: PlatformPost, account: ConnectedAccount, jobKey: string): Promise<Extract<PublishResult, { ok: true }> | null>;
}
