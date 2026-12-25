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
  /** (LI1) A label per account type, for a platform where a business may post as more than one kind of account (a
   *  company page or a person's own profile). Missing = `accountLabel` for all of them. */
  accountLabels?: Partial<Record<AccountType, string>>;
  /** (LI1) A platform not every business uses: it joins a workspace's posts, plans, filters and settings only once the
   *  workspace has an account there (shared/rules/workspace-platforms.ts). Missing = part of every workspace. */
  optIn?: boolean;
  /** What the owner needs before connecting, in plain words. */
  requirements: string;
  formats: Format[];
  /** (R4) `hookChars`: about how many characters of a caption show before the platform folds it ("… more"): the first
   *  line, the hook, should say what matters within them (the reach playbook's code check). Missing = 90. */
  text: { maxCaption: number; maxHashtags?: number; hashtagsAdvised?: number; linksClickable: boolean; textOnlyPosts: boolean; hookChars?: number };
  /** (LI1) How to write for this platform when its readers expect something else than a short social caption. The AI
   *  writer gets it for this platform's captions only (packages/ai prompts/caption.ts). `tone`: in English, for the
   *  prompt, never naming a business; `chars`: about how long a caption is here (`max` stays under `maxCaption`).
   *  Missing = the writer's own rules (one to three short sentences). */
  writing?: { tone: string; chars: { min: number; max: number } };
  /** (LI1) Starting-guess posting hours of this platform (local hours, best first), used instead of the business
   *  category's until the workspace has its own numbers (markets/best-times.ts). Which days are working days comes
   *  from the market pack, never from here. */
  startingHours?: { workdays: number[]; daysOff: number[] };
  media: {
    /** (A7.5) `safe`: the shares of a TALL image (height/width ≥ 1.6, a story-like post) the app's own bars cover (top,
     *  bottom, each side); words, logos and the product stay inside. Shorter images have no overlay. */
    /** (I1, own images) The owner's photo is posted exactly as uploaded, so these are checked, never fixed: `ratios`
     *  (anything between the narrowest and the widest listed is taken), `maxMB`, `types` ("jpeg", "png", …);
     *  `minWidth`: narrower photos are scaled up by the platform and may look blurry (a warning); `maxEdge`: the
     *  platform refuses a photo whose long side is longer (missing = no limit; a platform that scales big photos down
     *  itself sets none). (LI1) `crops`: the platform takes a photo of any other shape too and crops it to fit, so an
     *  odd shape is a warning, never a refusal. */
    image?: { ratios: string[]; maxMB: number; types: string[]; minWidth?: number; maxEdge?: number; crops?: boolean; safe?: { top: number; bottom: number; side: number } };
    carousel?: { min: number; max: number };
    /** (A8 fix) `safe`: the shares of a tall video the app's own buttons and captions cover (top, bottom, right edge;
     *  (A8 re-test 2) `rightFrom`: how far down, as a share of the height, the right-hand buttons begin);
     *  a video's words stay out of them. */
    video?: { ratios: string[]; minSec: number; maxSec: number; maxMB: number; safe?: { top: number; bottom: number; right: number; rightFrom?: number } };
    /** (V1, own videos) The rules for the owner's own video per placement (a Reel, a feed video, a story): length,
     *  shape, file size, containers and codecs. A format missing here falls back to `video` (shared/rules/own-video.ts). */
    videoFormats?: Partial<Record<Format, VideoRule>>;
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
  /** (X1) The publishing routes this plug-in has: `api` (its official API adapter) and, for the first-release
   *  platforms, `browser` (the ContentBee extension's drivers for it). Missing = ["api"]. The browser formats are what
   *  the extension's drivers can post (a subset of `formats`). */
  routes?: PublishRoute[];
  /** (R1) `trends`: what the extension can read at a human pace for trend signals on this platform (the niche's
   *  hashtag pages, its Explore/Reels, chosen competitors' recent posts). Missing = none.
   *  (R2) `insights`: the extension can read the account's own insights (reach, followers, when followers are online,
   *  top posts) on this platform. Missing = no.
   *  (R4) `comments`: the extension can read the comments on the account's own posts and type a reply a person
   *  approved (the comment helper). Missing = no.
   *  (LI1) `notice`: connecting an account here needs its own risk notice accepted first (browser-texts.ts `notice`):
   *  before that the extension never opens this platform for the workspace. `rulesUrl`: the platform's own page that
   *  says what it forbids (linked from the notice). */
  browser?: { formats: Format[]; homeUrl: string; trends?: TrendReadKind[]; insights?: boolean; comments?: boolean; notice?: boolean; rulesUrl?: string };
};

/** (R1) A kind of read-only trend page the extension can read for a platform. */
export type TrendReadKind = "hashtag" | "explore" | "competitor";

/** (X1) How a post reaches a platform: its official API, or the customer's own browser with the ContentBee extension. */
export type PublishRoute = "api" | "browser";

