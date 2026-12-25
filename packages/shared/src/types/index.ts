/* Mock data model (specs/frontend/mock-data.md), kept close to docs/architecture.html §18.
   Times are workspace wall times ("2026-04-06T20:00") in the workspace time zone; convert with lib/format. */
import type { LanguageCode, MarketId, WorkspaceLanguages, WorkspaceRegion } from "../markets/types";
import type { FeatureSwitches } from "../platforms/registry";
import type { Format, PlatformId } from "../platforms/types";
import type { BrandColor } from "../rules/brand-colors";
import type { Availability, ProductAi } from "../rules/product-ai";
import type { PostAi } from "../rules/captions";
import type { PostReview } from "../rules/review";
import type { PostPlan } from "../rules/strategy";
import type { PhotoCutout, PostImage } from "../rules/images";

export type WallTime = string; // "YYYY-MM-DDTHH:mm" in the workspace time zone
export type DateOnly = string; // "YYYY-MM-DD"
export type Captions = Record<LanguageCode, string>;
export type Tone = "ok" | "info" | "warn" | "danger" | "ai" | "teal" | "slate" | "brand";

/* ---------- account ---------- */
export type PublishMode = "approval" | "autopilot";
export type Role = "owner" | "editor" | "approver" | "viewer";

export type BrandKit = {
  tone: string;
  colors: string[];
  banned: string[];
  hashtags: string[];
  ctas: string[];
  /** The uploaded logo and its version for dark backgrounds; missing or null = drawn from the initials. To change it,
   *  send the uploaded file's ref (its id is the media id) or null. */
  logo?: ProductImage | null;
  logoDark?: ProductImage | null;
};

export type OpeningHours = { label: string; open: string; close: string; isOpen: boolean };
export type LogoOnPosts = "never" | "corner" | "big";

export type Workspace = {
  id: string;
  name: string;
  /** Business type (an onboarding starter id, e.g. "fashion"). */
  category: string;
  initials: string;
  color: string;
  city: string;
  plan: PlanId;
  about: string;
  audience: string;
  /** Opening hours as one line (derived from openingHours). */
  hours: string;
  openingHours: OpeningHours[];
  delivery: string[];
  ordersByInbox: boolean;
  logoOnPosts: LogoOnPosts;
  website: string;
  phone: string;
  region: WorkspaceRegion;
  languages: WorkspaceLanguages;
  markets: MarketId[];
  features: FeatureSwitches;
  modes: Partial<Record<PlatformId, PublishMode>>;
  /** Wall time until which posting is paused; null = not paused. "forever" = until resumed. */
  pausedUntil: WallTime | "forever" | null;
  brand: BrandKit;
  /** (I1) The server's IMAGE_ENGINE_ENABLED (read only; off by default): only then do "New image", "Re-render", the
   *  cut-out check and "Smaller image" exist. Off: posts use the owner's own photos exactly as uploaded. */
  imageEngine?: boolean;
  /** (B11a) Plan gates, the trial and read-only (absent in old data = everything on). */
  access?: WorkspaceAccess;
  /** (AD1) Suspended by ContentBee staff: nothing publishes and changes are refused (present only when true). */
  suspended?: boolean;
};

export type Member = {
  id: string;
  name: string;
  initials: string;
  color: string;
  role: Role;
  email: string;
  telegramLinked: boolean;
  lastActiveAt: WallTime | null;
  invited: boolean;
};

export type AccountHealth = "connected" | "expiring" | "needs_reconnect";
export type SocialAccount = {
  id: string;
  platform: PlatformId;
  name: string;
  handle: string;
  accountType: string;
  followers: number;
  health: AccountHealth;
  tokenExpiresAt: WallTime;
  lastPostAt: WallTime | null;
  /** (X1) oauth = the official login; browser = linked from the ContentBee extension (no token, no access end). */
  link?: "oauth" | "browser";
  avatarUrl?: string | null;
};

