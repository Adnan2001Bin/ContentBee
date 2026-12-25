# Platform plug-in contract

Every social platform is a plug-in with the same shape. The rest of ContentBee (UI, planner, quality gate, queue, analytics) talks only to the **platform registry** and this contract. It never names a platform directly.
The diagram is in `docs/architecture.html` §14, "Adding a new platform: the plug-in model".

## Status per platform
| Platform | id | Status | Notes |
|---|---|---|---|
| Facebook Pages | `facebook` | **first release** (adapter built B8) | Meta Graph API v27.0 (`packages/platforms-server/src/meta/facebook.ts`). Needs Page admin. Development mode (own accounts) needs no review; app review and business verification are needed to go Live. |
| Instagram | `instagram` | **first release** (adapter built B8) | Meta Graph API v27.0 container flow (`meta/instagram.ts`). Needs a Business or Creator account. Meta's pages say 50 or 100 API posts / 24h: the manifest plans for 50 and the engine reads the live `content_publishing_limit` (`quota()`). Carousel max 10 (Meta's pages say 10 and 20; 10 is safe). |
| TikTok | `tiktok` | later | Needs the Content Posting API audit (before that, posts are private only). |
| YouTube | `youtube` | later | Data API, daily quota. |
| LinkedIn | `linkedin` | **enabled, opt-in** (LI1, 2026-12-25; live test pending) | A Company Page the person administers, or their own profile. Only route: the customer's own browser (`routes: ["browser"]`, owner decision 2026-12-25). The official API (developer app verified, Community Management API still to be requested) is a later route of this same plug-in. |
| Pinterest | `pinterest` | later | Needs standard access. |
| Threads | `threads` | later | Meta app review. |
| X | `x` | later | Paid pay-per-use API. |
| Mock | `mock` | always (dev/test) | Fake responses for the frontend and tests. |

## Manifest (static data the UI and planner read)
```ts
type PlatformManifest = {
  id: PlatformId;                    // "facebook" | "instagram" | ... | "mock"
  name: string;                      // "Instagram"
  icon: string;                      // SVG path data on a 24px viewBox, drawn as a stroke
  color: string; iconBackground?: string;  // tile colour (a CSS gradient is allowed)
  order: number;                     // display order in lists
  accountLabel: string;              // "Page", "Business account", ...
  // (LI1, 2026-12-25) a label per account type, where a business may post as more than one kind of account
  // (LinkedIn: page "Company Page", profile "Personal profile"). Missing = accountLabel for all of them.
  accountLabels?: Partial<Record<AccountType, string>>;
  // (LI1) a platform not every business uses: it joins a workspace's posts, plans, filters and settings only once the
  // workspace has an account there (shared/rules/workspace-platforms.ts). Missing = part of every workspace.
  optIn?: boolean;
  requirements: string;              // what the owner needs before connecting
  status: "enabled" | "beta" | "coming_soon" | "off";
  accountTypes: AccountType[];       // "page" | "business_profile" | "channel" | "board" | "profile"
  formats: Format[];                 // "text" | "image" | "carousel" | "video" | "reel" | "story"
  text: { maxCaption: number; maxHashtags?: number; hashtagsAdvised?: number; linksClickable: boolean; textOnlyPosts: boolean };
  // (LI1) how to write here when readers expect something else than a short social caption: the AI writer gets it for this
  // platform's captions only (ai/architecture.md §32). `tone` is English for the prompt and never names a business;
  // `chars`: about how long a caption is (max stays under maxCaption). Missing = the writer's own rules.
  writing?: { tone: string; chars: { min: number; max: number } };
  // (LI1) this platform's own starting hours (local, best first) instead of the business type's, until the workspace has
  // numbers of its own; which days are working days comes from the market pack, never from here
  startingHours?: { workdays: number[]; daysOff: number[] };
  media: {
    image?: { ratios: string[]; maxMB: number; types: string[]; minWidth?: number; maxEdge?: number; safe?: { top: number; bottom: number; side: number } }; // safe: shares kept free of words on tall images (A7.5)
    // (I1, 2026-12-24) the owner's photo is posted exactly as uploaded, so these are checked, never fixed: `ratios` (two
    // values = the allowed range, e.g. Instagram "4:5".."1.91:1"), `maxMB`, `types`, `minWidth` (px; Instagram 320) and
    // `maxEdge` (px, the longest side). A photo outside them gets a plain warning naming the platform and what it needs
    // (shared/rules/own-photo.ts); one the platform would refuse fails that platform's publish with the same sentence.
    // `text.textOnlyPosts` (+ the "text" format) decides where "Approve as text post" can send a post without media.
    // (LI1) `image.crops: true`: the platform takes any other shape too and crops it to fit, so an odd shape is a
    // warning ("LinkedIn will crop this photo"), never a refusal.
    carousel?: { min: number; max: number };
    video?: { ratios: string[]; minSec: number; maxSec: number; maxMB: number };
    // (V1, 2026-12-20) the owner's own video per placement: shapes (or a range "1:100".."10:1"), advised shapes (a tip,
    // not a failure), length, size, containers ("mp4", "mov") and codecs ("h264", "hevc"…). Pure checks with friendly
    // fixes in shared/rules/own-video.ts; validateAgainstManifest uses the placement's rule. Re-checked before B12.
    videoFormats?: Partial<Record<Format, { ratios: string[]; advised?: string[]; minSec: number; maxSec: number; maxMB: number; containers?: string[]; codecs?: string[] }>>;
  };
  limits: { postsPer24h?: number; notes?: string };
  oauth: { scopes: string[]; reviewRequired: boolean };
  cost: { model: "free" | "per_post"; note?: string };
  apiGaps: string[];                 // things only "assisted posting" can do
  docsCheckedOn: string;             // date the values were checked against official docs ("" = not checked yet)
  docs?: string[];                   // the official pages the values came from
  // (X1, 2026-12-21) publishing routes this plug-in supports ("api" when missing) and, for the browser route, the
  // formats the ContentBee extension's drivers can post and the page it starts from (platforms/browser-extension.md)
  routes?: ("api" | "browser")[];
  // (R1–R4) trends / insights / comments: what the extension may read there, and answers to comments a person approved.
  // (LI1) notice: connecting an account needs this platform's OWN risk notice accepted first (before that the extension
  // never opens it for the workspace); rulesUrl: the platform's page that says what it forbids, linked from the notice.
  browser?: { formats: Format[]; homeUrl: string; trends?: ("hashtag" | "explore" | "competitor")[]; insights?: boolean; comments?: boolean; notice?: boolean; rulesUrl?: string };
};
```
The values must come from the platform's current official docs and be dated in `docsCheckedOn`.

