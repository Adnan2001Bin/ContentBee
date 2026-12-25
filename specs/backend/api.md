# API (REST, `/v1`)

One endpoint for every function in the mock API (`apps/web/src/mocks/api`). The web client keeps the same `api.<area>.<function>` names; the real client turns each call into the HTTP request below. Related: [architecture.md](architecture.md) §5 and §8, [security.md](security.md).

## 1. Conventions
- **Base:** `/v1`, JSON, UTF-8. Same origin as the web app (architecture §3). Cookie session (`HttpOnly`, `Secure`, `SameSite=Lax`).
- **Workspace:** every authenticated request except the account/workspace-list ones carries `X-Workspace: <workspace id>`. The server checks the user is an active member. Never in the body.
- **Mutations** require the header `X-CB-CSRF: 1` plus an `Origin` that matches the app (security.md §4). **Idempotency:** `Idempotency-Key: <uuid>` is accepted on `POST`s that create things or cost money (`posts.create`, `publishing.publishNow`, `billing.*`, `products.create`, `video.render`); the same key returns the first result for 24 h.
- **Times** are workspace wall time strings (`"2026-04-06T20:00"`), dates `"2026-04-06"`; instants (token expiry from a platform) are ISO strings with `Z`, as in the mock.
- **Lists** return arrays (as the mock does). Posts take filters in the query string; no pagination until a list can pass ~500 rows (posts and audit then get `?cursor=`/`limit`).
- **Concurrency:** posts have `version`; updates send `If-Match: <version>`; a stale one returns `conflict`.
- **Roles** use the shared `can(role, action)` table: `any` (every active member, including viewer), `edit` (owner, editor), `approve` (owner, approver), `publish` (owner), `manage` (owner). "Autopilot" and system jobs write as `via: autopilot|system`, not as a member.
- **Errors** (one shape, mapped to the mock's `ApiError`):
```json
{ "error": { "code": "invalid", "message": "Give the product a name.", "fields": { "name": "required" } } }
```
| `code` | HTTP | Meaning |
|---|---|---|
| `invalid` | 400 / 422 | Validation failed, or a rule refused (quality checks, past date). `fields` optional. |
| `unauthenticated` | 401 | No or expired session. *(new)* |
| `permission_denied` | 403 | Role can't, or not a member of the workspace. Message text comes from `forbiddenText`. |
| `not_found` | 404 | Missing, **or in another workspace** (never reveal that it exists). |
| `conflict` | 409 | Wrong state (post not in review), stale `If-Match`, duplicate email. |
| `plan_limit` | 402 | Usage or plan limit reached. *(new)* |
| `rate_limited` | 429 | `Retry-After` header set. *(new)* |
| `network` | 5xx / no response | Client-side: also used for timeouts. The server's 5xx body is `{ "error": { "code": "network", "message": "We couldn't reach ContentBee…" } }`. |
Messages are the plain-language sentences the mock already uses.

## 2. Endpoint map

Legend — **Chunk** is where the area switches from mock to real. **Mock-only** functions stay in the mock (scenario panel / demo) and have no endpoint.

### 2.1 Auth and session (B3)
| Mock call | Endpoint | Role | Errors / notes |
|---|---|---|---|
| `auth.logIn({email,password,invite?})` | `POST /v1/auth/sign-in/email` (Better Auth) | public | `invalid` "That email and password don't match." (same for an unknown email); `rate_limited` (10 tries / 10 min per IP + email). With `invite` the client then calls `POST /v1/invites/accept`. |
| `auth.signUp({name,email,password,invite?})` | `POST /v1/auth/sign-up/email` (+ `timezone`, `locale` from the browser) | public | `invalid` weak password (`rules/password.ts`: 10+ characters, not common, not the email or name); `conflict` "There's already an account with this email." (B3: accepted enumeration risk, rate limited). Signs in at once and sends a verification email. Creates a `setup` workspace (region guessed from time zone / locale) + owner member, or with a valid `invite` joins that workspace instead. |
| `auth.sendLink(email)` | `POST /v1/auth/request-password-reset` `{email, redirectTo:"/reset-password"}` | public | Always answers the same; the link is `/v1/auth/reset-password/:token` → `/reset-password?token=…`; `redirectTo` must be a path on our site. Magic-link log-in is not built. |
| *(new)* `auth.resetPassword({token,password})` | `POST /v1/auth/reset-password` `{token,newPassword}` | public | same password rules; the token works once, for 1 h; ends every session of that user |
| `auth.google(mode, {invite?,plan?,next?})` | `POST /v1/auth/sign-in/social` `{mode, invite?, plan?, next?, timezone?, locale?}` → `{url}` (G1, our wrapper around Better Auth) | public | `not_found` when Google sign-in is off ("Google sign-in isn't switched on…"); `invalid` unknown fields (strict: no `callbackURL`, `scopes`, `idToken`, `additionalData`); `rate_limited` (10 / 10 min per IP). The server builds the return pages itself (`/auth/google?plan&next&ws[&new=1]`, errors to `/login` or `/signup` with `invite`/`plan`), keeps the region hints and invite in the OAuth state (`serverContext`) and answers Google's URL (openid email profile, PKCE, `prompt=select_account`); the client goes there. |
| *(new, G1)* Google's return | `GET /v1/auth/callback/google?code&state` (Google sends the browser) | public | 30 / 10 min per IP. Success → `/auth/google…` (new user: `new=1`); failure → the error page + `?error=<code>`: `access_denied` (cancelled), `google_email_not_verified`, `invite_email_mismatch`, `account_not_linked` (email user whose email isn't confirmed), `state_mismatch`/`invalid_code`/…; Google off → `/login?error=google_off`. |
| *(new, G1)* `auth.googleDone({workspace?})` | none: `GET /v1/session` (with `X-Workspace` = the invited workspace) | any | the `/auth/google` page: where to go next, like sign-up (`/start`, `/onboarding`, `/app` or the `next` app page) |
| *(new, G1)* `auth.options()` | `GET /v1/auth/options` → `{google}` | public | the login page hides "Continue with Google" when false |
| *(new, G1)* `auth.logins()` | `GET /v1/auth/logins` → `{email, password, google, googleOn}` | any signed-in | Settings → Your login |
| *(new, G1)* `auth.unlinkGoogle()` | `POST /v1/auth/unlink-google` | any signed-in | `not_found` Google isn't linked; `invalid` "Set a password first…" (never the last way in). Better Auth's own `link-social`, `unlink-account`, `list-accounts`, `account-info`, `get-access-token`, `refresh-token` answer `not_found`. |
| *(new)* `auth.logOut()` | `POST /v1/auth/sign-out` | any | ends this session; the client forgets the active workspace |
| *(AD1)* `auth.logIn(…)` with two-step login on | `POST /v1/auth/sign-in/email` → `{twoFactorRedirect: true, twoFactorMethods}` (no session yet) | public | the client answers `{twoFactor: true}`; the login page asks for the code |
| *(AD1)* `auth.verifyTwoFactor({code, invite?})` | 6 digits → `POST /v1/auth/two-factor/verify-totp` `{code}`; a backup code → `POST /v1/auth/two-factor/verify-backup-code` `{code}` (our wrappers around Better Auth) | public (the sign-in's two-step cookie) | `invalid` wrong code; sets the session cookie, drops the token from the JSON, ignores "trust this device"; a staff session is marked as passed. Better Auth's other two-factor routes answer 404 |
| *(new)* verify email | `GET /v1/auth/verify-email?token=…` (link in the email) | public | B3 sends with a console sender, B11 with the real one; B8 requires a verified email before connecting accounts |
| `session.me()` | `GET /v1/session` → `{ user, member, workspace{id,name,status}, workspaces[] }` | account | `unauthenticated`. Uses `X-Workspace` when it names a workspace of this person, else their first one. Creates a setup workspace if the person has none. |
| `session.signInAs(id)` | — | **mock-only** | demo role switcher (real client: `invalid`) |
| `clients.switchTo(id)` | none: the client calls `GET /v1/workspace` with the new `X-Workspace`, then keeps it (`localStorage cb:workspace`) | any | the server checks membership on every request |

### 2.2 Workspace, team, settings (B3 core, B4 rest)
| Mock call | Endpoint | Role | Notes |
|---|---|---|---|
| `clock.now()` | `GET /v1/clock` | any | server time in the workspace zone |
| `workspace.get()` | `GET /v1/workspace` | any | |
| `workspace.update(patch)` | `PATCH /v1/workspace` | manage | autosave: partial patch, empty name refused; audit |
| `workspace.setMode(platform, mode)` | `PUT /v1/workspace/modes/:platform` | publish | platform must be enabled in the registry |
| `workspace.pause(until)` / `resume()` | `POST /v1/workspace/pause` `{until}` / `DELETE /v1/workspace/pause` | publish | `until` = wall time or `"forever"` |
| `members.list()` | `GET /v1/members` | any | |
| `members.invite({email,role,telegram})` | `POST /v1/members/invites` | manage | `conflict` already a member; plan seat limit → `plan_limit`; sends email (B11) |
| `members.resend(id)` | `POST /v1/members/:id/resend` | manage | |
| `members.setRole(id, role)` | `PATCH /v1/members/:id` | manage | never to/from `owner` here |
| `members.remove(id)` | `DELETE /v1/members/:id` | manage | can't remove the last owner |
| `members.transferOwnership(id)` | `POST /v1/members/:id/transfer-ownership` | manage | one transaction; audit |
| `members.setTelegram(id, linked)` | `DELETE /v1/members/:id/telegram` (unlink; A6 real-bot test: the chat is told "no longer linked to <workspace>", best effort); linking is by code (2.9) | manage or self | real client: linking from here answers `invalid` (use the Telegram page) |
| *(new)* accept invite | `POST /v1/invites/accept` `{token}` → `{workspaceId}` | account | `not_found` unknown, used or expired (7 days); `conflict` the invite is for another email |
| `settings.get()` | `GET /v1/settings` → `{notify, quietHours}` of the current member | any | |
| `settings.saveWorkspace(patch, what)` | `PATCH /v1/workspace` (same as update; `what` goes to the audit text) | manage | B4: also takes `region` (time zone, currency, locale, time format, week start; checked with `Intl`); country and market are ignored here |
| `settings.setCountry(country)` | `PUT /v1/workspace/region` | manage | recomputes timezone/currency/locale from the market pack; posts keep their instants |
| `settings.setNotify(key, channel, on)` | `PUT /v1/settings/notify` | any (own) | |
| `settings.setQuietHours(q)` | `PUT /v1/settings/quiet-hours` | any (own) | |
| `settings.exportAll()` | B4: `POST /v1/settings/export` → `{filename, data}` (workspace, team, products, audit) · B12: `POST /v1/data-requests` `{kind:"export"}` → `202`; `GET /v1/data-requests/:id` | manage | B12: a job builds a ZIP in storage, emails a link |
| `settings.disconnectAll()` | (B7) the real client disconnects each account with `DELETE /v1/accounts/:id` | manage | `held` = upcoming posts that now wait for a login |
| `settings.deleteWorkspace(confirmName)` | B4: `POST /v1/settings/delete-workspace` `{confirmName}` → `{deleted, now, nowId}` · B12: also a `data_requests` row | manage | `invalid` if the name differs; `conflict` for the person's only workspace; status `deletion_pending`, `deletion_at` = +14 days, members lose access at once; hard delete in B12 (security.md §7) |
| `audit.list()` | `GET /v1/audit?limit` (B4; `cursor` when it passes ~500 rows) | any | `via` may be `system` |
| `notifications.list()` / `markAllRead()` | `GET /v1/notifications` / `POST /v1/notifications/read-all` | any | the workspace's (member null) and the caller's own |
| `clients.list()` / `overview()` | `GET /v1/clients` (account: every workspace the person belongs to, for the switcher) / `GET /v1/clients/overview` (the agency and the clients it manages, with the plan's workspace limit) | any | waiting / failed counts; health `danger` with posts on hold, `warn` with failed posts |
| `clients.create(input)` | `POST /v1/clients` | manage | `plan_limit` when the agency (its own workspace + managed clients) is at the plan's limit; region from the country; the caller becomes owner; optional approver invite; audit in both workspaces |
| `regions.list()` | `GET /v1/regions` | public | `markets.regions()` (enabled packs); cacheable |
| `faq.list()` | `GET /v1/public/faq` | public | static content, `Cache-Control` |
| `marketing.showcase()` | `GET /v1/public/showcase` (or a static JSON file) | public | static demo content for the landing page |
| `plans.list()` *(new, B4)* | `GET /v1/public/plans` → `{plans, billing:{currency,locale,taxNote,localNote}}` | public | the pricing page and sign-up; `billing.get` stays for signed-in |

### 2.3 Business brain, products, media (B4 brain, B5 media)
| Mock call | Endpoint | Role | Notes |
|---|---|---|---|
| `products.list()` / `get(id)` | `GET /v1/products` / `GET /v1/products/:id` | any | `deleted_at is null` |
| `products.create(input)` | `POST /v1/products` | edit | name required; price ≥ 0 or unknown; (BT1) `billingPeriod`, `linkKind` only for a software business (below) |
| `products.update(id, patch)` | `PATCH /v1/products/:id` | edit | |
| `products.remove(id)` | `DELETE /v1/products/:id` | edit | soft delete (Undo) |
| `products.restore(product, index)` | `POST /v1/products/:id/restore` | edit | back in its old place (list = newest added first); a second call is harmless |
| `products.analysePhoto(n, mediaId?)` | `POST /v1/products/analyse-photo` `{n, mediaId?}` (the photo must be a ready image of this workspace) | edit | AI stand-in until Phase 4; **never returns price or stock** (the stand-in suggests sizes like the mock) |
| *(new)* brand kit | `GET/PUT /v1/brand-kit` | any / edit | the kit is part of `workspace.get()` in the mock; the real client merges the two |
| `products.photoCutout(mediaId)` (A7 browser test) | `POST /v1/products/photos/:mediaId/cutout` → `PhotoCutout` | edit (30/hour) | the main photo's cut-out for "Is this only your product?": the kept one or made now (once per photo, metered `image.cutout`, the A7 fallbacks give `note` and `src: null`); AI off → `available: false` with the note; another workspace's photo → 404 |
| `products.setCutoutChoice(mediaId, choice)` (A7 browser test) | `PUT /v1/products/photos/:mediaId/cutout-choice` `{choice: "cutout"|"framed"|null}` → `PhotoCutout` | edit | saved on the photo (`media_assets.cutout_choice`), audited `media.cutout_choice`; null = the edge check decides; every image path follows it |
| `media.upload(file, kind)` (B5) | `POST /v1/media/uploads` `{kind,name,mime,bytes}` → `{media, upload:{url,method:"PUT",headers,expiresAt}}`; the browser PUTs the file **straight to storage** with exactly those headers (the signature fixes `Content-Type`; 10 min); then `POST /v1/media/:id/complete` → the ready `MediaAsset` | edit (120/hour) | type and size checked at start (`shared/rules/media.ts`, `invalid`); complete reads the bytes: type from content, sharp re-encode (EXIF gone, upright, ≤ 4096 px, PNG only for alpha/logos), WebP thumbnail 480 px, ClamAV for videos when `CLAMAV_HOST` is set; a refused file → `invalid` with the reason, row `rejected`; same bytes again → the first asset (sha256). Complete is idempotent; before the PUT → `invalid` "We didn't receive the file" (V1) a video is read with FFmpeg on complete (length, width/height after rotation, codec; refused with "We couldn't read this video. Save it as an MP4 and upload it again." when it can't be read), stored as uploaded, and gets a WebP cover as its `thumb`; `MediaAsset.seconds`/`codec` |
| `media.get(id)` / `media.list(kind?)` | `GET /v1/media/:id`, `GET /v1/media?kind&limit` | member | the library: ready uploads, newest first |
| `media.remove(id)` | `DELETE /v1/media/:id` | edit | soft delete; the brand logo in use → `conflict`; files go at cleanup |
| *(img src)* | `GET /v1/media/:id/file?w=<workspace>[&v=thumb|cutout]` (`cutout`: the photo's kept cut-out PNG, 404 if none) | member | **302** to a 15-minute signed storage URL, `cache-control: private, max-age=600`. A stable address for `<img>` (no `X-Workspace` header possible), so the workspace comes from `?w=`; membership is still checked with the session cookie |
| *(platforms, B7+)* | `GET /v1/public/media/:token` | public | 302 to the file while the link lives (30 min, token stored as a hash); then `not_found`. Made by `createPublicLink` for platforms that pull media (Instagram) |
| `onboarding.uploadPhoto(file)` / `uploadLogo(logo, file)` | the media endpoints above | edit | the draft holds `{id, src, name}` refs and `logo.mediaId`/`darkMediaId`, not files: the draft limit is back to 1 MB. Finish attaches ready photos to products and the logo to the brand kit (anything not ready or from another workspace is ignored). Setup asks for no logo since 2026-12-24, so no screen calls `uploadLogo`; it stays for drafts and the image engine |
| `products.*` `images` | product `images: {id,src,thumb,name,cutout?}[]` out (`cutout`: `PhotoCutout`, A7 browser test); `images: mediaId[]` (≤ 8, order = main first) in | edit | each id must be a ready image of this workspace, else `invalid`; (BT1) a software business's plan or feature takes ready videos too (`kind: "video"`, `seconds` out) |
| `workspace.update({brand:{logo, logoDark}})` | `PATCH /v1/workspace` `brand.logo: {id} \| null` | edit | the logo must be a ready logo/image of this workspace |
| `onboarding.get()` | `GET /v1/onboarding` → `{steps,tones,pages,telegramCode,who,ages,starters,draft}` | any | starters and tones are static content in `shared` |
| `onboarding.toneSamples(starterId, country, product?)` | `GET /v1/onboarding/tone-samples?starter&country&product?&price?&billingPeriod?&linkKind?` | any | a fixed example per tone about the business's own first product (price only if given) or a neutral placeholder without a price |
| `onboarding.analysePhotos(starterId)` / `recognisePhotos(...)` | `POST /v1/onboarding/analyse-photos` `{starterId, groups?, offset}` | edit | stand-in (`shared/rules/onboarding-content.ts`); never a price |
| `onboarding.saveDraft(d)` / `autosave(d)` | `PUT /v1/onboarding/draft` | edit | whole draft, last write wins; debounced by the client |
| `onboarding.firstPlan(d)` | `POST /v1/onboarding/first-plan` | edit | B4: the shared rule-based stand-in (the workspace's own week if it has one); B6 makes real posts; (A5 re-test) with the AI on, the strategy agent plans from the draft (rule planner as fallback, `fallback` on each item); the plan is kept with the draft and `finish` writes exactly it (products linked by draft key, pillar, reason) |
| `onboarding.finish(d)` | `POST /v1/onboarding/finish` | manage | one transaction: workspace fields, region, languages, brand kit, products (also the kept example products), modes; deletes the draft; sets `active`. Accounts (B8), Telegram (B9), logo file (B5) and first-plan posts (B6) join later |

### 2.4 Planning (B6)
| Mock call | Endpoint | Role | Notes |
|---|---|---|---|
| `campaigns.list()` / `get(id)` | `GET /v1/campaigns` / `GET /v1/campaigns/:id` | any | derived counts; (A4 fix) `status` from the dates (`campaignStatusOn`: draft before the start, active to the end, then finished) |
| `campaigns.propose(input)` | `POST /v1/campaigns/propose` | edit | (A5) `202` + `AiJob` `plan.campaign` (mode propose): the strategy agent fills the slots code laid out; result `{by, fallback, proposals}`; nothing saved; AI off → finished job with the rule planner's plan |
| `campaigns.create(input, proposals?)` | `POST /v1/campaigns` | edit | creates the campaign + idea posts in one transaction; (A5) a sent-back plan is checked by code: steps on dates that fit the campaign (`stepFitsDate`), the campaign's own products not out of stock, no offer the name and goal don't set (422) |
| `campaigns.update(id, patch)` | `PATCH /v1/campaigns/:id` | edit | `paused` holds the campaign's posts |
| `campaigns.duplicate(id)` | `POST /v1/campaigns/:id/duplicate` | edit | |
| `campaigns.fillSlots(id)` | `POST /v1/campaigns/:id/fill-slots` | edit | (A5) `202` + `AiJob` `plan.campaign` (mode fill); result `{by, fallback, postIds, count}`; 404 right away for an unknown campaign |
| `research.get()` | `GET /v1/research` | any | events from the market pack's holiday rules, linked to a campaign whose name holds the event's name |
| `research.run()` | `POST /v1/research/run` | edit | A4: `202` + `AiJob` (`research.run`; a repeat while it runs returns it; 6/min; `plan_limit` on a cap); AI off → an already finished job with the simple version. The client follows `ai.job`, then reads `research.get` |
| `research.toggleFinding(id)` / `toggleIdea(idea)` / `addTopIdeas()` | `POST /v1/research/findings/:id/plan` / `POST /v1/research/ideas/plan` `{idea}` / `POST /v1/research/top-ideas` | edit | toggle → `boolean` (in plan now); creates the idea post or removes it if still an idea; top-ideas → how many were added |
| `posts.list(filter)` | `GET /v1/posts?status&platform&campaignId&from&to` | any | `status` is a comma list; `from`/`to` a day or a wall time (from inclusive, to exclusive) |
| `posts.get(id)` | `GET /v1/posts/:id` | any | |
| `posts.counts()` | `GET /v1/posts/counts` | any | sidebar badges |
| `posts.reschedule(id, at)` | `POST /v1/posts/:id/reschedule` | edit | `invalid` for the past; `conflict` for a published/publishing post (the state machine) |
| `posts.remove(id)` / `restore(post, index)` | `DELETE /v1/posts/:id` → `{post,index}` / `POST /v1/posts/:id/restore` | edit | soft delete (Undo, a second Undo is harmless); `conflict` for published/publishing |
| `posts.generateWeek(date)` | `POST /v1/posts/generate-week` `{date}` | edit | (A5) `202` + `AiJob` `plan.week`: idea posts from the strategy agent (rule planner when off/capped/failing); result `{by, fallback, postIds, count, paused, already?, week?}`; each post carries `plan {why, by, fallback?, auto?}`; usage metered. (AWP) The date becomes its week's first day (region week start): the job and key are the ones ContentBee's automatic weekly plan uses; a week that already has a plan adds nothing (`already: true`) |

### 2.5 Studio (B6)
| Mock call | Endpoint | Role | Notes |
|---|---|---|---|
| `posts.create({start,brief,productId,date})` | `POST /v1/posts` | edit | `Idempotency-Key` header (stored in `posts.idempotency_key`; the same key returns the first post); (I1 fix round 1) a product start with the image engine off gets the product's own photo (`attachOwnPhotos`, like planning) |
| `posts.save(id, draft)` | `PUT /v1/posts/:id` (`If-Match`) | edit | versions per platform, captions per language, `media` as ready media ids; `ContentItem.version` is the counter the web client sends back (V1) `format: "reel"|"video"` with the owner's video: kept only when every platform takes it (`formatForMedia`); a video in `media` makes the post a Reel, photos make a video idea a photo post |
| `posts.submit(id, draft)` | `POST /v1/posts/:id/submit` | edit | runs the **shared quality gate** on the server; any failed check → `invalid` with the page's sentence and `fields.version` (the draft is saved even so, so the tab keeps editing without a stale `If-Match`); else `review`, or `scheduled` when every platform is on Autopilot and `autopilotDecision` passes within the daily cap |
| `posts.rewrite({text,kind,productId,source,lang?,platform?})` | `POST /v1/posts/rewrite` | edit | answers `{text, fallback, capScope}` (`fallback` null when the AI wrote it); the text engine since A2 (checked, cached 24 h); the rule-based stand-in (`rules/studio.ts`) on any AI error or with AI off |
| `posts.rerenderImage(id)` | `POST /v1/posts/:id/rerender-image` | edit | (A7.5) 202 `AiJob` → `image.generate` with `keep: true`: the saved design again (look, presentation, scene) with the product's current name and price; the previous image kept; same budget, gate, job and limit as New image; 422 when the post has no designed image yet; 409 when locked; AI off: a finished job, image unchanged. The post's `image.design` is sent slim (`presentation`, `background`) |
| `posts.newImage(id)` | `POST /v1/posts/:id/new-image` | edit | (A7) 202 `AiJob` → the image engine (`image.generate`); the client follows the job, then reads the post (`image`: renders per ratio, label facts, product check); AI off: the stand-in's next drawing as a finished job; not an edit (no version bump); 20/min |
| `posts.qualityChecks(id)` | `GET /v1/posts/:id/quality` | any | latest `quality_runs` row; recomputed if the post changed; (I1 fix round 1) with the image engine off its rule rows are made again on the post as it is now and its stored review rows follow (no engine rows from an older run) |
| *(V1, 2026-12-20)* every `video.*` route below | — | — | **404 `not_found` unless the server's `VIDEO_MAKER_ENABLED` is on** (default off; the routes are not registered). The owner's own video goes through `media.upload(file, "video")` and `posts.save` instead. |
| `video.get(postId?)` | `GET /v1/posts/:id/video` | any | (A8) `render` carries `jobId` and `progress` while rendering, `output` (`VideoOutput` with `src` and `coverSrc` = `?v=thumb`) when done, `error` when failed; `storyboard` says how the scenes were written; with a music library the tracks are the library's |
| `video.make(postId, template)` | `POST /v1/posts/:id/video/make` | edit | B6 stand-in: scenes at once. (A8, video engine on) the storyboard and the render as one `video.render` job: answers the project with `render.state: "rendering"` + `jobId`; `invalid` without a product, `conflict` while a render runs or for a published post, `plan_limit` when the workspace's AI budget is used up (nothing is reserved; the job reserves the render's cost) |
| `video.update(postId, patch)` / `setTextStyle` | `PATCH /v1/posts/:id/video` | edit | `conflict` while the engine renders |
| `video.render(postId, {fresh?})` | `POST /v1/posts/:id/video/render` | edit | B6: synchronous stand-in (done at once). (A8) a `video.render` job of the saved scenes (200 with the project "rendering"; progress on the project and by SSE `ai.progress`/`ai.done`/`ai.failed`); `conflict`, `plan_limit` as for make; B11 adds video credits. (A8 re-test 2) body `{fresh: true}` = "New video" (other scenes and, unless the person picked one, other music); without it a re-render keeps the last video's scenes, crops and track. Engine off with a file made before → `invalid` ("a new render can't be made; the current video is fine") |
| `video.use(postId)` | `POST /v1/posts/:id/video/use` | edit | the post becomes a reel on the platforms whose manifest takes reels; (A8) with the engine it needs a finished video, the MP4 becomes the post's media and the gate runs again with the video's lines. (A8 re-test 2) stores the render in use (`info.used`); the render it replaces is deleted. With the engine off a file made before still goes on |
| `video.keep(postId)` | `POST /v1/posts/:id/video/keep` | edit | (A8 re-test 2) "Keep the current one": the newer render that isn't on the post is deleted and the project points at the used render again; `invalid` when the post has no video. `ContentItem.video` is always the used render; a newer finished one comes as `ContentItem.newVideo` ("New video ready: use it?"); `VideoProject.render.usedMediaId` names the used one, `render.waiting` is also true while the job waits for the one-at-a-time render step |
| `clock.now()` | `GET /v1/clock` | any | `{iso, wall}`: server time and its wall time in the workspace zone (pinned in dev/e2e) |

### 2.6 Approvals and automation (B6)
| Mock call | Endpoint | Role | Notes |
|---|---|---|---|
| `posts.approve(id, via)` | `POST /v1/posts/:id/approve` | approve | `conflict` if not in `review`; `invalid` if the latest quality run failed; → `scheduled` |
| `posts.reject(id, reason, via)` | `POST /v1/posts/:id/reject` | approve | → `draft` with `changesRequested` and the reason as `note` |
| `posts.approveMany(ids)` | `POST /v1/posts/approve-many` → `{approved: number, skipped: string[]}` (titles, the mock's shape) | approve | skips posts not in review, with issues or changes asked; never fails the batch |
| `posts.unapprove(id)` | `POST /v1/posts/:id/unapprove` | approve | only while still `scheduled` and not yet picked up |
| (rule) a change to an approved or scheduled post | `PUT /v1/posts/:id`, `POST /v1/posts/:id/submit` (a refused submit still saves), `POST /v1/posts/:id/use-option`, the text engine | edit | (V1 fix round 1) a new platform, format, media or words: `scheduledChangeNeedsApproval` (shared, `autopilotDecision` on every platform); one that needs a person → `offSchedule` (back to `draft`), audit "Took … off the schedule: the change needs an approval (reason)". Time or name only: stays scheduled |
| `automation.get()` | `GET /v1/automation` | any | `projected` computed server-side with `projectWeek` |
| `automation.update(patch)` | `PATCH /v1/automation` | publish | (AWP) `planNextWeek` (bool) has its own audit line `automation.plan_next_week` |
| `automation.resetRules()` | `POST /v1/automation/reset` | publish | |

### 2.7 Accounts and publishing (B7; B8 swaps in the real Meta adapters)
*(B7: both areas are real. The connect flow runs on the server through each platform's adapter (the mock platform until B8): `connect` stores a hashed login `state` for 15 minutes; `completeConnect` checks it (once, this workspace), exchanges the code and keeps the tokens encrypted in a pending connection, answering the pickable accounts with a `pendingId` and no tokens; `add` takes `{platform, pendingId, externalId}`. Audit: `Connected <Platform>: <name>`, `Disconnected …`, `Reconnected …`, `Started publishing “…” now`, `Retried “…” on …`, `Made the image … smaller`.)*
| Mock call | Endpoint | Role | Notes |
|---|---|---|---|
| `accounts.list()` | `GET /v1/accounts` | any | no tokens, ever |
| `accounts.connect(platform)` | `POST /v1/accounts/connect` `{platform}` → `{redirectUrl,state}` | manage | `invalid` for a coming-soon platform |
| *(callback)* | web page `/app/oauth/<platform>?code&state` (B8: Meta redirects to the web app, not the API) | platform redirect | the page hands `code`/`state` to the connect flow that started the login in this tab (sessionStorage, 15 min), which calls `completeConnect`; a return this tab didn't start connects nothing |
| `accounts.completeConnect(platform, state, code)` | `POST /v1/accounts/connect/complete` `{platform,state,code}` → pickable accounts (no tokens) | manage | `permission_denied` when the owner refused access (code `denied`). B8: the `state` is used up in its own transaction first, and the code exchange runs outside any DB transaction; a used state is `invalid` |
| `accounts.add(account)` | `POST /v1/accounts` `{platform, pendingId, externalId}` | manage | stores encrypted tokens; puts on-hold posts back on schedule and returns them (`back`) |
| `accounts.disconnect(id)` | `DELETE /v1/accounts/:id` | manage | revokes at the platform where possible; cancels queued jobs for it (on hold) |
| `accounts.reconnect(id)` | `POST /v1/accounts/:id/refresh` (token refresh) or the connect flow when the platform needs a new login | manage | restores on-hold posts |
| `accounts.notifySoon()` / `notifySoonOn()` | `PUT/GET /v1/accounts/notify-soon` | any | interest list for coming-soon platforms |
| `accounts.demo()` / `setDemo(after)` | — | **mock-only** | "after the token ends" demo switch |
| `publishing.jobs()` | `GET /v1/publishing/jobs` | any | with attempts |
| `publishing.publishNow(postId)` | `POST /v1/posts/:id/publish-now` → `{post, jobs}` | publish | `Idempotency-Key`; enqueues one job per platform version; returns immediately with the jobs. `conflict` unless scheduled/approved, or "Posting is paused. Resume posting first." With a key, a repeat while the post is publishing answers the same post and jobs |
| `publishing.start(postId)` | merged into `publish-now` (the page shows steps from SSE) | publish | |
| `publishing.retry(jobId, {smallerImage})` | `POST /v1/publishing/jobs/:id/retry` → the job (`queued`) | publish | `conflict` unless `failed` ("It's already published.", "Reconnect <Platform> first.", "It's already being published."); a new cycle of tries on the same job; the outcome arrives by SSE |
| `publishing.missed(postId, choice)` (R0) | `POST /v1/posts/:id/missed` `{choice: post_now \| next_time \| skip}` → `{post, jobs}` | publish | Only for a failed post whose failed jobs all missed their browser grace window (`browserMissed`, never `needsCheck`), else `conflict`. post_now = retry each job (refused while paused); next_time = the best free planning-grid hour ≥ 1 h ahead, back to scheduled; skip = draft. Audit `post.missed_choice` (web / Telegram); the same choice again answers the post as it is. |

### 2.8 Analytics (B10)
| Mock call | Endpoint | Role | Notes |
|---|---|---|---|
| `analytics.get()` | `GET /v1/analytics` | any | B10 ✓: last 30 days' KPIs, 8 weeks per platform (reach in thousands, engagement %), campaign markers, reach by format and pillar (× the average post, last 90 days), insights (with `id`), best-time grid. `kpis: []` until 7 days of data (the page shows the first-week card) |
| `analytics.period(7\|30\|90)` | `GET /v1/analytics/period?period=30&platform=` | any | days for 7, week starts for 30 (5) and 90 (13) in the region's week; change vs the period before (percent, points for engagement, a count for posts); `platform` repeatable; another period → `invalid` |
| `analytics.firstWeek()` | `GET /v1/analytics/first-week` | any | `{day 1–7, published}` |
| `analytics.weeklyReport()` | `GET /v1/analytics/weekly-report` | any | the last 7 full days (not today) vs the 7 before; the same lines as the PDF and the Telegram weekly report |
| `analytics.undoInsight(i, undone)` | `PUT /v1/analytics/insights/:id/undone` `{undone}` | edit | the real client resolves the position to the id from the overview; audited ("Undid the plan change …"); kept across rebuilds |
| `analytics.undoLesson(id, undone)` | `PUT /v1/analytics/lessons/:id/undone` `{undone}` | edit | A9: a lesson's Undo / Bring it back; audited ("Undid the lesson …"); another workspace's id → `not_found`; kept across rebuilds |
| `analytics.learn()` | `POST /v1/analytics/learn` | edit | A9: the learning job `learn.rebuild` (202 + `AiJob`; AI off → code's rules inline); joins a queued one; 6 a minute. The real client follows the job, the mock answers `{by, added, explained, lessons}` |
| `analytics.exportCsv(period)` | `GET /v1/analytics/export.csv?period=&platform=` | any | a download (`file` route: `content-disposition: attachment`, `cache-control: private, no-store`, UTF-8 BOM); raw numbers; cells starting `= + - @` quoted with `'`. 30 per 10 min per person |
| `analytics.reportPdf()` | `GET /v1/analytics/weekly-report.pdf` | any | one A4 page (pdf-lib, standard font: Latin only until market packs bring fonts). 30 per 10 min per person |

### 2.9 Telegram (B9)
| Mock call | Endpoint | Role | Notes |
|---|---|---|---|
| `telegram.status()` | `GET /v1/telegram/status` → `{linked, bot}` | any (own) | `bot` = the bot's username, `null` when the server has no bot (then linking answers `invalid`) |
| `telegram.linkCode()` | `POST /v1/telegram/link-code` → `{code, expiresAt, bot, url}` | any (own), 10 per 10 min | `BEE-XXXXXX` (no 0/O/1/I/L), 10 min, single use, only its SHA-256 stored; older unused codes keep working until they expire (up to 5 live per member, so two open tabs both work; past 5 the oldest stops), and linking with one ends the member's other codes; `url` = `https://t.me/<bot>?start=<code>`. The chat sends `/start <code>` or the code itself; 5 wrong codes per Telegram user in 10 min → "Too many codes" |
| `telegram.messages()` | `GET /v1/telegram/messages` | any (own) | the caller's own chat log (last 200, oldest first); a preview whose post moved on in the app shows that as `done` |
| `telegram.test()` | `POST /v1/telegram/test` → `{sent}` | any (own), 5 per 10 min | `invalid` when not linked |
| `telegram.press(messageId, index)` | **bot webhook** `POST /v1/webhooks/telegram` (callback_query) | the linked member's role, read fresh on every tap | `<message uuid>:<button index>` (≤ 64 bytes); the message must belong to that chat; calls the same services as the web routes with `via: "telegram"`; a tap claims the message row (`done` set once), so repeated or simultaneous taps act once ("That was already answered."); other approvers' previews of the same post close |
| `telegram.reply(text)` | **bot webhook** (message) | same | rule-based parser in `shared/rules/telegram.ts` (time, language, shorter/price/emoji/professional, else added to the caption), applied to the newest post message in that chat (or the one replied to, A6); approvers may approve/reject only. **A6:** with the AI on, the chat agent reads the message first (`apps/api/src/telegram/chat.ts`, ai/architecture.md §20): one action among the member's tools (`edit_post`, `new_image`, `create_post`, `change_time`, `explain`, `report`) through the same services with `via: "telegram"`; approve/reject stay buttons; automation questions get a link to the app; a target other than the post being looked at is confirmed with `confirm`/`cancel` buttons (role checked again on the tap); 6 AI messages a minute and 40 an hour per chat; the parser above answers when the AI is off, capped or failing. **A6 fixes:** run by the `telegram` queue's worker ("typing…" meanwhile); a reply to a bot message that only links a post targets it; a "Do you mean …?" question never becomes the current post; a free reply shows posts by title and time (code) and never offers data the app doesn't have. **A6 real-bot test:** code searches every visible post by the message's words and gives the agent the best matches (a far post is found); a miss is answered with the closest posts and the calendar, never "not in your plan"; `list_posts` (coming / waiting) is a list code writes (title · time · status, a count); a tapped text message is edited with its result (Undone / Kept / Cancelled) |
| *(notices)* | the engine's `Notifier` and the API after a commit | by alert key, role and quiet hours | `approval_waiting` (approvers), `posts_planned` (members who can edit, except who pressed the button: week planner, new campaign, filled slots), `post_soon` (scheduled or approved, within the hour, once per member and time; reports tick), `published`, `publish_delayed` (the first automatic retry of a job, with the next try's time), `publish_failed` (Retry for owners), `reconnect` (7 days, 1 day, ended) |
| `telegram.trigger(kind)` / `reset()` / `press` / `reply` | — | **mock-only** (demo simulator; `telegram.simulator` is `true` in the mock, `false` in the real client, which answers `invalid` for these) | |
| `members.setTelegram` | see 2.2 | | |

### 2.10 Billing (B11; B11a built 2026-12-24 on the fake provider)
The provider sits behind `BillingProvider` (`packages/billing`): B11a has only `FakeBillingProvider` (`BILLING_PROVIDER=fake`, refused in production); B11b adds Paddle or Polar without changing these routes. A workspace without a subscription row is **unbilled** (no limits, every gate: older workspaces, client workspaces, tests); a new owner's setup workspace starts with an `incomplete` subscription (state `checkout`) until the checkout's webhook arrives. Invited people never pay.

| Mock call | Endpoint | Role | Notes |
|---|---|---|---|
| `billing.get()` | `GET /v1/billing` | any | `BillingView`: plan, state (`checkout`/`trialing`/`active`/`past_due`/`read_only`/`unbilled`), trial (days left, first charge, trial posts / research runs / week plans), period, next charge, pending plan, grace and read-only ends, usage (posts with plan + top-up split, seats, workspaces), invoices (kind subscription/proration/topup; (AD2) `refunded`), top-up packs, `trialAvailable`, `devTools`. (AD2) Every amount is the subscription's **own price**, not the plan's price today |
| `billing.checkout({plan,cycle,trial})` | `POST /v1/billing/checkout` → `{url}` | manage | the provider's hosted checkout (fake: `/checkout/fake?session=`). `conflict` when a live plan exists; with `trial` a 409 `{trial: card\|user\|page}` when this user or a connected account already had a trial ("subscribe without the trial" is the way on). The card's fingerprint is checked at the webhook: a card that had a trial → the subscription is cancelled at once and the owner told. 20 / 10 min |
| `billing.changePlan(plan, cycle)` | `POST /v1/billing/plan` → `{plan, charged, starts}` | manage | in the trial: at once, no charge. An upgrade (bigger plan, or month → year) starts now with a pro-rata charge; a downgrade waits for the period's end (`starts` = date, shown as "Changes to"). `plan_limit` when the team has more members than the plan's seats |
| `billing.cancel(undo)` | `POST /v1/billing/cancel` / `DELETE /v1/billing/cancel` (`billing.resume`) | manage | ends at the trial's or period's end (nothing charged after); undo keeps it. When it ends the workspace is read-only for 30 days |
| `billing.startNow()` | `POST /v1/billing/start-now` | manage | ends the trial now and charges the plan (the trial's "upgrade" choice at the limit) |
| `billing.topup(pack)` | `POST /v1/billing/topups` → `{posts, charged}` | manage | one-time charge on the saved card; posts land in `post_credit_ledger`; refused (`conflict`) while a payment is due. 10 / 10 min |
| `billing.setEmail(email)` | `PUT /v1/billing/email` | manage | |
| `billing.portal()` | `POST /v1/billing/portal` → `{url}` | manage | the provider's page to change the card; we never see card numbers |
| `billing.fakeSession(id)` / `billing.fakePay(id, {card,exp,cvc}\|{useSaved})` | `GET/POST /v1/billing/fake/sessions/:id[/pay]` | public | only with the fake provider (404 otherwise): the test checkout page. Test cards in `shared/rules/billing.ts` (`FAKE_TEST_CARDS`). 20 / 10 min per IP |
| `billing.devAdvance(days)` / `billing.devPosts(count)` | `POST /v1/billing/dev/advance`, `/dev/posts` | manage | only with the fake provider and `BILLING_DEV_TOOLS=true` (refused in production): move this workspace's billing dates (ours, the fake provider's and its post counts) back by `days`, then run the sweep for it; add test posts (they count) |
| *(webhook)* | `POST /v1/webhooks/billing/:provider` | provider signature | fake: `x-fake-signature: t=<unix>,v1=<hex HMAC-SHA256 of "t.body">` with `BILLING_WEBHOOK_SECRET`, 5-minute window; 401 bad signature, 404 other provider; idempotent via `billing_events (provider, event_id)` |

**Prices and the free trial (AD2)**: `GET /v1/plans` answers the plan rows of the database, so an edit on the admin Plans page shows on the pricing page, `/start` and the Change plan dialog at once. A subscription keeps the price it signed up with (`subscriptions.price`) until it changes plan or cycle; limits, features and gates always come from the plan row. The trial's length, limits, AI cap and reminder days are a product setting (below, AD2 · `updateTrial`); customers' browsers read them from `system.settings()`.

**Limits and gates (B11a)**: posts per period (`usage_events` key `post`; plan posts first, then top-ups) are taken by `posts.create`, `posts.generateWeek`, campaigns, the trend check, research ideas and Autopilot's week; at 80 % a notice (app + Telegram, once per period), at 100 % `plan_limit` with `fields.billing = "posts"` and the three choices; approved posts still publish. Trial: `research.run` and `posts.generateWeek` count against the trial's own numbers (2 each by default; `fields.billing = "trial"`); the AI meter's hidden trial cap ($2 by default) answers like the AI budget. Gates (`plans.gates`, the trial has Growth's): `autopilot` (`workspace.setMode`), `campaigns` (campaign routes), `trend_check` + `insights` (`trends.save`, `trends.check`), `learning_report` (`analytics.learn`), `clients` (`clients.create`, `clients.overview`) → 402 `plan_limit` with `fields.gate`. **Read-only / checkout**: every non-GET workspace route except billing, notifications, Telegram linking, `settings.exportAll`, `settings.deleteWorkspace`, `settings.setNotify`, `settings.setQuietHours` and the team's remove / role / ownership / Telegram routes → 402 `plan_limit` with `fields.billing = "read_only" | "checkout"`. `session.workspace.billing` and `workspace.get().access` carry the state, gates and trial days left.

### 2.11 Realtime and system
| Endpoint | Role | Notes |
|---|---|---|
| `GET /v1/events` (SSE) | any | workspace from `X-Workspace` or `?w=`; events carry ids only (jobs.md §7); on reconnect the page refetches (no replay) |
| `GET /health`, `GET /ready` | public | for Caddy, uptime monitor, deploy checks |
| `system.settings()` · `GET /v1/public/settings` (AD2) | public | what a customer's browser may know of the product settings: `{captionLanguages[], markets[], switches, trial{days, posts, researchRuns, weekPlans, remindDays, …}}` (`PublicSettingsSchema`); no AI cap, no costs. The web reads it through one hook, `useSystemSettings()`, with the code defaults until it has loaded |
| `system.announcements()` · `GET /v1/announcements` (AD2) | any member | the banners meant for this workspace now: at most 3, the most urgent first, `{id, text, level}`. Who it is meant for stays on the server |
| `POST /v1/webhooks/meta` | Meta signature | deauthorize and data-deletion callback → `data_requests` |
| `POST /v1/webhooks/telegram` | Telegram secret token | see 2.9. (A6 fix) Answers at once: stores the update (`telegram_updates`, once per update id), hands it to the `telegram` queue and returns `{ok}` (`{ok, duplicate}` for an update seen before; a finished one isn't run again); 503 when the hand-off fails (Telegram resends). The queue's worker (in the API process) runs it and sends the replies |

### 2.12 How a route is checked (B3)
Every route is a `defineRoute` in `packages/shared/src/contract/routes.ts` (method, path, `access`, input and output schemas, errors). The API registers exactly these (start-up fails on a missing or extra handler) and, before validation: no session → `unauthenticated`; `scope:"account"` routes need only a session; the rest need `X-Workspace` naming a workspace where the person is an active member (membership and role are read from the database on every request, so a removed member or a changed role applies at once) → otherwise `permission_denied`; then `can(role, access)`. A resource id from another workspace answers `not_found`. Better Auth routes (`external:"better-auth"`) are wrapped: password rules, rate limits, error mapping to this error shape. The role matrix test (`apps/api/src/__tests__/roles.int.test.ts`) is generated from this list.

### 2.13 Admin (AD1, AD2)
The staff-only API under `/v1/admin` has a route table of its own (`shared/contract/admin.ts`, `adminRoutes`) with exactly one permission per route. The gate, the people, workspaces, staff and audit routes: "AD1 · Admin dashboard" below. Billing, plans, AI costs, system health and settings: "AD2 · Admin dashboard part 2" at the end.

## 3. Role summary (what a test must prove)
| Role | Can |
|---|---|
| owner | everything |
| editor | read everything; create/edit content, products, campaigns, research, video |
| approver | read everything; approve, reject, bulk approve, unapprove |
| viewer | read only |
| *Telegram* | the same as the member's role; an unlinked chat can do nothing but receive the link instructions |

## 4. Gaps found while mapping (fix in the chunk named)
1. ~~`accounts.add` takes the whole account in the mock; real takes `pendingId + externalId`~~ done in B7: the page passes the pick's `id` and `pendingId` with the rest; the mock ignores them.
2. ~~`billing.get` returns plans for the public pricing page; add `plans.list` (public) (B4).~~ Done in B4.
3. Telegram is a simulator in the mock; in real mode the page becomes link status + message log + test message (B9). The simulator stays for the demo.
4. ~~`analytics` CSV is client-built today~~: done in B10 (server CSV and PDF; the mock builds the same files with the same shared code).
5. ~~`workspace.get()` bundles the brand kit~~: the server includes it (B3/B4); `PATCH /v1/workspace` `brand` saves it, so no separate brand-kit route was needed.
6. ~~Studio `posts.save` + `submit` must be one-version-checked (`If-Match`)~~ done in B6 (a missing `If-Match` = last write wins, like the mock).

### B8 additions: Meta callbacks (no session, no CSRF, signed by Meta)
| Endpoint | Who | Notes |
|---|---|---|
| `POST /v1/webhooks/meta/data-deletion` (form `signed_request`) | Meta | HMAC-SHA256 with the app secret, else `403`. Records a `platform_data_requests` row, disconnects and wipes every account that Meta user connected (all workspaces), answers `{url: <APP_ORIGIN>/data-deletion?code=…, confirmation_code}` (18 hex). Processed inline (a few rows). |
| `POST /v1/webhooks/meta/deauthorize` (form `signed_request`) | Meta | same check; disconnects those accounts (profile kept); `{ok:true}` |
| `GET /v1/public/data-deletion/:code` | public | `{code, status: received\|done, receivedAt, completedAt}`, no account details; `404` for an unknown code. The web page is `/data-deletion?code=…` |
Without a Meta app configured, both webhooks answer `404`. `GET /v1/public/media/:token` streams the file itself when `PUBLIC_MEDIA_STREAM=true` (local tunnel testing, where Meta can't reach the storage) and redirects to a presigned URL otherwise.

### A1 additions: the AI
| Route | Access | Notes |
|---|---|---|
| `POST /v1/products/analyse-photo` (`products.analysePhoto`) | edit | With `mediaId` and AI on the vision model reads the photo (metered, capped, cached); never price, stock, sizes or SKU. 120 an hour per person. Errors add `plan_limit` (402), `network` (503). |
| `POST /v1/onboarding/analyse-photos` | edit | Groups may send `mediaIds` (uuids, ≤ 10; 3 are read). |
| `POST /v1/onboarding/read-website` (`onboarding.readWebsite`) | edit | `{ url }` → **202** with the job (`AiJobSchema`). 20 an hour per person. A bad address is `invalid`. |
| `GET /v1/ai/jobs/:id` (`ai.job`) | member | Status, progress, result once done, the failure sentence. |
| `GET /v1/ai/usage` (`ai.usage`) | manage | This month's and today's spend against the caps (micro-dollars), by task. |

### A2 additions: the text engine
| Route | Access | Notes |
|---|---|---|
| `POST /v1/posts/:id/generate` (`posts.generate`) | edit | `{ brief? }` → **202** with the job (`post.generate`): captions for every platform version and caption language, 3 options each, saved in `posts.ai` (`ContentItem.ai`). 30 a minute. AI off → an already finished job with the simple version. Out-of-stock product → `invalid`; locked post → `conflict`. |
| `POST /v1/posts/:id/use-option` (`posts.useOption`) | edit | `{ platform, lang, index }` → the post with that option in that platform's caption. A missing option is `invalid`. |
The contract's `accepted: true` makes a route answer 202 (schema registered for 202).

### A9 additions: the learning loop
`Analytics.lessons` (`Lesson {id, area, text, evidence[{kind edit|reject, postId, title, at, detail, before?, after?}], summary, by ai|rules, undone, createdAt, effect?}`); `Insight.explanation {text, by}` and `Insight.key`; `PostPlan.experiment {kind hook|time|format, what, from?, to?}`. `posts.save` / `posts.submit` record an edit signal when the saved caption was one of the AI's options and changed enough; `posts.reject` records a reject signal; two unread signals start `learn.rebuild`. The weekly report gains "🔎 Why", "📝 From your edits and rejections" and the experiment line. The `tone` review item is no longer listed: the gate's single tone check decides (code's pushy check, else the AI reviewer's note).

### A3 additions: the quality gate with the AI reviewer
| Route | Access | Notes |
|---|---|---|
| `POST /v1/posts/:id/review` (`posts.review`) | edit | Runs the gate on the saved post now (hard rules, fact rules, AI reviewer; code's checks only when the AI is off, over budget or down), stores the run, answers the post. The status doesn't change; the score doesn't bump the version. 30 a minute; 20 s at most. Published/publishing post → `conflict`. |

Changed: `posts.submit` refuses hard-rule and fact-rule failures (an offer the business never set, a size the product doesn't have) as before (`invalid` with `version`); the AI reviewer never refuses a person's submit, it sets `review.needsPerson` with reasons. Autopilot (submit and the pre-write) schedules only when every platform passes the rules with the real score, the review doesn't need a person, and AI text was checked by the AI reviewer. `ContentItem.review` (`PostReviewSchema`: `by ai|rules, checks, items, needsPerson, reasons, tries, textHash, model, promptVersion, unavailable, capScope`) comes from the latest quality run. `Product.colorName` (optional) is the colour the AI read, in words.

A4 browser-test fixes (2026-12-16): `ResearchSource.check` (`found | not_found | unreachable | not_checked`, web sources: what code saw on the live page it opened) and `date` = the page's own published date when given; `research.toggleIdea` / `addTopIdeas` accept ideas that use the offer a live campaign sets (only that offer; another → `invalid` "a different offer"), and the idea post joins that campaign; a kept report's `updatedAt` is when it was written.

A3 browser-test fixes (2026-12-16): `ContentItem.giveaway` / `PostDraft.giveaway` (`{prize, howToEnter, endsOn}` or null; incomplete → `invalid` with `giveaway: "incomplete"`); `CampaignInput.giveaway` (`{prize, howToEnter}`, required for type Giveaway; its posts get it with the campaign's end as `endsOn`). `posts.generate` on a giveaway post without details → `invalid` (`giveaway: "missing"`, message `GIVEAWAY_MISSING`). `research.toggleFinding` / `research.toggleIdea` refuse an offer or giveaway idea nobody set (`invalid`); `research.addTopIdeas` skips them; `campaigns.fillSlots` leaves giveaway slots empty unless the campaign's posts carry a giveaway. `posts.counts.waiting` = in review without changes asked for. `posts.review` reuses remembered verdicts for unchanged captions.

A4 (2026-12-16): `ResearchReport` gains `by` (`"ai"` | `"stand-in"`), `fallback` (`"off"` | `"cap"` | `"failed"` | null), `searches`; `top.sources`/`top.basis`; each finding `sources` (`{kind: "web"|"own"|"calendar", title, url?, date?, quote?}`, only what code read back) and `basis`; each competitor `label` (ESTIMATED at best), `basis`, `url`. `research.toggleFinding` accepts a finding whose figure is a percentage (a statistic); offer/giveaway words still need one set.

## X1 · Browser route (2026-12-21)
Contract area `browser` (session + workspace + CSRF as usual; `manage` = owner):
| Route | Method + path | Access | Notes |
|---|---|---|---|
| `browser.status` | GET `/v1/browser` | member | route, setting, default, notice accepted at, paused, kill switch, min version, daily cap, browser platforms, devices (online, last seen, outdated, logged in), candidates found, health per platform, last 10 jobs |
| `browser.setRoute` | POST `/v1/browser/route` | manage | `{route: "api"\|"browser"\|null, understood?}`; `browser` needs `understood` once (422 otherwise) |
| `browser.notice` (LI1) | POST `/v1/browser/notice` | manage | `{platform, understood: true}` → `BrowserStatus`; "I understand" on a platform's own notice (422 for a platform without one); from then on the extension may open that platform for this workspace; audited every time |
| `browser.pairCode` | POST `/v1/browser/pair-code` | manage | `{code: "CB-XXXX-XXXX", expiresAt}`; 10 per 10 min per person; needs the general notice or (LI1) a platform's own one |
| `browser.disconnect` | DELETE `/v1/browser/devices/:id` | manage | revokes this workspace's link; the last link revokes the device |
| `browser.pause` | POST `/v1/browser/pause` | manage | `{paused}`; resuming wakes waiting posts |
| `browser.scan` | POST `/v1/browser/scan` | manage | `{platform?}` (LI1). Without: asks the online browsers for their Pages / accounts everywhere the workspace may look by itself (a platform with its own notice only while an account of it is linked). With: only that platform (its notice accepted, a browser with an extension that knows it, else 422 with `extension: "update"`); 20 per 10 min |
| `browser.link` | POST `/v1/browser/accounts` | manage | `{platform, externalId}` of a found account → a social account with `link: "browser"` |

The extension's own endpoints (outside the contract and CSRF: no cookies; device token as `Authorization: Bearer`):
`POST /v1/extension/pair` (`PairInput`; 10 per 10 min per IP; 422 wrong/used/expired code or an old extension),
`GET /v1/extension/media/:token` (a short-lived media link of a workspace the device serves) and
`GET /v1/extension/socket` (WebSocket, protocol in `platforms/browser-extension.md` §3).
`SocialAccount` gains `link` (`oauth` | `browser`) and `avatarUrl`.

**LI1 (2026-12-25)**: `BrowserStatus` gains `notices` (platform → when its own notice was accepted) and `candidates[].accountType` (`page` | `profile`); accounts and logged-in flags of a platform show only after the notice that covers it. `publishing.startConnect` answers 422 for a platform whose only route is the browser. Posts, plans, campaigns, Automation and analytics keep their routes; which platforms they use follows from the workspace's accounts (`accountsRepo.workPlatforms`).
**Test route** (only in `testing/e2e-server.ts`): `POST /v1/test/comments {postId}` puts three comments on a published post, as if the browser had read them.

## R1 · Trend reading (2026-12-23)
- `GET /v1/trends` (member): `TrendStatus` — on, picks, dailyLimit, browser (a ≥ 1.0.18 extension paired), today (pages per platform), lastReadAt, wait (`off` | `no_picks` | `hours` | `open_job` | `publish_soon` | `offline` | `gap` | `limit` | `stopped` | `done`), progress (pages read this week / due), stops (platform, code, at, message), recent reads.
- `PUT /v1/trends` (manage): `{ on?, picks? }`; turning on needs 5–10 hashtags and 2–5 competitors (422 `invalid` with the reasons); audited `trends.picks`, `trends.on` / `trends.off`.
- `POST /v1/trends/resume` (manage): `{ platform }` lifts a stop; the next job carries `resumedAt` so the extension lifts its own stop too; audited `trends.resumed`.
- `POST /v1/trends/suggest` (manage, 10 per 10 min): `{ hashtags, competitors, by: "ai" | "rules" }`; nothing is saved.
- (R2) `TrendStatus.insights`: `{ on, wait (off | no_account | not_in_browser | done | open_job | hours | publish_soon | offline | gap | limit | stopped), accounts: [{ platform, name, lastReadAt, nextReadAt, state }] }` — the own accounts whose insights the browser reads. `PUT /v1/trends` also takes `insightsOn` (manage; no picks needed; audited `insights.on` / `insights.off`; off withdraws pending insights reads). Resume lifts a platform's stop for both kinds.
- (R2) `GET /v1/analytics` → `audience?: AudienceInsight[]`: per platform the newest insights read in the browser (readAt, periodDays, reach, engaged, followers, followersChange, profileVisits, hours[24] in the workspace's zone, days[7], `online` text, formats, top posts with links and numbers, followers at each read, notes `viewers` / `few_followers`). Read jobs (`readTrends`, `readInsights`) carry `day`, the workspace's local day the page budget counts in (R2 fix round 1); `TrendStatus.insights.accounts[].nextReadAt` is never past and after today's limit the next day's reading hours. Browser job kind `readInsights` in `BrowserJobSummary`.
- `GET /v1/research` adds `signals` (this week's platform signals per page, with read dates).
- Notification kind `trends_stopped` (in-app, Telegram under the `publish_failed` preference for managers).

## R3 · Trend analyst + trend check (2026-12-23)
- `TrendStatus.check`: `{ on, last: { at, outcome (suggested | none), text, postId, trend } | null, next }` (wall times in the workspace's zone; `next` null when off).
- `PUT /v1/trends` also takes `checkOn` (manage; default on; audited `trends.check_on` / `trends.check_off`).
- `POST /v1/trends/check` (edit; 6 per 10 min): 202 + the `trend.check` job for the current window (a checked window answers with its check, never a second post); off → 422 `invalid` "The trend check is off. …". AI off: a finished job.
- `GET /v1/research` adds `trendCheck` (the same view) and each source's `browser: true` when it was read in the business's own browser.
- `ContentItem.plan.trend`: `{ key, title, platform, format, strength, window, evidence[] }` on the trend check's extra post.

## R4 · Reach playbook + comment helper (2026-12-23)
- `GET /v1/comments` (member): `{ on, comments: CommentView[] }` (newest first; `CommentView`: id, platform, postId, postTitle, postUrl, author, text, at (wall time), status, flag (`spam` | `abuse` | `cant_answer` | null), suggestion, reply, by (`ai` | `rules`), error).
- `POST /v1/comments/:id/approve` (approve) `{ text? }` (an edited reply, ≤ 600): code checks the reply (one line, no link, no price but the product's, no offer, no promise, no banned word, no other @mention) → 422 `invalid` with the reason; a decided comment → 409; approved → the `postReply` job; returns `{ comment }`. Audited `comment.approve` / `comment.edit`.
- `POST /v1/comments/:id/skip` (approve): skipped, nothing posted; 409 when already decided. Audited `comment.skip`.
- `PUT /v1/trends` also takes `commentsOn` (manage; default off; audited `comments.on` / `comments.off`); `TrendStatus.comments`: `{ on, wait, open }`.
- Telegram: the `comment_new` card (💬 the post, the platform, the handle, the comment, the suggestion or why it needs a person) with ✅ Approve (only with a suggestion) / ✏️ Edit (the next typed message, or a reply to the card, is the reply) / Skip; "✅ Replied to …" (`comment_replied`, on by default in Telegram and the app); "📉" rhythm warning (`rhythm_drop`).
- `ContentItem.plan.playbook`: `{ choices: [{ kind (format | hook | carousel | hashtags | time | experiment), what, why, label (verified | estimated | default) }] }`.

## I1 · Own images (2026-12-24)
- `POST /v1/posts/:id/approve-without-media` (approve) `{ via? }`: only for a post in review that needs a photo (`mediaNeed.kind` photo or photo_or_video; else 422 `invalid`); keeps the platforms whose manifest allows text-only posts, drops the rest, re-makes the captions for text (AI `text_post` rewrite or code; (I1 fix round 1) the AI's caption only when `textPostFits`: no word pointing at a picture and no picture word the original didn't have, else code's version), format `text`, media cleared, approved; returns the post. No text-capable platform → 409 `conflict` with the reason. Audited `post.text_only` (`detail`: kept, skipped, caption ai/code) and `post.approved`. Telegram: the `approve_text` button (same access).
- `POST /v1/posts/:id/approve` (and Telegram ✅ Approve) on a post that needs a photo → 422 `invalid` "This post needs a photo. Add it, or use “Approve as text post”: …" (`detail.media`); `approveMany` skips it. A video need does not block approval (V1).
- `ContentItem.mediaNeed`: `{ kind: photo | video | photo_or_video, count, have } | null` (null for published/publishing posts and while the image engine is on, except a missing video). `Workspace.imageEngine`: whether the server's image engine is on. Notification kind `media_needed` (preference key `media_needed`).
- With the engine off `posts.newImage`, `posts.rerenderImage`, `products.photoCutout`, `products.setCutoutChoice` answer 404 (not registered).
- Media upload (B5) with the engine off: a photo is kept as uploaded (metadata removed only, scanned, thumbnail); see DECISIONS 2026-12-24 I1.

## AD1 · Admin dashboard (2026-12-24)
Separate table `adminRoutes` (`packages/shared/src/contract/admin.ts`), registered by `apps/api/src/admin/plugin.ts` (not `registerContract`). Account scope (no `X-Workspace`). Each route has exactly **one permission** (`self` = the staff member's own state and two-step setup); the API won't start otherwise and the contract test fails. The gate runs before the body is read: not signed in, not staff or staff access off → **404** with the unknown-endpoint body ("That endpoint does not exist."); staff without two-step login → 403 `fields.twoFactor: "setup"`; this session's code missing or older than 12 h → 403 `"verify"`; missing permission → 403 `fields.permission`. Every change takes `{reason}` (3–500 characters; 422 `fields.reason` otherwise) and writes `admin_audit`. Answers are `cache-control: private, no-store`.

| `api.admin.*` | Endpoint | Permission | Notes |
|---|---|---|---|
| `me()` | `GET /v1/admin/me` → `{user, role, permissions, twoFactor{enabled, verified, needsPassword}, viewAs}` | self | works before two-step login (the web shows setup or the code) |
| `twoFactorSetup({password?})` | `POST /v1/admin/2fa/setup` → `{totpUri, secret, backupCodes[10]}` | self | password required when the account has one (422 wrong); 409 when already on; 10/h |
| `twoFactorConfirm(code)` | `POST /v1/admin/2fa/confirm` → `me` | self | turns it on (a new session cookie, marked passed); audit `staff.two_factor_on` |
| `twoFactorVerify(code)` | `POST /v1/admin/2fa/verify` → `me` | self | the step-up (a Google sign-in, or 12 h passed): TOTP or a backup code (audit `staff.backup_code_used`) |
| `overview()` | `GET /v1/admin/overview` | overview.view | sign-ups 7/30 days + daily (UTC), trials, paying workspaces by plan, monthly revenue per billing currency from plan prices of active subscriptions, cancellations 30 days + scheduled, AI cost 30 days (`AI_COST_CURRENCY`), failed posts 7 days, workspaces total/suspended |
| `users({q, page})` / `user(id)` | `GET /v1/admin/users`, `GET /v1/admin/users/:id` | users.view | search name/email/id, 25 a page; detail: sign-in methods, two-step, memberships, staff role. Never passwords or tokens |
| `suspendUser(id, reason)` / `restoreUser` | `POST /v1/admin/users/:id/suspend` / `restore` | users.suspend | suspend ends every session and blocks login (`ACCOUNT_SUSPENDED` → 403 "This account is suspended…"); 422 yourself, 409 enabled staff |
| `exportUser(id, reason)` | `POST /v1/admin/users/:id/export` → JSON file | privacy.export | profile, login providers, sessions (no tokens), memberships; audited; 20/h |
| `deleteUser(id, {reason, confirmEmail})` | `POST /v1/admin/users/:id/delete` → `{deleted, workspacesDeleting}` | privacy.delete | the email typed; workspaces only they own start the deletion grace period; 10/h |
| `workspaces({q, page})` / `workspace(id)` | `GET /v1/admin/workspaces`, `GET /v1/admin/workspaces/:id` | workspaces.view | search name/id/owner email; detail: usage this period, AI cost, accounts (platform, name, status), extension online/last seen, recent publish failures, members |
| `suspendWorkspace(id, reason)` / `restoreWorkspace` | `POST /v1/admin/workspaces/:id/suspend` / `restore` | workspaces.suspend | see below |
| `startViewAs(id, reason)` | `POST /v1/admin/workspaces/:id/view-as` → `{workspaceId, name, until}` | workspaces.view_as | 30 min on this session; audited |
| `endViewAs()` | `POST /v1/admin/view-as/end` → `{ended}` | workspaces.view_as | |
| `staff()` | `GET /v1/admin/staff` → `{staff[], roles[]}` | staff.view | |
| `addStaff({email, roleId, reason})` | `POST /v1/admin/staff` | staff.manage | an existing account; 404 no account, 409 already staff |
| `setStaffRole(userId, {roleId, reason})` | `PATCH /v1/admin/staff/:id` | staff.manage | 409 the last Super admin; 403 granting or touching more than you have |
| `disableStaff` / `enableStaff` / `resetStaffTwoFactor(userId, reason)` | `POST /v1/admin/staff/:id/disable` · `/enable` · `/reset-2fa` | staff.manage | disable ends their admin sessions' checks; reset removes their two-step login |
| `createRole({name, description, permissions, reason})` / `updateRole(id, patch)` / `deleteRole(id, reason)` | `POST /v1/admin/roles`, `PATCH /v1/admin/roles/:id`, `POST /v1/admin/roles/:id/delete` | roles.manage | 403 a permission you don't have; 422 a "coming" permission or a bad name; 409 deleting a built-in or used role, duplicate name |
| `audit({staff, action, target, from, to, page})` | `GET /v1/admin/audit` → `{items, page, pageSize, total, staffOptions, actions}` | audit.view | `staff=cli` for command-line rows; dates are UTC days; 50 a page |
| `devActAs(userId)` | — | **mock-only** | the demo's staff switcher (scenario panel) |

- **Suspended workspace**: `Workspace.suspended: true` (and in the session's workspace); every non-GET workspace route except billing and `settings.exportAll` answers 403 `permission_denied` "This workspace is suspended: nothing is published and changes are off. Contact ContentBee support." with `fields.suspended: "true"`; queued publish jobs fail with "Not published: ContentBee support suspended this workspace."; reads keep working.
- **View as customer**: the admin frame sends `X-Workspace` (the viewed workspace) and `X-View-As: 1` on the customer routes. With a live grant, only the reads in `VIEW_AS_ROUTES` (session, workspace, clock, members, products, onboarding, media, posts, counts, quality checks, campaigns, research, automation, accounts, jobs, analytics, audit, comments, video) answer, as the Viewer "ContentBee support"; any other route → 403 `fields.viewAs: "not_shown"`, any change → 403 `"read_only"`, no live grant → 403 `"ended"`. An `<img>` load without the header is accepted on the same allow-list.
- **A workspace without a name** (setup never finished, `name: ""`): `Workspace.initials` and the client list's are the label's letters ("YW" for "Your workspace"); the admin routes suspend, restore and view it like any other, and `viewAs.name` and the audit row's target say "<Owner>'s workspace" (else "Unnamed workspace"). `admin.workspaces` keeps `name: ""`; the web writes the same label.

## BT1 · Software and online services (2026-12-24)
No new route. What the workspace sells comes from its business type (`Workspace.category`; the type's `productKind`), and one shared set of checks (`shared/rules/business-kind.ts`) serves the API and the mock.
- `GET /v1/onboarding`: a starter may have `productKind: "software"` (missing = goods); its example products may have `price: null`, `description`, `billingPeriod`, `linkKind`. `DraftProduct` (draft, first plan, finish) takes `billingPeriod` and `linkKind`. Finishing a software setup stores plans and features, and the brand kit starts with calls to action from what their links open.
- `Product`, `POST /v1/products`, `PATCH /v1/products/:id`: `billingPeriod` (`month` | `year` | null) and `linkKind` (`signup` | `trial` | `demo` | null). For a **software** business: the price is optional, `url` must be a web address (422 `fields.url: "invalid"`; "https://" is added when missing), a billing period is kept only with a price, and stock, sizes and code are not stored. For a **shop**: either field → 422 (`fields.billingPeriod` / `fields.linkKind`: `"kind"`), and its answers don't have them; nothing else changed.
- `POST /v1/products/analyse-photo`, `POST /v1/onboarding/analyse-photos`: for a software business (or the software type picked in setup) the picture is read as a screenshot; a short video is read by its cover. Never a price, a trial or a link.
- `POST /v1/campaigns`, `/propose`: `type` is one of all types, and the service accepts only the business type's own (`campaignTypesFor`): goods Sale, New arrivals, Holiday, Giveaway, Restock, Something else; software Launch, New feature, Free trial, Discount, Webinar or event, Holiday, Giveaway, Something else. Another → 422 `invalid` "“Restock” isn't a campaign type for your kind of business. Pick one of: …". "Free trial" needs a picked plan whose link opens a free trial (or the business's own words that say it has one) → else 422. A plan sent back with a shop's word → 422 naming it.
- `POST /v1/posts/:id/submit` of a software business fails (422, the draft kept) on "No shop words", on a trial the plan doesn't have and (fix 2026-12-25) on "Call to action fits the link" (a trial to start over a link that doesn't open one); `GET /v1/posts/:id/quality` shows these lines. `POST /v1/comments/:id/approve` refuses a reply with a shop's word.
- `POST /v1/posts/rewrite` (and a change typed on Telegram): the link line under a software caption stays as it is; "Add price" writes the price with its billing period ("$39 per month").

## AD2 · Admin dashboard part 2 (2026-12-25)
21 more routes in `adminRoutes` (schemas in `shared/contract/admin-business.ts`), behind the same gate as AD1: 404 for anyone who isn't staff, 403 for the two-step code or a missing permission, a reason on every change, `private, no-store`. Lists have 25 rows a page.

| `api.admin.*` | Endpoint | Permission | Notes |
|---|---|---|---|
| `subscriptions({q, status, page})` | `GET /v1/admin/billing` → `{items, page, pageSize, total, counts}` | billing.view | search workspace name, owner's email or id; `status` = `all`, a subscription state (`incomplete`, `trialing`, `active`, `past_due`, `canceled`) or `ending` (set to end). `counts` per filter, whatever the search says. A row: workspace, owner, plan, state, cycle, own price + currency, trial end, period end, `cancelAt`, card ("Visa ending 4242", never more) |
| `subscription(id)` | `GET /v1/admin/billing/:id` | billing.view | `:id` is the workspace. The row plus billing email, card expiry, provider name, dates, pending downgrade, why a second trial was refused, posts of the period, the extra-posts ledger, the last 100 invoices with `refunded`, and `actions`: per action null (allowed now) or the reason why not |
| `extendTrial(id, {days, reason})` | `POST /v1/admin/billing/:id/extend-trial` | billing.manage | 1–60 days on a running trial. The provider moves the first charge; its webhook moves our dates and clears the reminders already sent |
| `cancelPlan(id, reason)` / `resumePlan(id, reason)` | `POST …/:id/cancel` · `/resume` | billing.manage | at the end of the trial or the paid period, like the customer's own button; the owner is told (app, Telegram, email) |
| `refundInvoice(id, {invoice, amount?, reason})` | `POST …/:id/refund` | billing.manage | `amount` left out = everything not refunded yet; more than that, or on an unpaid invoice → 422 `fields.amount`. The plan goes on; a refunded top-up keeps its posts |
| `grantPosts(id, {posts, reason})` | `POST …/:id/credits` | billing.manage | 1–500 extra posts for free in our own ledger (`reason: adjust`); no money moves, so the provider isn't asked |
| `plans()` | `GET /v1/admin/plans` → `{plans[], billing, trial}` | plans.manage | each plan with its values, `editedAt`, `subscribers` and `standard` (the code's values); the trial the same way |
| `updatePlan(id, {month, year, posts, workspaces, seats, gates, features, reason})` / `resetPlan(id, reason)` | `PATCH /v1/admin/plans/:id` · `POST …/:id/reset` | plans.manage | rules in `shared/rules/plan-edit.ts` (below); 422 names every wrong field. Reset = the code's values again; 409 when they no longer fit the plans beside it |
| `updateTrial({days, posts, workspaces, seats, researchRuns, weekPlans, aiCapUsd, remindDays, reason})` / `resetTrial(reason)` | `PATCH /v1/admin/trial` · `POST /v1/admin/trial/reset` | plans.manage | one trial for every plan (2–60 days, at most 3 reminders) |
| `ai({from?, to?})` | `GET /v1/admin/ai` | ai.view | UTC days, both included (the last 30 by default, at most 366; 422 `fields.range`): total (cost, calls, tokens, posts, cost per post), every day, by model, by agent (`AI_TASK_LABELS`), the 20 most expensive workspaces, and today against the alerts. Counted like the `cost-report` command (`aiUsageBetween` and `aiCostReport`; a test compares them) |
| `system()` | `GET /v1/admin/system` | system.view | the 8 queues (waiting, running, set for later, failed, stuck, oldest waiting) or `queues: null` + `queuesNote` when Redis doesn't answer in 5 s; posts published and failed per platform over 7 days (platforms from the registry) with the most common reasons; paired and connected extensions by version; errors in 24 h and 7 days (failed posts, AI jobs, Telegram updates, payment events) |
| `jobs({queue, list, page})` | `GET /v1/admin/system/jobs` | system.view | `list` = `failed` (newest first) or `stuck` (longest first). A job shows its ids, its name, its tries and its error's first line with secrets and addresses removed (`jobReason`), never its data |
| `retryJob({queue, job, reason})` / `removeJob(…)` | `POST /v1/admin/system/jobs/retry` · `/remove` | system.manage | only a job in the failed list: 404 when it is gone, 409 when it moved on. A retry gives it all its tries again and can't do work twice (work is claimed in Postgres) |
| `settings()` | `GET /v1/admin/settings` | settings.manage | switches (with `server: false` when the environment keeps one off), the server-only parts with their state, caption languages and market packs (on, off, coming) with how many workspaces use each, the AI cost warnings, the last 50 announcements; `at` = the API's clock |
| `updateSettings({switches?, captionsOff?, marketsOff?, aiAlerts?, reason})` | `PATCH /v1/admin/settings` | settings.manage | only what is sent changes. 422: the last caption language, the default market pack, anything that isn't in the registries |
| `createAnnouncement(input)` / `updateAnnouncement(id, input)` / `deleteAnnouncement(id, reason)` | `POST /v1/admin/announcements` · `PATCH …/:id` · `POST …/:id/delete` | settings.manage | `{text (3–280, plain), level (info, warning, critical), audience (all, plan, workspace), audienceId, startsAt, endsAt, reason}` |

- **Overview** also answers `aiAlerts[]` (today's AI cost passed a daily warning), and its monthly revenue counts what subscriptions really pay (their own price).
- **Audit actions**: `billing.trial_extended`, `billing.plan_canceled`, `billing.plan_resumed`, `billing.refunded`, `billing.posts_granted`, `plan.changed`, `plan.reset`, `trial.changed`, `trial.reset`, `settings.changed`, `job.retried`, `job.removed`, `announcement.created` / `changed` / `deleted`. A change of our own data and its row are one transaction. For a change somewhere else (the provider, a queue) the row is written first, and a refusal adds a second one, `<action>_failed`, with the error. A request that changes nothing writes nothing. The customer's own activity log says "ContentBee support" did it.
- **Billing** (`packages/billing/src/support.ts`, `BillingProvider.extendTrial` / `refund`): every step that moves money or a charge's date goes through the provider, and our rows change only when its signed webhook arrives (the fake provider sends it at once). Paddle or Polar (B11b) implement the same two methods.
- **What may be saved on a plan**: prices in ContentBee's billing currency only, two decimals, a year between one and twelve months' price; a bigger plan costs more and never offers less (posts, workspaces, seats, gates); more than one workspace needs "Client workspaces" and the other way round; 1–12 feature lines of 80 characters, with the registry placeholders (`{enabledPlatforms}`, `{captionLanguageCount}`). Name, tagline, order and "Most popular" stay in the plan data in code.
- **Product settings** (`shared/rules/system-settings.ts`): one row per key in `admin_settings`, code defaults for everything missing or malformed. `settingsReader` (`packages/db`) keeps a copy in each process: the API reads its own change at once, the others within 15 seconds. `switchOn(settings, id, env)`: the environment is the upper bound.
  - `browser_posting` (env `BROWSER_ROUTE_ENABLED`): off = the gateway hands out nothing to any extension (posts, comment replies, reads) and tells the connected ones; due posts wait, then fail with the reason after the grace time.
  - `weekly_research` (env `AI_RESEARCH_AUTORUN`): off = no automatic research, week plan, trend check or learning report; "Run again" still works.
  - Only on the server: `BILLING_PROVIDER`, `AI_PROVIDER` and the AI spending caps, `GOOGLE_CLIENT_ID`, `TELEGRAM_BOT_TOKEN`, `META_APP_ID`, `IMAGE_ENGINE_ENABLED`, `VIDEO_MAKER_ENABLED`. They need keys or are wired once at start-up; the page shows their state.
  - A caption language or market pack that is off can't be newly chosen: `workspace.update` (languages), `settings.setCountry` and `clients.create` answer 422; `regions.list`, the sign-up's guess of the country and onboarding don't offer it. A workspace that already uses it keeps it.
- **Test routes** (only in `testing/e2e-server.ts`): `POST /v1/test/admin/failed-job` leaves a job that failed once, `POST /v1/test/admin/reset` undoes settings, announcements and plan edits.