/* ---------- business brain ---------- */
export type ProductShape = string; // picture shape for the placeholder art: "maxi", "tunic", "scarf", …
export type Product = {
  id: string;
  name: string;
  category: string;
  /** In the workspace currency. */
  price: number;
  sizes: string;
  /** Three states (DECISIONS 2026-12-15): null = unknown (the owner hasn't said; counts as available), a number above 0
   *  = in stock, 0 = out of stock (never promoted). ContentBee never invents a stock number. */
  stock: number | null;
  color: string;
  /** (A3) The colour in words ("mid blue"), as the AI read it from the photo or the owner typed it. */
  colorName?: string;
  shape: ProductShape;
  tags: string[];
  /** Tags the owner confirmed (the rest are AI suggestions). */
  confirmedTags?: string[];
  /** Name per extra caption language; empty = the AI translates it. */
  names?: Partial<Record<LanguageCode, string>>;
  /** The AI may plan posts about it (never while out of stock, stock 0). Default true. */
  promote?: boolean;
  /** From onboarding: what the owner reviewed, the original photos (references for the image agent), link and code. */
  description?: string;
  images?: ProductImage[];
  url?: string;
  sku?: string;
  /** false when the owner hasn't typed a price yet: posts don't mention one. */
  priceKnown?: boolean;
  /** (BT1) A plan or feature of a software business: how often its price is paid (null or missing = not said), and what
   *  its link (`url`) opens: a sign-up page, a free trial or a demo booking. Never set for goods. */
  billingPeriod?: BillingPeriod | null;
  linkKind?: LinkKind | null;
};

/** (BT1) What a business type sells: `goods` (shops, restaurants, salons, gyms…) or `software` (an app or an online
 *  service, whose products are plans and features: no stock, sizes, delivery or pickup). Read from the business type's
 *  data (`BusinessStarter.productKind`) through rules/business-kind.ts, never from a type's name. */
