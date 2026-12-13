# Platform plug-in contract

Every social platform is a plug-in with the same shape. The rest of ContentBee (UI, planner, quality gate, queue, analytics) talks only to the **platform registry** and this contract. It never names a platform directly.
The diagram is in `docs/architecture.html` §14, "Adding a new platform: the plug-in model".

## Status per platform
| Platform | id | Status | Notes |
|---|---|---|---|
| Facebook Pages | `facebook` | **first release** | Meta Graph API. Needs Page admin. Development mode (own accounts) needs no review; app review and business verification are needed to go Live. |
| Instagram | `instagram` | **first release** | Meta Graph API. Needs a Business or Creator account. Meta's pages say 50 or 100 API posts / 24h: the manifest plans for 50 and the backend reads `content_publishing_limit`. |
| TikTok | `tiktok` | later | Needs the Content Posting API audit (before that, posts are private only). |
| YouTube | `youtube` | later | Data API, daily quota. |
| LinkedIn | `linkedin` | later | Needs Community Management API approval. |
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
  requirements: string;              // what the owner needs before connecting
  status: "enabled" | "beta" | "coming_soon" | "off";
  accountTypes: AccountType[];       // "page" | "business_profile" | "channel" | "board" | "profile"
  formats: Format[];                 // "text" | "image" | "carousel" | "video" | "reel" | "story"
  text: { maxCaption: number; maxHashtags?: number; hashtagsAdvised?: number; linksClickable: boolean; textOnlyPosts: boolean };
  media: {
    image?: { ratios: string[]; maxMB: number; types: string[] };
    carousel?: { min: number; max: number };
    video?: { ratios: string[]; minSec: number; maxSec: number; maxMB: number };
  };
  limits: { postsPer24h?: number; notes?: string };
  oauth: { scopes: string[]; reviewRequired: boolean };
  cost: { model: "free" | "per_post"; note?: string };
  apiGaps: string[];                 // things only "assisted posting" can do
  docsCheckedOn: string;             // date the values were checked against official docs ("" = not checked yet)
  docs?: string[];                   // the official pages the values came from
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
  findExisting?(post, account, jobKey): Promise<PublishResult | null>; // (B7) platforms without an idempotency key
}
```

*(B7)* A failed `PublishResult` carries `errorClass` (`transient | permanent | auth | unknown`), an optional `code` (e.g. `token_expired`, `media_size`) and `retryAfterMs`; the engine decides retries from the class (`shared/rules/publishing.ts` `afterFailure`), never from the platform's words. A `publish` call that throws (no answer) is treated as `unknown`: the engine marks the job `outcome_unknown` and calls `findExisting(post, account, jobKey)` before trying again; an adapter whose platform has no idempotency key must implement it (Facebook, B8). `ConnectedAccount.secret` (`{access, refresh?}`) exists only on the server: `handleCallback` returns it, the engine encrypts it, and the browser never sees it. The mock adapter follows all of this: `mockControls.failNext` takes `"<platform>"` or `"<platform>:<class>"`.

## Registry
- `registry.list({ statuses?, includeMock?, switches? })` returns the manifests in display order, filtered by status and the workspace's feature switches (`false` hides a platform; `true` shows a `beta` one). `registry.enabled()` and `registry.comingSoon()` are shortcuts.
- `registry.manifest(id)` returns the manifest, `registry.get(id)` the adapter, `registry.register(adapter)` replaces one, and `registry.all()` lists everything (for the contract tests).
- UI rule: connect buttons, format pickers, preview frames, calendar filters and analytics tabs are all generated from `registry.list()`. A `coming_soon` platform shows a disabled card with a "Coming soon" label.

## Frontend phase (now)
- `packages/shared/src/platforms/` holds one folder per platform, containing only `manifest.ts`, plus the `mock` adapter that simulates connect, publish and status, including failures.
- Facebook and Instagram are `enabled` (limits checked in Meta's docs on 2026-12-09), and the other 6 are `coming_soon` with first-sketch values (`docsCheckedOn: ""`); check them in the official docs before a platform moves to `beta`.
- The contract suite is `packages/shared/src/platforms/__tests__/contract.test.ts`. It runs for every manifest, including `mock`, and checks the manifest shape, a media spec for every media format listed, validation, OAuth state and refused permission, idempotent publish, clear failures and retry, and metrics.

## Adding a platform (checklist)
1. Create the developer app and request permissions on the platform.
2. Add `platforms/<id>/` with the manifest and adapter.
3. Fill the manifest from the official docs and set `docsCheckedOn`.
4. Run the shared contract test suite. Every plug-in must pass the same tests.
5. Set the status to `beta` for test workspaces.
6. After the platform's app review passes, set the status to `enabled`.
7. Update the status table above and `../STATUS.md`.