## Adapter (behaviour; real API calls only in the backend phase)
```ts
interface PlatformAdapter {
  manifest: PlatformManifest;
  connect(workspaceId): Promise<{ redirectUrl: string; state: string }>; // start OAuth
  handleCallback(code, state): Promise<ConnectedAccount[]>;          // the accounts the owner can pick
  refresh(account): Promise<TokenStatus>;
  disconnect(account): Promise<void>;
  validate(post: PlatformPost): ValidationResult;                   // checks against the manifest
  prepareMedia(post): Promise<PreparedMedia>;                        // resize, convert, chunk or temp link
  publish(post, account, jobKey): Promise<PublishResult>;            // idempotent: the same jobKey never posts twice
  status(publishId): Promise<"processing" | "published" | "failed">;
  metrics(postRef): Promise<PostMetrics>;
  /** (B10, optional) One local day of the whole account: followers at the end of the day, people reached,
   *  interactions, link/button clicks (0 = not given). Missing = rollups use the posts' own numbers. */
  accountMetrics?(account, from: Date, to: Date): Promise<AccountMetrics>;
  findExisting?(post, account, jobKey, ctx?): Promise<PublishResult | null>; // (B7) platforms without an idempotency key
  // (B8) optional, for platforms that upload first and publish later (Instagram containers, Facebook Reels):
  upload?(post, prepared, account, jobKey): Promise<UploadResult>;   // → { ok, upload: { ref, parts? } }; the engine saves it in the checkpoint
  uploadStatus?(upload, account): Promise<UploadState>;              // processing | ready | failed | expired
  quota?(account): Promise<Quota | null>;                            // live posting allowance { used, limit }
}
```
*(B8)* `publish(post, account, jobKey, ctx)` gets `ctx.prepared`, `ctx.upload` and `ctx.calledAt`; `status`, `metrics` and `refresh` get the stored account (with its decrypted `secret`). `ConnectedAccount.ownerId` is the platform user who logged in (kept as `social_accounts.platform_user_id` for data-deletion requests, never sent to the browser). A failed result with code `rate_limited` / `app_rate_limited` closes the engine's rate gate instead of using a try; `upload_expired` makes the engine upload again. Shared errors and the simulated-login host live in `shared/platforms/errors.ts`.
*(B8)* **Contract suite:** `shared/platforms/testing/contract-suite.ts` (`pluginContract`) runs for every registry manifest with the mock adapter, and in `platforms-server` for Facebook and Instagram over the recorded-response Graph fake (`@contentbee/platforms-server/testing`: `fakeMeta()`, `fakeAccount()`). A new platform adds its adapter to that suite.

*(B7)* A failed `PublishResult` carries `errorClass` (`transient | permanent | auth | unknown`), an optional `code` (e.g. `token_expired`, `media_size`) and `retryAfterMs`; the engine decides retries from the class (`shared/rules/publishing.ts` `afterFailure`), never from the platform's words. A `publish` call that throws (no answer) is treated as `unknown`: the engine marks the job `outcome_unknown` and calls `findExisting(post, account, jobKey)` before trying again; an adapter whose platform has no idempotency key must implement it (Facebook, B8). `ConnectedAccount.secret` (`{access, refresh?}`) exists only on the server: `handleCallback` returns it, the engine encrypts it, and the browser never sees it. The mock adapter follows all of this: `mockControls.failNext` takes `"<platform>"` or `"<platform>:<class>"`.