export const PRODUCT_KINDS = ["goods", "software"] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];
/** (BT1) How often a plan's price is paid. */
export const BILLING_PERIODS = ["month", "year"] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];
/** (BT1) What a plan's or feature's link opens. */
export const LINK_KINDS = ["signup", "trial", "demo"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

/* ---------- planning ---------- */
export type CampaignStatus = "draft" | "active" | "finished";
export type SequenceStep = "Teaser" | "Launch" | "Showcase" | "Reminder" | "Last chance";
export type Campaign = {
  id: string;
  name: string;
  status: CampaignStatus;
  start: DateOnly;
  end: DateOnly;
  goal: string;
  platforms: PlatformId[];
  productIds: string[];
  slots: number;
  published: number;
  reach: number;
  clicks: number;
  coverProductId: string;
  sequence: SequenceStep[];
  /** Paused campaigns keep their posts but none go out. */
  paused?: boolean;
};

export type ResearchLabel = "verified" | "estimated" | "ai";
/** (A4) A source behind a finding: a web page (URL, title, date and the quoted text code found in it), the workspace's
 *  own analytics, or the market pack's holiday calendar. Shown in the Why? drawer. */
/** `check` (A4 fix, web only): what code saw when it opened the live page itself: the quoted words `found` on it, the page
 *  read but the words `not_found`, the page `unreachable`, or `not_checked` (over the run's page budget). `date`: the
 *  page's own published date when it gives one, else the search's, else null. `quote` only when found. */
/** `platform` (R1): read in the customer's own browser (public posts' counts on a hashtag, Explore or a competitor). */
/** `browser` (R3, own only): one of the business's own insights read in its own browser (the platform's insights page). */
export type ResearchSource = { kind: "web" | "own" | "calendar" | "platform"; title: string; url?: string; date?: string | null; quote?: string; check?: ResearchCheck; browser?: boolean };
export type ResearchCheck = "found" | "not_found" | "unreachable" | "not_checked";
export type ResearchFinding = {
  id: string;
  label: ResearchLabel;
  topic: "Seasonal" | "Trends" | "Audience" | "Competitors";
  title: string;
  detail: string;
  source: string;
  confidence: "High" | "Medium" | "Try it";
  /** (A4) The evidence code checked (the label follows from it) and what it is based on ("based on 6 public posts"). */
  sources?: ResearchSource[];
  basis?: string;
};
/** `label`/`basis`/`url` (A4): competitor notes come from public pages only and are ESTIMATED at best. */
export type Competitor = { name: string; handle: string; postsPerWeek: number; formats: string; themes: string; followers: number; engagementRate: number; label?: ResearchLabel; basis?: string; url?: string };
export type SeasonalEvent = { name: string; date: DateOnly; idea: string; tone: Tone; campaignId?: string };
export type ContentMixItem = { pillar: string; percent: number };
export type ResearchReport = {
  week: number;
  updatedAt: WallTime;
  region: string;
  /** `trend`: weekly search interest for the top opportunity, oldest first. */
  top: { label: ResearchLabel; title: string; ideas: string[]; source: string; trend?: number[]; sources?: ResearchSource[]; basis?: string };
  findings: ResearchFinding[];
  competitors: Competitor[];
  events: SeasonalEvent[];
  mix: ContentMixItem[];
  /** Findings and idea chips the owner put in the plan: key → the idea post made for it. */
  inPlan?: Record<string, string>;
  /** (A4) Who wrote this report: the research agent, or the code-made simple version (and why the AI didn't). */
  by?: "ai" | "stand-in";
  fallback?: ResearchFallback | null;
  /** (A4) Web searches the run used. */
  searches?: number;
  /** (R1) What the customer's own browser read on the platforms in the last week, one group per page (hashtag,
   *  Explore, competitor): public posts' counts and short public text, "from your browser". */
  signals?: PlatformSignal[];
  /** (R3) The twice-weekly trend check: on/off, its last result (an extra post for approval, or why none) and the next. */
  trendCheck?: import("../rules/trend-check").TrendCheckView;
};
/** (R1) One page's platform signals as the Research page shows them. */
export type PlatformSignal = {
  platform: PlatformId;
  kind: "hashtag" | "explore" | "competitor";
  target: string;
  title: string;
  posts: number;
  formats: { format: string; count: number }[];
  medianLikes: number | null;
  medianComments: number | null;
  medianViews: number | null;
  hooks: string[];
  sounds: string[];
  readAt: WallTime;
  url: string;
};
/** Why the simple version stands in: the AI is off, a budget is used up (`cap`), or the AI failed this time. */
export type ResearchFallback = "off" | "cap" | "failed";

/* ---------- content and publishing ---------- */
export const POST_STATUSES = ["idea", "draft", "review", "approved", "scheduled", "publishing", "published", "failed", "reconnect"] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export type PostMetricsSummary = { reach: number; likes: number; comments: number; saves: number; shares: number; engagementRate: number };

export type ContentItem = {
  id: string;
  title: string;
  productId: string | null;
  platforms: PlatformId[];
  format: Format;
  status: PostStatus;
  scheduledAt: WallTime;
  score: number | null;
  pillar: string;
  campaignId: string | null;
  step: SequenceStep | null;
  changesRequested: boolean;
  /** One caption per workspace caption language. */
  captions: Captions;
  /** A/B variant for the post being edited. */
  variantB?: Captions;
  issues?: string[];
  failReason?: string;
  note?: string;
  hasVideo?: boolean;
  /** (A8) The video on the post ("Use video"): the render, its checks and label. Publishing sends this file. */
  video?: import("../rules/video").VideoOutput | null;
  /** (A8 re-test) A newer render than the one on the post ("New video" made it; not used yet): the page asks "New
   *  video ready: use it?". The post keeps `video` until a person uses this one. */
  newVideo?: import("../rules/video").VideoOutput | null;
  /** Per-platform version edited in the studio (captions, hashtags, image ratio). Missing = built from `captions`. */
  versions?: Partial<Record<PlatformId, PostVersion>>;
  /** Which AI background the image uses (New image steps through them). */
  imageSeed?: number;
  /** Photos or videos the owner picked in the studio (upload or library); they replace the AI image. */
  media?: ProductImage[];
  metrics: PostMetricsSummary | null;
  /** The real API's edit counter: the studio sends it back (If-Match) so two tabs can't overwrite each other. */
  version?: number;
  /** (A2) The text engine's caption options for this post (per platform and language), when it wrote them. */
  ai?: PostAi;
  /** (A3) The quality gate's latest review: the AI reviewer's checks, "needs a person" and why. */
  review?: PostReview;
  /** (A3 fix) The giveaway the owner set for this post: only then may a caption announce a giveaway. */
  giveaway?: Giveaway | null;
  /** (A5) Why the planner planned this post, and who planned it (the strategy agent or the rule planner). */
  plan?: PostPlan | null;
  /** (A7) The image the engine made: one render per ratio the post's platforms take, how it was made and its check.
   *  Photos the owner picked (`media`) still replace it. (I1) Not sent while the image engine is off. */
  image?: PostImage | null;
  /** (I1) What the post still needs from the owner before it can go out (the owner's photo, more photos for a
   *  carousel, the owner's video), or null/missing: nothing. The app shows "Add a photo"; the owner may also approve
   *  without it (a text post on the platforms that take one). */
  mediaNeed?: import("../rules/own-photo").MediaNeed | null;
};

/** A giveaway the owner set (A3 browser-test fix, DECISIONS 2026-12-16): the prize, how people enter and the last day.
 *  A giveaway is an offer: the planner never makes one up and the AI writes one only from these. */
export type Giveaway = { prize: string; howToEnter: string; endsOn: string };

export type PostVersion = { captions: Captions; hashtags: string[]; ratio: string };

export type CheckStatus = "pass" | "warn" | "fail";
export type QualityCheck = { label: string; status: CheckStatus; note?: string };

export const PUBLISH_STEPS = ["Check account", "Prepare", "Upload", "Processing", "Publish", "Confirm"] as const;
export type PublishJobState = "queued" | "publishing" | "published" | "failed" | "reconnect";
export type PublishAttempt = { n: number; at: WallTime; result: string };
export type PublishJob = {
  id: string;
  postId: string;
  platform: PlatformId;
  state: PublishJobState;
  /** Steps done (0–6) of PUBLISH_STEPS. */
  step: number;
  startedAt?: WallTime;
  note?: string;
  attempts: PublishAttempt[];
  url?: string;
  firstResults?: string;
  /** (X1 round 9) The browser pressed Publish but the post wasn't confirmed: a person says "It's there" or "Post again". */
  needsCheck?: boolean;
  /** (R0) The browser route waited its whole grace window and no browser could take it (nothing was posted): the person
   *  picks "Post now", "Move to the next good time" or "Skip". */
  browserMissed?: boolean;
};

/* ---------- learning ---------- */
export type KpiUnit = "count" | "percent" | "signed";
export type Kpi = {
  key: "reach" | "engagement_rate" | "link_clicks" | "followers_gained" | "posts_published";
  label: string;
  value: number;
  unit: KpiUnit;
  delta: { value: number; unit: "percent" | "points" | "count" };
  up: boolean;
  spark: number[];
};
/** (A9) What an insight's numbers mean, in plain words: written by the AI from the numbers (`ai`; code checked every
 *  figure is in the evidence) or by code when the AI is off or its text didn't pass (`rules`). The label never changes. */
export type InsightExplanation = { text: string; by: "ai" | "rules" };
/** `undone`: the owner reversed the plan change this insight made. */
/** `id`: the real API's row id (the mock has none: it uses the position). */
/** `key` (A9): what the rule measured ("hour:20:13", "format:reel"); code applies an active hour insight to the plan. */
export type Insight = { id?: string; label: ResearchLabel; title: string; evidence: string; change: string; undone?: boolean; explanation?: InsightExplanation | null; key?: string };

/** (A9) Where a lesson applies: captions (the writer), or the plan (topics, times, formats, products, images, offers). */
export type LessonArea = "caption" | "topic" | "timing" | "format" | "product" | "image" | "offer";
/** (A9) One edit or rejection a lesson stands on (a snapshot: the post may change or go later). */
export type LessonEvidence = { kind: "edit" | "reject"; postId: string | null; title: string; at: WallTime; detail: string; before?: string; after?: string };
/** (A9) What code does with a lesson besides telling the AI: avoid an hour when planning. */
export type LessonEffect = { kind: "avoid_hour"; hour: number };
/** (A9) A short rule learned from the team's edits and rejections, with the evidence it stands on. Undo stops it
 *  shaping captions and plans; Bring it back starts again. `by`: the AI wrote it (from 2+ signals) or code did. */
export type Lesson = { id: string; area: LessonArea; text: string; evidence: LessonEvidence[]; summary: string; by: "ai" | "rules"; undone: boolean; createdAt: WallTime; effect?: LessonEffect | null };
export type Analytics = {
  kpis: Kpi[];
  /** Week start dates. */
  weeks: DateOnly[];
  /** Reach per week per platform, in thousands. */
  reach: Partial<Record<PlatformId, number[]>>;
  /** Engagement rate per week per platform, in percent. */
  engagement: Partial<Record<PlatformId, number[]>>;
  markers: { index: number; label: string }[];
  byFormat: { key: string; value: number }[];
  byPillar: { key: string; value: number }[];
  insights: Insight[];
  /** (A9) Lessons from the team's edits and rejections (undone ones included, marked). */
  lessons: Lesson[];
  /** 7 × 24 scores (0–100), Monday first. */
  bestTime: Partial<Record<PlatformId, number[][]>>;
  /** (R2) The business's own insights per platform, read in its own browser (newest read). */
  audience?: AudienceInsight[];
};
/** (R2) One platform's own insights as the Analytics page shows them: totals for the period the platform says, when
 *  the followers are online (in the workspace's time zone), the content-type split and the account's own top posts,
 *  "from your browser" with the read's date. Never anything about a follower. */
export type AudienceInsight = {
  platform: PlatformId;
  readAt: WallTime;
  periodDays: number | null;
  reach: number | null;
  engaged: number | null;
  followers: number | null;
  followersChange: number | null;
  profileVisits: number | null;
  /** 24 scores (0–100), the workspace's own hours. */
  hours: number[] | null;
  /** 7 scores (0–100), Monday first. */
  days: number[] | null;
  /** "around 19:00–21:00 on Tuesday and Wednesday" (the region's time format). */
  online: string | null;
  formats: { format: string; share: number }[];
  topPosts: { url: string; format: string; reach: number | null; views: number | null; likes: number | null; comments: number | null; shares: number | null }[];
  /** The followers count at each read (oldest first). */
  followersTrend: { day: DateOnly; followers: number }[];
  /** (R2 fix) `viewers`: "reach" is the platform's viewers count; `few_followers`: no audience data yet. */
  notes: ("viewers" | "few_followers")[];
};
export type WeeklyReport = { title: string; lines: string[] };

/* ---------- approvals and Telegram ---------- */
export type TelegramAction =
  | "approve" | "edit" | "reject" | "new_image" | "new_video" | "change_time" | "undo" | "edit_again" | "reconnect" | "remind_later"
  /** (I1) Approve a post that needs a photo without one: it goes as a text post where the platforms take one. */
  | "approve_text"
  | "reason" | "time" | "retry" | "open" | "confirm" | "cancel" | "use_video" | "keep_video"
  /** (R0) A browser post that missed its time because no browser was online: post now, move to the next good time, skip. */
  | "missed_now" | "missed_next" | "missed_skip"
  /** (R4) A new comment's suggested reply: approve it, write your own (reply to the bot's ask), or no reply. */
  | "comment_approve" | "comment_edit" | "comment_skip";
/** `value` carries the choice (a reject reason, a wall time), a link (`open`), or (A6) the action a chat message asked
 *  for, as JSON, that a person confirms with the button (`confirm`; the role is checked again on the tap). */
export type TelegramButton = { label: string; action: TelegramAction; value?: string };
export type TelegramMessage = {
  id: string;
  kind: "system" | "bot" | "preview" | "me";
  at: WallTime;
  text: string;
  postId?: string;
  linkPostId?: string;
  /** Where the link goes (default: the post in the editor). */
  link?: { href: string; label: string };
  buttons?: TelegramButton[];
  /** Set once a button was pressed: the buttons turn into this line. */
  done?: { tone: "ok" | "no" | "info"; text: string; at: WallTime };
  /** Captions before an AI change, so Undo can put them back. */
  undo?: Captions;
  /** A new image the bot made (art seed). */
  imageSeed?: number;
};

export type AutomationRules = {
  formats: Record<Format, boolean>;
  minScore: number;
  alwaysAsk: string[];
  maxPerDay: number;
  quietHours: [string, string];
  report: string;
  projected: { auto: number; ask: number; total: number };
  /** (AWP) After the weekly research (the region's week-start day), ContentBee plans next week by itself. On by default. */
  planNextWeek: boolean;
};

export type AuditEvent = { id: string; at: WallTime; who: string; via: "web" | "telegram" | "ai" | "autopilot" | "system"; what: string };

/** (A5) `posts_planned`: the strategy agent (or the rule planner standing in) planned new idea posts. */
/** (R1) `trends_stopped`: trend reading stopped on a platform (a checkpoint, warning, login page or block). */
/** (R4) `comment_new`: a new comment on an own post waits with a suggested reply (or a flag); `rhythm_drop`: the
 *  posting rhythm dropped (once a week). */
/** (I1) `media_needed`: a planned post needs the owner's photo or video before it can go out. */
export type NotificationKind = "approval_waiting" | "publishing" | "token_expiring" | "publish_failed" | "published" | "posts_planned" | "trends_stopped" | "comment_new" | "rhythm_drop" | "media_needed";
export type Notification = { id: string; kind: NotificationKind; text: string; at: WallTime; read: boolean };

/* ---------- video ---------- */
/** One scene of a video: its times (seconds), the product it shows, the words on screen and the transition into it.
 *  (A8) `motion`: the camera's move; `sub`: the subtitle line (else `text`); `price`: the price shows on this scene
 *  (code writes it from the product, never the AI). */
export type VideoScene = { n: number; from: number; to: number; productId: string; text: string; transition: string; motion?: import("../rules/video").VideoMotion; sub?: string; price?: boolean };
export type MusicTrack = { title: string; mood: string; length: string; selected: boolean };
export type VideoTextStyle = "bold" | "clean" | "label";
export type VideoProject = {
  postId: string;
  title: string;
  lengthSec: number;
  ratio: string;
  template: string;
  templates: { key: string; description: string }[];
  scenes: VideoScene[];
  music: MusicTrack[];
  render: {
    state: "idle" | "rendering" | "done" | "failed";
    steps: string[];
    /** (A8) The render job while it runs (`ai.job`), its progress 0–100, the finished video, or why it failed. */
    jobId?: string | null;
    progress?: number;
    output?: import("../rules/video").VideoOutput | null;
    error?: string | null;
    /** (A8 browser test) The job is queued behind another video (renders run one at a time): no progress yet.
     *  (A8 re-test) Also while the job waits for the one-at-a-time render step. */
    waiting?: boolean;
    /** (A8 re-test) The render the post uses (its media id), when there is one: the studio says "On the post" for it,
     *  and a newer `output` is a candidate until it is used. */
    usedMediaId?: string | null;
  };
  /** (A8 browser test) The real API says whether the video engine is on: "off" (the AI off) makes a scene preview
   *  only, with no video file to use. Missing: the demo's simulation. */
  engine?: "on" | "off";
  textStyle?: VideoTextStyle;
  subtitles?: boolean;
  /** (A8) How the scene text was written (the AI, or the simple version and why) and the music mood. */
  storyboard?: import("../rules/video").StoryboardInfo | null;
};

/* ---------- agency and billing ---------- */
export type ClientWorkspace = {
  id: string;
  name: string;
  initials: string;
  color: string;
  waiting: number;
  failed: number;
  health: "ok" | "warn" | "danger";
  nextPostAt: WallTime | null;
  paused: boolean;
  usagePercent: number;
  country: string;
  currency: string;
  /** Business type (an onboarding starter id). */
  category?: string;
};

export type PlanId = "starter" | "growth" | "agency";
export type Plan = {
  id: PlanId;
  name: string;
  month: number;
  year: number;
  for: string;
  posts: number;
  workspaces: number;
  seats: number;
  popular?: boolean;
  features: string[];
  /** (B11a) What the plan unlocks (shared/rules/billing.ts GATES); the source of plan gating, never the feature texts. */
  gates: import("../rules/billing").Gate[];
};
export type Usage = { key: string; used: number; of: number };
/** (B11a) `kind`: the plan, an upgrade's pro-rata difference, or a top-up pack. */
export type Invoice = { id: string; date: DateOnly; amount: number; status: "paid" | "due" | "failed"; kind?: "subscription" | "proration" | "topup"; description?: string; /** (AD2) Paid back so far. */ refunded?: number };
/** (B11a) A one-time pack of extra posts: used after the plan's posts, unused ones carry over. */
export type TopupPack = { id: string; posts: number; price: number };
/** (B11a) What the workspace may do (from its subscription): the web shows locks, the trial banner and read-only. */
export type WorkspaceAccess = {
  state: import("../rules/billing").AccessState;
  gates: import("../rules/billing").Gate[];
  /** During the free trial: its last day (the first charge is then). */
  trialEndsOn: DateOnly | null;
  trialDaysLeft: number | null;
  readOnly: boolean;
};
export type Billing = {
  currency: string;
  locale: string;
  method: { kind: "card"; label: string; exp: string } | null;
  provider: string;
  taxNote: string;
  localNote: string;
  /** F12 additions (mock): billing cycle, billing email, renewal day, a cancel that takes effect at renewal. */
  cycle?: "month" | "year";
  email?: string;
  renewsOn?: DateOnly;
  cancelAt?: DateOnly | null;
};

/* ---------- onboarding ---------- */
/** `price` null (BT1): an example that has no price of its own (a feature of a plan). `description`, `billingPeriod`,
 *  `linkKind` (BT1): the plan's or feature's own fields, for a software business. */
export type StarterProduct = { id: string; name: string; category: string; price: number | null; detail: string; color: string; shape: string; tags: string[]; description?: string; billingPeriod?: BillingPeriod | null; linkKind?: LinkKind | null };
export type BusinessStarter = {
  id: string;
  label: string;
  /** (BT1) What this type sells. Missing = goods (every type before BT1). */
  productKind?: ProductKind;
  special: string[];
  buyers: string[];
  pick: { special: number[]; who: string; ages: number[]; buyers: number[] };
  /** Product ids from the demo catalogue (the demo business), or example products. */
  productIds?: string[];
  products?: StarterProduct[];
  sample: string;
  name?: string;
  colors?: string[];
  about?: string;
  audience?: string;
  hook?: Captions;
  facts?: Captions;
  emoji?: string;
  posts?: string[];
};
export type OnboardingData = {
  steps: string[];
  tones: { key: string; samples: Captions }[];
  pages: { name: string; type: string; followers: number; linkedHandle: string | null }[];
  telegramCode: string;
  who: string[];
  ages: string[];
  starters: BusinessStarter[];
};

export type Faq = { q: string; a: string };

/** What the owner filled in during onboarding (kept when they "save and finish later"). */
export type OnboardingDraft = {
  step: number;
  starterId: string;
  name: string;
  city: string;
  /** Country of the chosen region option. */
  country: string;
  captions: string[];
  special: string[];
  who: string;
  ages: string[];
  buyers: string[];
  /** Brand colours with their roles (one primary). Not asked in setup (owner 2026-12-24): a workspace without colours gets
   *  its business type's; empty = the workspace keeps the colours it has. */
  palette: BrandColor[];
  /** Colours found in the logo that the owner hasn't accepted or rejected yet. */
  suggested: string[];
  /** Only in drafts saved while setup still asked for a logo; finishing still saves it to the brand kit. */
  logo?: DraftLogo | null;
  /** Put the logo on generated images and videos (setup keeps the workspace's own setting). */
  logoAuto: boolean;
  tone: string;
  products: DraftProduct[];
  /** Platform id → the account picked in the official login. */
  accounts: Partial<Record<PlatformId, { name: string; handle: string; accountType: string; followers: number; note?: string }>>;
  telegram: boolean;
  modes: Partial<Record<PlatformId, PublishMode>>;
  /** (A1) The business's own website, optional; reading it suggests answers the owner confirms. */
  website?: string;
  /** (A1) A short description the owner kept from the website reading. */
  about?: string;
};
/** An uploaded logo. src is the stored file's address (the demo: a data URL); null means no file (the initials are used).
 *  mediaId / darkMediaId: the uploaded files (real API), saved to the brand kit when onboarding finishes. */
export type DraftLogo = { name: string; type: string; width: number; height: number; bytes: number; src: string | null; transparent: boolean; darkSrc?: string | null; mediaId?: string; darkMediaId?: string };
/** One photo of a product or a post. id is the media id (the demo: a local id); src the file's address (the demo: a small
 *  data URL); null means the example photo (drawn art). thumb is a small copy for lists. width/height: the uploaded
 *  file's pixels when known (the quality gate checks its shape against each platform). */
/** A product photo. `cutout` (A7 browser test): its cut-out, the edge check and the owner's choice for images (real API only). */
/** `kind` (A8 browser test): "video" for a video file (its `thumb` is the cover); missing = a photo. */
/** (V1, own videos) A video also carries what the server read from it: `seconds`, `bytes`, `mime` and the video
 *  `codec` (FFmpeg's name: "h264", "hevc"…), so the platform checks run in the editor too; `thumb` is its cover. */
export type ProductImage = { id: string; src: string | null; name: string; thumb?: string; width?: number; height?: number; kind?: "image" | "video"; cutout?: PhotoCutout; seconds?: number; bytes?: number; mime?: string; codec?: string };

/** An uploaded file (specs/backend/api.md, media). Not usable until `ready`; `rejected` says why in rejectReason. */
export type MediaAsset = {
  id: string;
  kind: "image" | "logo" | "video";
  status: "pending" | "scanning" | "ready" | "rejected";
  name: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  /** Address to show the file (signed on request; never a public bucket URL). */
  src: string;
  thumb: string;
  rejectReason: string | null;
  /** ISO instant. */
  createdAt: string;
  /** (V1) A video: its length in seconds and video codec, read by FFmpeg on upload (null = unknown). */
  seconds?: number | null;
  codec?: string | null;
};
export type DraftProduct = {
  key: string;
  catalogueId?: string;
  name: string;
  category: string;
  /** Typed by the owner. Never guessed; null until typed. */
  price: number | null;
  detail: string;
  color: string;
  shape: string | null;
  tags: string[];
  confirmed: string[];
  /** The first image is the main one. The image agent keeps the product's real look from these. */
  images: ProductImage[];
  source: "ai" | "manual";
  /** The AI is reading the photos. */
  analyzing?: boolean;
  ai?: ProductAi | null;
  description: string;
  /** "More product details": only what the owner types (never from the photo). */
  sizes: string;
  colors: string;
  availability: Availability;
  url: string;
  sku: string;
  /** (BT1) A plan or feature of a software business: the price's billing period and what `url` opens. */
  billingPeriod?: BillingPeriod | null;
  linkKind?: LinkKind | null;
};

/** One post of the first plan shown at the end of onboarding. */
export type PlanItem = {
  id: string;
  title: string;
  platforms: PlatformId[];
  format: Format;
  scheduledAt: WallTime;
  product: { name: string; color: string; shape: string } | null;
  /** (A5 re-test) The draft product the post is about (finishing links the post to it), its pillar, why it was planned,
   *  and who planned it (the strategy agent, or the rule planner with why it stood in). */
  productKey?: string | null;
  pillar?: string;
  why?: string;
  by?: "ai" | "rules";
  fallback?: "off" | "cap" | "failed" | null;
};