/** (V1) What one placement takes from an uploaded video. `ratios`: the shapes it accepts (anything between the
 *  narrowest and the widest listed); `advised`: the shapes that fill the screen (others show with bars or are cropped:
 *  a tip, not a failure). `containers`: file types ("mp4", "mov", "webm"); `codecs`: video codecs as FFmpeg names them
 *  ("h264", "hevc", "vp9", "av1"). Missing = not checked. */
export type VideoRule = { ratios: string[]; advised?: string[]; minSec: number; maxSec: number; maxMB: number; containers?: string[]; codecs?: string[] };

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
  /** (B8) The platform's id for the person who logged in (app-scoped). Kept so a platform's data-deletion or
   *  deauthorize callback can find every account that login connected. Never shown. */
  ownerId?: string;
};

export type MediaKind = "image" | "video";
export type MediaRef = {
  kind: MediaKind;
  ratio: string;
  sizeMB: number;
  type: string;
  durationSec?: number;
  /** (I1) The stored file's pixels, when known (a stand-in has none): the long-side limit is checked on them. */
  width?: number;
  height?: number;
  /** (B8) Server only: the stored file this ref is for. */
  mediaId?: string;
  /** (B8) Server only: a short-lived public link the platform can pull the file from (set by the engine in Prepare). */
  url?: string;
};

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

/** (B8) What Upload left on the platform (a media container, unpublished photos, a video upload session). The engine
 *  saves it in the job's checkpoint at once and hands it back after a crash, so the same upload is reused. */
export type UploadRef = { ref: string; parts?: string[] };
export type UploadResult = { ok: true; upload: UploadRef } | Extract<PublishResult, { ok: false }>;
/** The platform's view of an upload: still processing, ready to publish, failed, or gone (a new upload is needed). */
export type UploadState = { state: "processing" | "ready" } | { state: "failed" | "expired"; reason: string; code?: string };

/** (B8) What the engine passes to publish and findExisting. */
export type PublishContext = {
  prepared?: PreparedMedia;
  upload?: UploadRef;
  /** When the earlier publish call was made (findExisting looks around this time). */
  calledAt?: string;
  /** (X1 round 9) A person chose "Post again" after an unconfirmed browser post: this one dispatch may go even though
   *  an earlier one may have posted. Without it the browser route refuses a second post for the same job. */
  personRepost?: boolean;
};

/** (B8) A platform's own posting allowance (e.g. a daily publishing limit read live). */
export type Quota = { used: number; limit: number };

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
/** (B10) One day of the whole account: people reached, interactions, link or button clicks, and the follower count at
 *  the end of the day. 0 = the platform didn't say (too few followers, a metric it doesn't have). */
export type AccountMetrics = { followers: number; reach: number; engagement: number; linkClicks: number };

export interface PlatformAdapter {
  manifest: PlatformManifest;
  connect(workspaceId: string): Promise<{ redirectUrl: string; state: string }>;
  handleCallback(code: string, state: string): Promise<ConnectedAccount[]>;
  refresh(account: ConnectedAccount): Promise<TokenStatus>;
  disconnect(account: ConnectedAccount): Promise<void>;
  validate(post: PlatformPost): ValidationResult;
  prepareMedia(post: PlatformPost): Promise<PreparedMedia>;
  /** (B8) Step 3 for platforms that take media before the post (containers, unpublished photos, upload sessions).
   *  Adapters that publish in one call leave it out. */
  upload?(post: PlatformPost, prepared: PreparedMedia, account: ConnectedAccount, jobKey: string): Promise<UploadResult>;
  /** (B8) Step 4: is the upload ready to publish? */
  uploadStatus?(upload: UploadRef, account: ConnectedAccount): Promise<UploadState>;
  /** Idempotent: the same jobKey never publishes twice (or, for platforms without a key, `findExisting` covers it). */
  publish(post: PlatformPost, account: ConnectedAccount, jobKey: string, ctx?: PublishContext): Promise<PublishResult>;
  status(publishId: string, account?: ConnectedAccount): Promise<PublishState>;
  metrics(postRef: string, account?: ConnectedAccount): Promise<PostMetrics>;
  /** (B10) The account's numbers for one day [from, to) (the workspace's local day). Platforms without account
   *  insights leave it out; the rollups then use the posts' own numbers. */
  accountMetrics?(account: ConnectedAccount, from: Date, to: Date): Promise<AccountMetrics>;
  /** For platforms with no idempotency key: after a crash between "publish called" and "result saved", finds the post we
   *  already made for this job (null = it was not made, so publishing again is safe). jobs.md §4.3. */
  findExisting?(post: PlatformPost, account: ConnectedAccount, jobKey: string, ctx?: PublishContext): Promise<PublishResult | null>;
  /** (B8) The platform's live posting allowance for this account (null = it has none to read). */
  quota?(account: ConnectedAccount): Promise<Quota | null>;
}