*(X1)* **Browser route.** When a workspace's route is `browser` and the manifest lists `"browser"` in `routes`, the engine uses the browser adapter (`packages/engine/src/browser.ts`) instead of the plug-in's server adapter: it implements the same interface by sending jobs to the customer's browser (publish, a `check` for `findExisting`, `readMetrics`), and `validate` also refuses formats outside `browser.formats`. `findExisting` may now answer a failed result (the check couldn't run); the engine then keeps the "called publish" mark so the next try looks again before it posts. A failed result of class `unknown` (the browser stopped after pressing Post) also keeps the mark. A new plug-in that wants the browser route adds `routes`, `browser`, its host list in `browser-protocol.ts` and a driver in `apps/extension/src/drivers/<id>/`.

*(LI1)* **A platform whose only route is the browser** (`routes: ["browser"]`): `platformRoute` answers `browser` for it whatever the workspace's own setting is, so its posts never wait for an official connection and never reach the mock adapter; when the server's browser route is off they wait as `browser_off`. Connecting it starts no OAuth (`startConnect` refuses it with a sentence that points to the browser); the app connects it through the extension (`browser-extension.md` §12). `PLATFORM_MIN_VERSION` in `browser-protocol.ts` holds the first extension version that knows a platform; an older one refuses any message that names it, so it is never sent one: **deploy the server before the extension**.

*(LI1)* **Formats another platform names differently** (`shared/platforms/formats.ts`): a post has one format for all its platforms. Where a platform has no Reels, a Reel is posted as an ordinary video (`formatOn`); where it can't take a post at all (a story), the post goes to the others (`fitPlatforms`). The standard platforms decide which formats a week is planned with (`planFormats`), so connecting an opt-in one never takes a format away; the editor, the checks and the engine use the same helpers.

## Registry
- `registry.list({ statuses?, includeMock?, switches? })` returns the manifests in display order, filtered by status and the workspace's feature switches (`false` hides a platform; `true` shows a `beta` one). `registry.enabled()` and `registry.comingSoon()` are shortcuts.
- `registry.manifest(id)` returns the manifest, `registry.get(id)` the adapter, `registry.register(adapter)` replaces one, and `registry.all()` lists everything (for the contract tests).
- UI rule: connect buttons, format pickers, preview frames, calendar filters and analytics tabs are all generated from `registry.list()`. A `coming_soon` platform shows a disabled card with a "Coming soon" label.
- *(LI1)* **Which platforms a workspace works with** (`shared/rules/workspace-platforms.ts`, web hook `useWorkPlatforms`, `accountsRepo.workPlatforms` in the API and the worker): every enabled platform, except an `optIn` one until the workspace has an account there. New posts, plans, campaigns, Automation and the settings use this list; lists of old posts keep a platform their data still has (`platformsInUse`). A workspace whose only accounts are on opt-in platforms works with those alone. The places to **connect** something (setup, Accounts) always list every enabled platform.

## Frontend phase (now)
- `packages/shared/src/platforms/` holds one folder per platform, containing only `manifest.ts`, plus the `mock` adapter that simulates connect, publish and status, including failures.
- Facebook and Instagram are `enabled` (limits checked in Meta's docs on 2026-12-09), LinkedIn since LI1 (limits checked on LinkedIn's help pages on 2026-12-25), and the other 5 are `coming_soon` with first-sketch values (`docsCheckedOn: ""`); check them in the official docs before a platform moves to `beta`.
- The contract suite is `packages/shared/src/platforms/__tests__/contract.test.ts`. It runs for every manifest, including `mock`, and checks the manifest shape, a media spec for every media format listed, validation, OAuth state and refused permission, idempotent publish, clear failures and retry, and metrics.

## Adding a platform (checklist)
1. Create the developer app and request permissions on the platform.
2. Add `platforms/<id>/` with the manifest and adapter.
3. Fill the manifest from the official docs and set `docsCheckedOn`.
4. Run the shared contract test suite. Every plug-in must pass the same tests.
5. Set the status to `beta` for test workspaces.
6. After the platform's app review passes, set the status to `enabled`.
7. Update the status table above and `../STATUS.md`.
8. *(LI1)* A platform on the browser route also needs: its hosts, picture hosts, formats and first extension version in `browser-protocol.ts`, a driver folder with all selectors in one file, fake pages for the driver tests, a new extension version with its host permission (`STORE.md`, `PRIVACY.md`), and, when its rules forbid automation, `browser.notice` + `browser.rulesUrl`.
