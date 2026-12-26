# Browser route: the TrendBerry extension (X1; LinkedIn in §12)

Owner decision 2026-12-21 (DECISIONS). Official APIs stay the default route. The browser route lets a customer's own
Chrome or Brave post for them through the TrendBerry extension, where they are already logged in. It is the launch
publishing route for the first paying customers (B12 note in ROADMAP); the Meta API route (App Review + business
verification) comes later. Never social passwords; the extension never reads or sends cookies, passwords,
screenshots or page content.

Code: `apps/extension` (MV3), `packages/shared/src/rules/browser-{protocol,route,texts}.ts`, `apps/api/src/browser/`
(gateway + extension endpoints), `apps/api/src/services/browser.ts`, `packages/engine/src/browser.ts`,
`packages/db/src/repos/browser.ts`, migration `0020_browser_route`.

## 1. Route per plug-in, per workspace
- A plug-in declares the routes it supports in its manifest: `routes: ["api", "browser"]` and
  `browser: { formats, homeUrl }` (plugin-contract.md). No platform name is hard-coded anywhere else.
- The workspace setting `workspaces.publish_route` (`api` | `browser` | null = the server default
  `PUBLISH_ROUTE_DEFAULT`). The engine picks the browser adapter for a job when the workspace route is `browser` and the
  plug-in supports it (`platformRoute`); the route is stored in the job's checkpoint so metrics follow the same route.
- Choosing `browser` needs the one-time risk notice ("I understand" checkbox; `browser_ack_at/by`, audited).
- **(LI1) Two kinds of notice, one rule** (`noticeAccepted` in `rules/browser-route.ts`): the *general* notice above
  covers every platform without one of its own; a platform whose manifest has `browser.notice` (LinkedIn) has its *own*
  notice, kept per platform with who and when (`workspaces.platform_notices`, migration 0031). One never stands for the
  other. Until the notice that covers a platform is accepted, the extension doesn't open it, no account of it is listed
  or can be linked, and no job for it is handed out (checked again at every hand-out). Workspaces that paired a browser
  before LI1 all accepted the general notice, so nothing changed for them.
- **(LI1) A platform whose only route is the browser** goes this way whatever the workspace setting says, and the
  Accounts card says so ("Posts for LinkedIn always go out from your own browser.").
- Kill switch: `BROWSER_ROUTE_ENABLED=false` (env) stops every browser post and metrics read; the workspace's
  "Pause browser posting" does the same for one workspace. Posts wait, then fail with a clear message after the grace.

## 2. Devices, pairing, tokens
- `browser_devices` is global (one browser, several workspaces: agencies); `browser_device_links` ties a device to a
  workspace with the member who paired it (RLS per workspace). Several devices per workspace are fine.
- Pairing: the owner shows a code in Settings → Accounts (`TB-XXXX-XXXX`, 8 characters without look-alikes, sha256
  hashed, 10 minutes, one use, `browser.pairCode` limited to 10 per 10 minutes per person). The extension posts it to
  `POST /v1/extension/pair` (limited per IP, 10 per 10 minutes); a new browser gets a device token (32 random bytes,
  shown once, stored as a sha256 hash); an already paired browser (its token as Bearer) just gains the workspace.
- Tokens rotate every `BROWSER_TOKEN_ROTATE_DAYS` (server sends `rotate` in the handshake; the previous hash still works
  for 10 minutes). "Disconnect this browser" revokes the workspace's link; the last link revokes the device (the
  extension is told `revoked` and forgets its token).
- The pairing member must stay active and allowed to manage; otherwise the device stops serving that workspace.

## 3. Protocol (versioned, zod-checked both ways)
`packages/shared/src/rules/browser-protocol.ts`, `PROTOCOL_VERSION = 1`. WebSocket `GET /v1/extension/socket` (WSS only
outside localhost: production extension builds refuse http and localhost origins).
- Client → server: `hello {v, token, ext{version, browser}}`, `ping`, `progress`, `result {jobId, data}`,
  `error {jobId, code, message ≤ 300, stage before_submit|after_submit}`, `rotated`. Strict objects: unknown fields fail.
- Server → client: `welcome {deviceId, workspaces, heartbeatMs, dailyCap, paused}`, `update_required {min}` (+ close
  4426; minimum `EXTENSION_MIN_VERSION`), `rotate`, `job`, `cancel`, `pong`, `revoked` (close 4401).
- **(LI1)** `PLATFORM_MIN_VERSION`: the first extension version that knows a platform added later (LinkedIn 1.0.25). An
  older extension refuses any message that names such a platform, so the gateway never sends it one, not even inside an
  account look. Deploy the server before a new extension.
- **(BR1)** 1.0.26 is only the new name and look (**TrendBerry Publisher**, icon, popup). Permissions, protocol and minimum
  versions didn't change, so 1.0.25 and older stay connected and still pair: the server reads a code with or without its `TB-`.
- Jobs: only `publish` (mode `post` | `check`), `readMetrics`, `listAccounts`, `ping` (and, from R1–R4, the read-only
  `readTrends`, `readInsights`, `readComments` and the approved-only `postReply` (mode `post` | `check`), §9–§11). Media are tokens for
  `GET /v1/extension/media/:token` (device Bearer + a short-lived signed media link of a workspace the device serves);
  metric URLs must be on the plug-in's own hosts. Answers are checked against the kind's schema before they are stored.
- Heartbeat every 20 s keeps the MV3 service worker alive (Chrome ≥ 116); online = connected and seen within 60 s.
  The extension reconnects with backoff and an alarm once a minute.

## 4. Jobs, publishing and results
- `browser_jobs` is the relay (unique per workspace + kind + key). The worker's browser adapter writes the job, wakes
  the API's gateway (Redis `cb:browser:wake`; a 1-second loop catches anything missed), and waits for the answer.
- Device picking: the kill switch → `browser_off`; workspace paused → `browser_paused`; else an online device whose
  scanned accounts include the account, else an unscanned online device, else `account_not_in_browser` /
  `browser_offline`. One job at a time per device.
- Waiting codes never use a try: the job waits ("… Waiting for your browser") and is woken when a device connects or the
  workspace resumes; after `BROWSER_GRACE_MINUTES` it fails with the fix (the usual failure alert on Telegram).
- **(R0) Remind before, not after.** The scheduler's tick (`browserReminders`) looks at approved/scheduled posts due
  in the next `BROWSER_REMIND_BEFORE_MS` (1 h) on the browser route; if `pickDevice` answers `browser_offline` or
  `account_not_in_browser` it sends ONE notice per post and time: in-app (kind `browser_reminder`, link
  /app/accounts) and Telegram (`browser_reminder`, "⏰ Open Chrome or Brave with the TrendBerry extension on your
  computer so your 18:00 post on <Platform> can go out.", obeys the `publish_failed` preference). Deduped by an audit
  row `post.browser_reminder` with `detail.at` = the post's time (a moved post is reminded again). Never for the API
  route, a paused workspace, paused browser posting, the kill switch, a paused campaign or a post already running.
  Texts: `browser-texts.ts` (`reminder`), `reminderText()` in `rules/browser-route.ts`.
- **(R0) One tap after a miss.** When the grace window ends with nothing pressed, the job's checkpoint gets
  `browserMissed: true` (job view `browserMissed`). A failed post whose failed jobs are all missed (never
  `needsCheck`) offers three choices on the Queue's failed card, in the calendar's post sheet and on Telegram (the
  failure alert's buttons ▶️ Post now / 🕒 Move to the next good time / ⏭️ Skip): `POST /v1/posts/:id/missed`
  `{choice: post_now | next_time | skip}` (access `publish`). **Post now** retries every job (a fresh waiting time;
  refused while paused); **Move to the next good time** puts it back on the schedule at the best free hour at least
  1 h ahead (`nextGoodTime`: the planning grid, 08–22, not another post's time, not a lesson/insight's avoid hour);
  **Skip** takes it off the schedule as a draft (event `skip`, failed → draft). Audit `post.missed_choice` with the
  choice (via web or Telegram); the same choice again answers the post as it is, any other request is 409.
- Daily cap per account (`BROWSER_DAILY_CAP`, default 3): an extra post waits for room (30-minute polls), never fails.
- Dedupe: the job key is the engine's job key; the extension remembers finished keys and answers a repeat from its
  record. An error after the post button (`after_submit`) is class `unknown`: the engine runs `findExisting` (a
  `check` job: the extension looks for the caption on the account's recent posts) before any second try.
- **Never an automatic second post (round 9, after live double posts 2026-12-22).** Once a browser publish job has
  pressed the post button (`publishCalledAt`), a check that finds nothing does NOT post again: the job is held as
  failed with `needsCheck` (attempt code `needs_check`), and the Queue's failed card says "We pressed Publish on
  <Platform> but couldn't confirm the post. Check your page, then choose “It's there” or “Post again”." Only a person
  can act: **It's there** (`POST /v1/publishing/jobs/:id/confirm`, optional https link → published, audit
  `post.confirmed`) or **Post again** (confirm dialog → `retry` with `repost: true`, audit `post.repost`, exactly one
  new dispatch). A plain retry (web or Telegram's 🔁) of such a job is refused (409). Every post-mode dispatch is its
  own `browser_jobs` row (key `<job key>` then `<job key>:d2`, `:d3`…, counted in the checkpoint's `dispatches`); a
  post-mode row is never reopened and re-sent (only `check` rows are). Server guard in the browser adapter: a
  post-mode dispatch is refused (`needs_check`) when an earlier row of the same publish job was sent, finished, or
  failed after the post button, unless the dispatch carries the person's "Post again".
- Each row keeps every progress step the browser reported with its time (`browser_jobs.steps`, `[{at, step}]`, at most
  200; migration 0021), so a live run can be read afterwards (e.g. `caption_counted:<n>`, `share_trusted`).
- The post's URL is its publish id (metrics read it). Results go into the same post status, job steps and audit lines.
- Metrics: `readMetrics` once a day for 7 days (`24h`, `2d` … `7d`; no 1-hour read, no weekly pull); stored with
  `post_metrics.source = 'browser'`; first results end with "(from the page)". Views stand in for reach when the page
  shows no reach. Account-day pulls are skipped for browser-linked accounts.
- Accounts: `listAccounts` reports the Pages / accounts the browser can post to and whether someone is logged in; the
  owner picks one ("Post here") and it is stored as a normal social account with `link = 'browser'` (no token, no
  access end). A Facebook Page carries two ids: its profile id (the account's `externalId`, `profile.php?id=…`) and
  its Business Suite asset id (`assetId`, read from the card's `asset_id=` / `page_id=` links). The asset id lives in
  the browser's scan (`browser_devices.accounts`), not in `social_accounts`: the engine copies it into the publish
  job's `account.assetId` from the picked browser's scan (else any scan of the workspace). No asset id (a scan by an
  older extension) → the post stops with `account_not_found`, "Look for your Pages again"; a new scan fixes it. Health per platform: ok, noBrowser, notFound, paused, off, loggedOut, noAccount.

## 5. Audit
Every action has an audit line: notice accepted (also a platform's own one, every time), route changed, code shown, browser connected (name, browser,
version), disconnected, paused / resumed, scan, account linked, and one line per extension answer
("Browser “Chrome on Desk” posted on Facebook: <url>", "… stopped on Facebook (publish): ui_changed, after pressing Post").
Never captions or page content.

## 6. The extension (apps/extension)
MV3, TypeScript, esbuild. Popup (paired status, workspaces, last jobs, Pause, Disconnect, version), service worker
(socket, queue: one job at a time, pacing, daily cap, dedupe, expiry), a background (minimised) window per job,
per-platform versioned drivers with all selectors in one file per platform (`src/drivers/<platform>/selectors.ts`,
**unverified on the live sites until the X1 browser test**), step timeouts, self-checks, `ui_changed` stop (nothing
guessed), English platform UI only (`unsupported_language` otherwise). Details: `apps/extension/README.md`.
- Builds: `pnpm --filter @contentbee/extension build` (production; `EXTENSION_API_ORIGIN=https://…` required),
  `build:dev` (localhost:4000), `zip` → `dist/trendberry-extension-<version>.zip` (tester zip, folder contents at the
  root) and `dist/trendberry-extension-<version>-store.zip` (Chrome Web Store package, no `key`, no source maps).
  `dist/` is git-ignored. The version shows in the popup.
- Permissions: `storage`, `alarms`, `scripting`, `debugger` (debugger mode, below); hosts `https://*.facebook.com/*` (www and business), `https://*.instagram.com/*`, `https://*.linkedin.com/*` (LI1) and the
  API origin. Jobs may only point at `PLATFORM_HOSTS` (Facebook: www, bare, m, business, web; LinkedIn: www and bare). Justifications and the store listing: `apps/extension/STORE.md`; privacy policy text:
  `apps/extension/PRIVACY.md` and the public page `/privacy/extension` (texts in `browser-texts.ts`).

### Formats the drivers support (first release)
| Platform | Formats | Notes |
|---|---|---|
| Facebook Page | text, image, carousel (several photos), video, reel | Through the Meta Business Suite composer (below). Video and Reel are a video post there (no separate Reels flow). |
| Instagram | image, carousel, reel | No link after Share: the driver reads it from the profile (up to 4 recent posts, by caption). |
| LinkedIn (1.0.25) | text, image, carousel (several photos), video | As the linked Company Page or the person's own profile (§12). A Reel is posted as an ordinary video. |
Stories are not supported. Anything else answers `unsupported_format` before any page is opened.

### Facebook: Meta Business Suite composer (owner decision 2026-12-21)
The live check showed the TEST Page is a "new Pages experience" Page: its profile page offers only "Switch into …'s
Page" / "Switch Now" and has no composer. So the extension posts Page posts in Business Suite:
`https://business.facebook.com/latest/composer/?asset_id=<assetId>` (it posts as the Page with no profile switching).
Driver `facebook.publish@2`:
1. Open the composer (heavy app: wait ≤ 30 s for the caption box and Publish).
2. "Post to" (a combobox; Business Suite pre-selects the Page AND its linked Instagram). Live markup (2026-12-21): a
   `[role=listbox][aria-multiselectable=true]` of `div[role=option][aria-selected]`, each with a platform badge
   `<img alt="Facebook">` / `<img alt="Instagram">`, no checkboxes (the privacy rows are a separate `[role=grid]`).
   The driver (`facebook.publish@3`) keeps the Page selected and deselects every other option (Instagram badge or
   another name), re-reading `aria-selected` after each click and clicking once more if it didn't change; closes the
   list with Escape; then the combobox must read exactly the Page's name, or else the reopened list's selection is
   the truth. An unknown list shape stops with `ui_changed`, `before_submit`, naming the step.
3. Media: "Add photo/video". Live 2026-12-21 it makes a DETACHED `<input type=file>` and calls its `click()`
   (nothing enters the page, no menu). So every job tab also gets a page-world hook (`hook.js`, injected with
   `world: "MAIN"`, inert until armed): the driver arms it right before the click; while armed it replaces
   `HTMLInputElement.prototype.click` / `showPicker` for file inputs only, so the computer's file window never opens,
   and keeps the input; the driver sends the files by `window.postMessage` as plain bytes (`{name, type, buffer:
   ArrayBuffer}`, with a nonce; a File cloned across worlds isn't reliable, live 2026-12-22) and the hook builds the
   `File` objects in the page's world, sets them on the SAME caught input with a DataTransfer, fires `input` +
   `change` and answers with the count and whether `change` was seen; then it is disarmed and the methods restored.
   Inputs that enter the page (or a menu "Upload from computer/desktop" first) still work. Without an armed hook
   nothing is clicked; no input caught within 5 s → `ui_changed` before submit. Each sub-step is a progress step
   (`picker_caught`, `files_set`, `change_sent`, `uploading`, `upload_seen`) and a stop names the sub-step.
   Success sign (`facebook.publish@5`, live 2026-12-22: no `blob:` previews, fbcdn thumbnails): inside the "Media"
   section, once per file, "Remove photo/video", "Edit photo/video" or a "<w> x <h>" size label (text or
   aria-label; a blob preview still counts), and no VISIBLE progress bar (Business Suite keeps a zero-size one).
   Text-only posts skip this.
4. Caption into the box labelled "Write into the dialogue box…", checked after typing.
5. "Share to Facebook Story", "Boost" and "Set date and time" must be off (switched off if on).
6. Publish once when enabled (last checks first: "Post to", caption, switches). From here every stop is
   `after_submit`.
7. A sign it went out ("published" text, or the composer closing / moving on; if Business Suite moves the tab to
   another page, the job goes on with the next step).
8. The link: from the public Page (`profile.php?id=<profile id>`), matched by caption (up to three looks). Not found →
   `found: false` ("posted, link unknown": the engine looks again before any second try). "Check" mode reads the same
   public Page and needs no asset id.
Debugger mode (owner, 2026-12-22): a minimised window has no layout, and an unfocused window covered by the main
browser window counts as hidden (Chrome's occlusion tracking), so Instagram's menu never drew; a focused window didn't
help either, because Windows' foreground lock leaves it behind ("blinks"). So each job attaches `chrome.debugger`
(protocol 1.3) to the job's OWN tab only and sends `Emulation.setFocusEmulationEnabled {enabled: true}`,
`Page.setWebLifecycleState {state: "active"}` (again after each navigation) and `Emulation.setIdleOverride`; the page
then draws and acts focused while its window (normal, 1280×900, `focused: false`) is behind. It detaches when the job
ends, also on errors and aborts. Only those three commands are allowed in code (no `Network.*`, storage, cookies,
`Runtime.evaluate`). Since round 7 (owner, 2026-12-22) `Input.insertText` and `Input.dispatchKeyEvent` (Enter between
lines) are allowed too, only to type the job's caption: the driver focuses the caption box and asks the service worker
(port message `type`) to type it with trusted input; without debugger mode it falls back to DOM typing (the caption
check below then decides). Instagram's caption box ("Add a caption…") is a Lexical editor: DOM typing showed text but
left the editor empty and Instagram shared without a caption (live 2026-12-22), so `instagram.publish@7` checks the
counter next to the box ("123/2,200") against the caption's length (exact or within 3 %/2 characters, never 0) and
the box's text, and otherwise stops before Share (`ui_changed`, "The caption didn't register…"). Business Suite
(`facebook.publish@8`) uses trusted typing too, with the DOM typing as fallback. Instagram's post page has no `h1`
and no `article` (live): "verify" waits for the caption's start in the right-hand panel (`main` or a dialog), never
matches an empty caption, and keeps the newest 4 candidates. Round 8 (`instagram.publish@8`, live 2026-12-22): a
caption ending in a hashtag leaves Instagram's hashtag suggestions open, and Share then drops the caption; the driver
closes them with ONE typed space (or a click on the dialog's heading without trusted typing; never Escape, a second
Escape starts closing the dialog), checks they are gone, waits 800 ms and checks the counter again before Share; the
counter value goes into the job's progress (`caption_counted:<n>`); metrics wait for the numbers or the photo instead.
Round 9 (`instagram.publish@9`, `facebook.publish@9`, extension 1.0.14): live, Instagram still shared without the
caption although the job had passed the counter check (it reached `submitted`, which comes after the check), so the
caption was lost at or after Share. Only the last step was stored then, so the exact cause isn't proven; the most
likely one is that a synthetic (DOM) click on Share leaves the Lexical editor focused and its text uncommitted. Debugger mode may now also
send `Input.dispatchMouseEvent` (a real left click), only at the centre of the job tab's caption box (to focus it
before trusted typing) and of the Share button, and only when `elementFromPoint` there is that element. Right before
Share the counter is read again (`caption_counted:<n>`) and Share is never pressed when it is missing, 0, off, or
suggestions are open; Share is a real click (`share_trusted`), or without debugger mode the box is blurred first
(`share_dom`). Facebook: Business Suite's "Are there more posts you want to …" dialog after Publish counts as a sign
it went out; the Page look scrolls the feed a few times (lazy loading, pinned posts first), and when the caption
isn't in the feed it opens the newest 3 photo links (`/photo/?fbid=`) one by one, where the caption shows in full
(action `photo`). If attaching fails (another debugger, e.g. DevTools, is
on the tab) the window is brought to the front instead and the job's popup log line says "debugger mode unavailable"
(progress step `debugger_unavailable`); if the person cancels Chrome's debugging bar mid-job, the window is brought
forward too. Chrome shows "TrendBerry Publisher started debugging this browser" while attached: the popup and the Accounts
install guide tell people that's normal. A driver wait that runs out while the page is
hidden stops with `window_hidden` ("The TrendBerry posting window was hidden or covered. Keep it open until it
finishes."; transient, retried like any stop before submit).
Round 10 (`instagram.publish@10`, extension 1.0.15, live 2026-12-22): Instagram's hashtag suggestion list can open
LATE, after the driver's first look (live: the counter said 119 of 118, within tolerance, but the list was open, so
the job stopped safely before Share). The driver waits 1.5 s after typing, closes the list, and checks again right
before Share (a typed space only once per job, otherwise the neutral click on the dialog heading); the stop reasons
say which it was (list still open, or a wrong count). Live result: Share with the full caption and hashtags (steps
`caption_focus_trusted` › `caption_trusted` › `caption_counted:119` › `caption_suggestions_closed:caption` ›
`caption_counted:120` › `submitted` › `share_trusted`), found by "verify", posted once. Facebook in the same test
published by itself and its link was found at once on the photo page (`photo/?fbid=…`).
Metrics read the post's own page (unchanged; a new-Pages-experience Page shows its public numbers there). Round 11
(`facebook.metrics@2`, extension 1.0.16, live 2026-12-22): a new-style Page's photo page has no `[role=article]`; the
post's own buttons (`aria-label` "React with Like to …" / "Comment on … post") show the post is there, and the numbers
are read around them. Live reads (Facebook 24h and 2d, Instagram) finished with zeros saved (`{}`, source browser) for
a post without reactions; reading non-zero numbers live is still unverified (fixtures only).
R4 (`facebook.metrics@3`, extension 1.0.23, after a live `ui_changed` on 2026-12-23): the numbers are read only inside
the post itself — its `[role=article]` that isn't a comment, a feed unit `[aria-posinset]`, or on a `/photo/?fbid=` page
the main/dialog that holds the post's own action buttons ("Like", "Leave a comment", "Comment", "Write a comment…") —
never from comments, captions or the page around it (leaf `aria-label`s first, then the root's text); a post the page
says is gone ("This content isn't available …") fails `post_gone`; nothing found fails `ui_changed` (never a guess).
Fixtures `facebook/post-new.html`, `post-unit.html`, `gone.html`.
Instagram keeps instagram.com (`instagram.publish@2`, live 2026-12-21): "New post" (`svg[aria-label="New post"]`)
opens a small menu of links "Post" / "Live video" / "Ad"; the driver clicks the "Post" link that appeared (once, again
after 4 s), then uses the "Create new post" dialog's `form > input[type=file][multiple]`; the steps after the upload
(Next, Next, caption, Share) are still unseen live.
Instagram keeps instagram.com; Business Suite could post Instagram too later (the same composer, "Post to" with the
Instagram account), which would also avoid instagram.com's per-account login.

## 7. Install (testers now, store later)
Testers load the unpacked zip by hand (Developer mode); production customers install from the Chrome Web Store
(store-ready, not submitted yet; Brave installs from it too). The tester guide is in `owner-track.md` §12 and in the
app (Settings → Accounts → Connect your browser, texts in `browser-texts.ts`, screenshot placeholders
`install-1-download.png` … `install-7-pair.png`). Updates: replace the folder's contents with the new zip, click Reload;
the server's version check tells the extension when it is too old.

**Keep running with the window closed (R0, extension 1.0.17).** The manifest asks for the `background` permission.
Chrome's permission list says it "makes Chrome start up early (as soon as the user logs into their computer, before
they launch Chrome), and shut down late (even after its last window is closed, until the user explicitly quits
Chrome)" (https://developer.chrome.com/docs/extensions/reference/permissions-list). That only works while the
browser's own setting is on: Chrome's is "Continue running background apps when Google Chrome is closed"
(chrome://settings/system; the Enterprise policy `BackgroundModeEnabled` documents the same switch,
https://chromeenterprise.google/policies/background-mode-enabled/; Edge's policy page describes the Chromium
behaviour: started at OS sign-in, kept running after the last window closes,
https://learn.microsoft.com/en-us/deployedge/microsoft-edge-browser-policies/backgroundmodeenabled). Brave has
"Continue running background apps when Brave is closed" at brave://settings/system; Brave has no official page for
it and users report it is sometimes unreliable (e.g.
https://community.brave.com/t/problem-with-continue-running-background-apps-when-brave-is-closed/225784), so the
guide also says how to start the browser with the computer (Windows: a shortcut in `shell:startup`; Mac: Login Items)
and to keep the computer from sleeping at posting times. The in-app guide (Accounts → Connect your browser, section
"Keep posting with the window closed", `browserTexts().keepRunning*`), the README tester steps, STORE.md (permission
justification) and PRIVACY.md say this. Reconnecting needs no click: the service worker connects at start, on
`runtime.onStartup` and on the one-minute `cb-keepalive` alarm; a drivers test stops the service worker (CDP
`ServiceWorker.stopAllWorkers`) and waits for it to say hello again by itself. Not yet checked by hand on both
browsers: the supervisor's R0 browser test closes the window and checks the extension stays connected.

## 8. Tests
- Unit: `shared/src/rules/__tests__/browser.test.ts` (protocol, URLs, results, pairing codes, route rules, error
  outcomes, presence, page numbers); extension unit tests (`apps/extension/src/lib/__tests__`, build rules).
- API integration with a fake extension over a real WebSocket: `apps/api/src/__tests__/browser.int.test.ts`
  (`apps/api/src/testing/fake-extension.ts`).
- Drivers: `pnpm --filter @contentbee/extension test:drivers` (Playwright, the unpacked dev build, local fake Facebook
  and Instagram pages through `context.route`, a fake TrendBerry server).
- Mock e2e `apps/web/e2e/browser-route.spec.ts`; real-API e2e `apps/web/e2e-real/browser-route.spec.ts`.
- Contract parity: `apps/web/src/lib/api/__tests__/contract-parity.test.ts` (X1).
- R0: `apps/api/src/__tests__/offline.int.test.ts` (reminder once in the app and on Telegram, not for the API route /
  paused / paused browser posting / a browser online; missed post's three choices, idempotent, 409, Telegram Skip),
  `shared/src/rules/__tests__/offline-safety.test.ts`, web `lib/__tests__/publish.test.ts` (R0 cases),
  `e2e/publish.spec.ts` + `e2e/browser-route.spec.ts` (keep-running section), `e2e-real/offline.spec.ts` (test routes
  `/v1/test/browser/miss` and `/v1/test/prewrite`, only in the e2e server), drivers "(R0) a stopped service worker
  starts again by itself and reconnects".
- Round 9: `browser.int.test.ts` "a pressed post that can't be confirmed is never posted again by itself" (no second
  dispatch, plain retry 409, adapter guard, step history; "It's there" with a link; "Post again" = one new row);
  `telegram.int.test.ts` (🔁 refuses it); web `lib/__tests__/publish.test.ts` and `e2e/publish.spec.ts` (needs-check
  card, demo switch "Couldn't confirm the failed post"); drivers: Share without a real click blurs first (fixture: the
  caption is lost when Share is pressed while the editor has focus), the "more posts" dialog, a photo-only feed found
  on its photo page.

### Live check (`@live`, manual, never in CI; the owner's TEST Page only)
1. Local real-API stack (dev infra, `pnpm dev:api`, `pnpm dev:worker`, web on 3100 with the real API), Meta and
   Telegram env blank.
2. `pnpm --filter @contentbee/extension build:dev`, load `apps/extension/dist/unpacked` in Brave (Developer mode).
3. Log in to Facebook in that Brave profile as the owner of the TEST Page (and its Instagram).
4. Settings → Accounts → Your browser → tick the notice → Show a pairing code → pair in the extension popup.
5. Find my Pages and accounts → "Post here" on the TEST Page only.
6. Publish ONE text post now to the TEST Page; check the queue shows Published with the post's link and the audit line.
7. Read its numbers (the 24h metrics job, or run it by hand) and check "(from the page)" on the post.
8. Any `ui_changed`: note the step, fix `selectors.ts`, rebuild, Reload. Delete the test post afterwards.

## 9. R1 · Trend reading (built 2026-12-23; owner decisions 2026-12-21/22)
Read only, in the customer's own logged-in browser, at a human pace. Needs extension **1.0.20** (1.0.19–1.0.20: live fixes for new-style Facebook Pages) (`TRENDS_MIN_VERSION`); an older extension simply gets no trend jobs.

- **What is read** (per platform from the manifest's `browser.trends`; Instagram `hashtag`, `explore`, `competitor`; Facebook `competitor`): a niche hashtag's top posts, Explore/Reels (format, opening line, sound name), a chosen competitor's recent posts; each with likes / comments / views when the page shows them.
- **What is kept** (`TrendItem`, strict zod both ways): post URL, format, counts, a public snippet ≤ 150 characters with @mentions masked as "@…", hashtags (≤ 15), sound name ≤ 80, post time. Never commenter or liker names, comment text, other people's profile data, cookies, passwords or messages; an answer with any other field is refused.
- **Job**: `readTrends { platform, target: { kind, value }, maxPages, pauseMs: { min, max }, dailyPages, resumedAt? }`. The server's limits travel in the body; the extension applies the stricter of them and its own hard limits (`TREND_HARD`: 60 pages/day, 6 pages/job, pauses 2 s–2 min).
- **Pace (server, `engine/src/trends.ts`)**: one trend job per workspace at a time, the stalest page first over a rolling week (missed reads catch up when the browser comes back, one at a time), reading hours 08–22 in the workspace's time zone, a random 40–150 min gap between jobs, 4 pages per job, daily page limit per platform (`TREND_DAILY_PAGES`, default 30), never within 20 min before a browser post; a job nobody takes expires after 20 min. `TREND_FAST=true` (dev only, refused in production) reads at any hour with 1–2 min gaps and 2–6 s pauses.
- **Pace (extension, `lib/queue.ts`, `tabs.ts`)**: trend jobs run after every other job; a publish job that arrives aborts a running read; a random pause before every page after the first; daily pages counted per platform in local storage; background tab, the window is never focused; scrolling and navigation only, no clicks, no typing.
- **Full stop**: a checkpoint, login wall, "try again later", a warning or a block (`checkpoint`, `not_logged_in`, `rate_limited`, `blocked`) stops reading on that platform at once, in the extension (until a later `resumedAt`) and on the server (`trend_settings.stops`), withdraws its waiting reads, and sends one notice in the app (`trends_stopped`) and on Telegram. Reading continues only after the owner presses Resume in Settings → Trend reading.
- **Drivers**: `instagram.trends@1` (grid → post pages: counts from the page's meta description or the likes section), `facebook.trends@1` (the competitor's page feed: top-level articles only, comment/view counts by strict patterns). Tests: local fixtures `test/fixtures/trends/*` in `test/drivers.spec.ts`; `src/lib/__tests__/trend-queue.test.ts`.

### Browser test (owner's TEST accounts, read only)
1. API with `TREND_FAST=true` (and e.g. `TREND_DAILY_PAGES=10`); extension 1.0.20 (`pnpm --filter @contentbee/extension build:dev`), loaded and paired in the TEST workspace.
2. Settings → Trend reading: 5 hashtags, 2 competitors (e.g. Instagram @abtech2001 and Facebook "Test Account"), Save picks, turn on.
3. A read starts on the browser's next hello or tick: Settings shows pages today, last read, recent reads; the Research page shows "Platform signals · From your browser".
4. Check nothing was clicked or written, the window never took focus, and the stored rows hold only counts and short public text.

## 10. R2 · The page's own insights (built 2026-12-23; browser test pending)
Read only, in the customer's own logged-in browser, at trend reading's human pace and inside its budget and stops. Needs extension **1.0.22** (`INSIGHTS_MIN_VERSION`; 1.0.21 was the first build, fix round 1 → 1.0.22); an older extension gets no insights jobs. Own switch: Settings → Trend reading → "Your page's insights" (`trend_settings.insights_on`, default off), independent of the trend picks.

- **Which accounts**: per platform whose manifest has `browser.insights: true` (Facebook, Instagram), the workspace's OWN connected account (`accountsRepo.forPlatform`), and only when an online ≥ 1.0.22 browser's last account scan shows it; the job goes to that browser. Never another account.
- **Job**: `readInsights { platform, account: { id, name, handle, assetId? }, maxPages (≤ 6), pauseMs, dailyPages, resumedAt? }`. Answer `InsightsData` (strict both ways): `pages`, `sources` (insights / audience / profile / posts), `periodDays?`, `reach?`, `engaged?`, `followers?`, `followersChange?`, `profileVisits?`, `activeHours? { tz (IANA, the browser's), hours[24] 0–100, days[7]? }`, `formats? [{ format, share }]`, `topPosts? [{ url (own platform host), format, reach/views/likes/comments/shares?, postedAt? }]` (≤ 10). No caption, no names: any other field and the answer is refused.
- **Pages (direct URLs, no clicks)** — checked live 2026-12-23 (fix round 1):
  - Facebook (`facebook.insights@1`): Business Suite → Insights → Results `https://business.facebook.com/latest/insights/results?asset_id=<assetId>` (works with the asset id; a page id shows "Sorry, this content isn't available"). Metric cards: the label is `span[role=heading][aria-level=3]` ("Views", "Viewers", "Content interactions", "Link clicks", "Visits", "Follows"), its own box holds only the label, a zero-width space and "Export"; the total sits further down in the card, followed by a percent, the chart's axis labels, dates and unix timestamps. Business Suite shows viewers instead of reach ("New viewers metric"): Viewers → `reach` with the note `viewers` (shown as "Viewers"), Content interactions → engaged, Visits → profile visits, Follows → followers' change; Views and Link clicks aren't kept. Period from "Last 30 days: Nov 22, 2026 – Dec 21, 2026". Then Audience `https://business.facebook.com/latest/insights/people?asset_id=<assetId>&audience_tab=demographics` (`/latest/insights/audience` redirects to the home page; Facebook adds `business_id` itself): "Followers · Lifetime N"; below 100 followers who aren't friends the demographic cards say "You need 100 followers …" → the note `few_followers`, a normal outcome ("not enough followers yet"). Business Suite shows no "most active times" chart (read only if one ever shows). Then the public Page `pageUrl(id)` (followers in the header; its own feed posts — `[role=article]` or `[aria-posinset]` units, nested comments cut away — with reactions, comments, shares, views/plays). Without an asset id: the public Page only.
  - Instagram (`instagram.insights@1`, passed live): the own profile `https://www.instagram.com/<handle>/` (must show "Edit profile" / "Professional dashboard", else `wrong_account`; followers from the page's meta description or the header link; own post links from the grid), then the profile's own "Professional dashboard"/"Insights" link if it has one (read, never clicked; else `https://www.instagram.com/accounts/insights/?timeframe=30`, which worked live): accounts reached/engaged, total/new followers, period, "Most active times", content-type split; then up to 3 own posts (likes, comments, views; format).
- **Reading the numbers** (`drivers/insights-common.ts`, labels in `shared/rules/insights-page.ts`): metric cards first (`cardNumbers`: from each known heading up to the first box whose text right after the heading starts with a number, after filler words like "Export"/"Lifetime"/zero-width spaces; only that FIRST standalone number, `cardTotalOf`), then a label and the first number after it in its small container, aria-labels like "Accounts reached: 1,234" first; several label spellings per field; the "Most active times" chart from its bars' aria-labels, else a table, else bar heights against the hour axis (12a / 9 PM / 21:00); the content split from "Reels 62%"-style pairs. A page that shows nothing is skipped; only a read where no page gave any number fails (`ui_changed`, never a stop). Lists of top followers, cities and comments are never read.
- **Pace**: shared with trend reads (§9): one read job (either kind) per workspace at a time, the same gap and reading hours, publish first (a due post cancels a running read in the gateway and the extension), one daily page budget per platform for both kinds (`TREND_DAILY_PAGES`), 5 pages per insights job (hard 6). **Budget day (fix round 1):** every read job carries `day`, the workspace's local day; the extension counts `cb.trendPages` per that day (so a browser in another time zone agrees with the server) and keeps its own hard cap per its local day (`cb.trendHard`, 60 pages) as a safety net. A `daily_cap` refusal opens no page, counts nothing on either side, is no insights attempt, and moves the workspace's next read to its next midnight (no tight retry). Each own account at most every 46 h after its last attempt (done or failed); `TREND_FAST=true` → every 10 min. Insights go first when both are due.
- **Full stop**: the same stop per platform as trend reads; a checkpoint/login wall/block on an insights read stops both kinds on that platform (server + extension), withdraws pending reads of both kinds, one in-app `trends_stopped` notice + Telegram "🛑 Reading your insights stopped on <Platform>: …", until Resume.
- **Kept and used**: `account_insights` snapshots (migration 0023, `source = browser`, read_at, kept 120 days); hours moved into the workspace's time zone; the followers count on today's account day for browser-linked accounts; best-time grid blend (own results 0.6, audience 0.4); ESTIMATED rule insights `audience:hours:<p>` and `audience:format:<p>:<fmt>` with "From your browser: … read <date>" evidence (research, plan, learning loop, Undo); Analytics → "Your audience · From your browser"; Settings rows with last/next read. Tests: fixtures `test/fixtures/insights/*` in `test/drivers.spec.ts`, `src/lib/__tests__/trend-queue.test.ts`, `shared/rules/__tests__/insights.test.ts`, `apps/api/src/__tests__/insights.int.test.ts`.

### Browser test (owner's TEST accounts, read only)
1. API with `TREND_FAST=true` (and e.g. `TREND_DAILY_PAGES=10`); extension 1.0.22 (`pnpm --filter @contentbee/extension build:dev`), loaded and paired in the TEST workspace; `EXTENSION_MIN_VERSION` ≤ 1.0.22.
2. Accounts → look for Pages again (so the scan carries the Page's asset id); the TEST Facebook Page "Test Account" and Instagram @abtech2001 must be the workspace's connected accounts.
3. Settings → Trend reading → "Your page's insights": turn on "Read my insights in my browser". A read starts on the browser's next hello or scheduler tick (Facebook first, then Instagram after the gap).
4. Watch the background window: Business Suite Results → Audience → the Page; Instagram profile → insights page → own posts. Nothing clicked or typed, no focus taken.
5. Settings shows each account's last and next read; Analytics shows "Your audience · From your browser" (online hours, followers, reach, top posts, read date) and "What the AI learned" an ESTIMATED "Your … followers are online most around …"; the Best time grid changes; the audit log has "read the insights of your … account".
6. If a page shows a check: red stop in Settings, a bell notice and Telegram "🛑 Reading your insights stopped on …"; trend reading on that platform is stopped too until Resume.

## 11. R4 · Comment helper (built 2026-12-23; fix round 1 2026-12-23, re-test pending)
Owner decision 2026-12-22 (Research 2): reads extend to **comments on the workspace's own posts**; the only new write
is a **reply a person approved**. Needs extension **1.0.23** (`COMMENTS_MIN_VERSION`); an older extension gets neither
job. Own switch: Settings → Trend reading → "Comment helper" (`trend_settings.comments_on`, default off, managers,
audited `comments.on/off`). Which platforms: those whose manifest has `browser.comments: true` (Facebook, Instagram; LinkedIn from extension 1.0.25, §12).

- **Read job**: `readComments { platform, account, posts: [{postId, url}] (≤ 3, newest first), maxPages, pauseMs, dailyPages, day?, resumedAt? }`:
  the workspace's own posts on that platform published in the last 7 days (their stored links), each platform about
  every 4 hours (`TREND_FAST`: 10 min), only when an online ≥ 1.0.23 browser's scan shows the own account. Answer
  `CommentsData { pages, posts: [{url, comments: [{id, author, text, at?, replied}]}] }` (strict; ≤ 20 comments a
  post, text ≤ 500, handle ≤ 60). Never profile data, pictures, private messages, cookies or passwords.
- **Pace**: trend reading's (§9): one read job of any kind per workspace at a time, the same gap, reading hours,
  publish first, the shared daily page budget per platform (one page per post read) and the same full stop on a
  checkpoint/login wall/block (stops every read kind on that platform; Telegram "🛑 Reading comments stopped on …").
  The extension enforces its own ceilings again (`COMMENTS_HARD`, per-job post cap, background tab, no focus).
- **Drivers** (`facebook.comments@1`, `instagram.comments@1`, `drivers/comments-common.ts`): open the post's link,
  wait, read the comment list. Facebook: `[role=article][aria-label^="Comment by …"]` (replies "Reply by …"), id from
  the comment's `comment_id=` link (else a hash of author + text), a Page reply under a comment marks it `replied`.
  Instagram: the post's comment list, id from the comment's `/c/<id>/` link (else a hash). The account's own comments
  are left out on the server too. A removed post gives an empty list (Facebook) or `post_gone`.
- **Fix round 1 (extension 1.0.24, `REPLY_MIN_VERSION`; `facebook.comments@2`, `instagram.comments@2`)** — live 2026-12-23: on the post page Facebook acts as the PERSON's profile ("Comment as <person>", "You're commenting as <person>", "Switch to a different profile or Page"), and the Enter-sent reply never appeared. Now:
  - **Facebook replies only through Meta Business Suite as the Page**: step 1 on the post page is read only (the comment is still there; the Page's reply with this text isn't there yet; `check` ends here); step 2 opens `business.facebook.com/latest/inbox/facebook?asset_id=<assetId>` (the inbox's Facebook comments view, UNVERIFIED until the re-test; Messenger and other views are never opened or read), requires the address's asset id to be the Page's and the Page's name to show, finds the comment's row by the commenter and the start of its words, opens it, finds the reply composer, runs the identity guard, looks for the Page's reply first (never twice), types with trusted typing, presses the composer's own Send button (else a trusted Enter), and is done only when the box is empty and the reply shows with the Page's name. Text left in the box → `ui_changed` after the button (the server checks first). No asset id → `account_not_found` ("look for your Pages again"), after the identity guard on the post page (a person's profile → `wrong_account`). The job body's `account.assetId` comes from the last account scan.
  - **Identity guard (Facebook and Instagram)**: before typing, the boxes' labels/placeholders and the page's own short notices starting with "Comment as / Reply as / You're commenting as …" (never inside comments) are read; another name → `wrong_account`, nothing typed.
  - Post links keep their identity parameters (`postUrlKey`), so `/photo/?fbid=…` posts stay apart (live bug: all were "/photo").
  - The driver tests' background tab opens in front when there is no debugger mode (a throttled hidden tab could fail "The page didn't open"), and a page load also counts when the tab shows "complete" on a later look.
- **Reply job** (only after Approve, never Autopilot): `postReply { platform, account, url, comment: {id, author, start}, reply (one line), mode: post | check }`.
  The driver finds that comment (id, else author + start of text); `check` only looks whether our reply is under it
  (never types); `post` clicks that comment's Reply, prefers the reply box named after the author (Facebook "Reply to
  …"; Instagram's box must start with "@author"), types the approved text with the publish route's **trusted typing**
  (only into that box), sends with the box's submit button (trusted click) or a trusted Enter (CDP
  `Input.dispatchKeyEvent`, port message `enter`) where the page has no button, and verifies the reply shows under the
  comment. Answer `ReplyData { found, repeated? }`. Dedupe in the extension by job key and by platform + post +
  comment id (`cb.done`), so a repeated job answers `repeated` without typing. Errors: `ui_changed` /
  `post_gone` before the button (stop, nothing sent), a failure after the button → the server sends a `check` first.
- **Server** (`engine/comments.ts`): reply keys `reply:<commentId>:p<n>` (post) and `:c<n>` (check); a failure after
  the button or a timeout → a check job; a check that finds nothing allows one more post (at most 2); found → replied
  (audit `comment.replied`, in-app + Telegram "✅ Replied to …"); an approved reply waits up to 24 h for a browser
  that knows `postReply`.

### Browser test (owner's TEST accounts; the supervisor asks the owner before a reply is posted)
1. API with `TREND_FAST=true` (comment reads about every 10 min), extension 1.0.24 (`pnpm --filter @contentbee/extension build:dev`) loaded and paired in the TEST workspace; `EXTENSION_MIN_VERSION` ≤ 1.0.24; Accounts → look for Pages again so the scan carries the Page's asset id.
2. A post published by TrendBerry in the last 7 days on the TEST Facebook Page and/or Instagram @abtech2001 (its link stored), with a comment written by another account (or the owner's personal profile).
3. Settings → Trend reading → "Comment helper": turn on "Read comments and suggest replies". On the next scheduler tick the background window opens the post and reads its comments (nothing clicked or typed).
4. Approvals → Comments shows the comment with a suggested reply (or a flag: spam / abuse / needs you); Telegram gets "💬 New comment … Suggested reply: …" with ✅ Approve / ✏️ Edit / Skip; the bell has a "New comment" notice.
5. Approve (app or Telegram) → a `postReply` job checks the post page, then opens Business Suite → Inbox → Facebook comments for the Page (Instagram: the post page), types the reply in that comment's composer as the Page and checks it shows with the Page's name; the card says "Replied", Telegram "✅ Replied to …", audit "Approved a reply …" and "Replied to … on …".

## 12. LI1 · LinkedIn (built 2026-12-25; live test passed 2026-12-25)
Owner decision 2026-12-25: LinkedIn goes through the browser extension, not LinkedIn's API. It needs extension **1.0.25**
(`PLATFORM_MIN_VERSION`); an older one keeps working for Facebook and Instagram and is told to update when someone
connects LinkedIn. Everything of §1–§5 and §11 applies (waiting, reminders, missed posts, daily cap, dedupe, "It's there" /
"Post again", approved replies). LinkedIn has **no** trend and no insights reads.

Found in the live test (2026-12-25), LinkedIn's newer pages: the home page lists managed Pages in a "Manage" box by
their public address (`/company/<slug>/`, which sends an admin on to the numeric admin view); a post's own page has no
card marks and labels Like "Reaction button state: …"; and it offers **no way to comment as the Page**. So a Page's
approved reply is typed from the Page's **admin list of posts** (which still has the "switching identity" menu and says
"Reply as <Page>…"); who replies is read only in the post that holds the comment, and the Page's own logo counts as the
Page even when LinkedIn labels that picture with the commenter's name. A profile still replies on the post's own page.

### The rule, told plainly
LinkedIn's User Agreement and help page ("Prohibited software and extensions",
https://www.linkedin.com/help/linkedin/answer/a1341387) forbid tools and browser extensions that automate activity, and
LinkedIn can restrict or close an account that uses one. The owner accepted that risk for the product; the customer decides
for their own account. So the first step of connecting LinkedIn, everywhere, is its own notice (`browserTexts().notice`,
names from the registry): what TrendBerry does in the browser and never does (no password, cookies or private messages),
that LinkedIn's rules don't allow it and what LinkedIn can do, how the risk is kept low and that it can't be removed, that
it's a choice, a link to LinkedIn's own rule, a checkbox, **Continue** / **Not now**. "Not now" closes it and nothing was
opened. It is shown for every new connection, not when the account of a connected platform is changed.

### Connecting (Accounts, setup step 4; `components/platform/browser-connect.tsx`)
notice → a paired browser that is online and new enough (a pairing code, "Open your browser" or "Update the extension" when
not; the step goes on by itself) → "Find my accounts" (`POST /v1/browser/scan {platform}`) → pick one: a **Company Page** the
person administers or their **own profile** → "Post here". Reasons for an empty look have their own sentences (logged out, a
security check, LinkedIn in another language, a busy or paused extension, nothing found). `BrowserStatus` gives `notices`
and `candidates[].accountType`; the linked account's type is "Company Page" or "Personal profile".
- The look (`linkedin.accounts@1`): the home page with one click on "Me" (links to the Pages' admin views), the person's own
  profile (`/in/me/`), and at most 5 Page admin views (a Page counts only when its admin view opens). Kept: id, name, handle,
  picture, kind.
- Ids: a Page = its number; a profile = `in:<public name>` (a short hash when the name isn't in Latin letters).
- By itself (when a browser connects, "Find my Pages and accounts") the extension opens LinkedIn only while a LinkedIn
  account is linked. A look at one platform keeps what is known of the others. At most 3 looks per browser and minute.

### Drivers (`src/drivers/linkedin/`; all selectors in `selectors.ts`, matched by role, label and address, never by a CSS class; **never checked on the real LinkedIn yet**)
- **`linkedin.publish@1`**: a Page's post is written from its admin view (`/company/<id>/admin/page-posts/published/?share=true`,
  which posts as the Page), a profile's from the home page. The address asks LinkedIn to open the post window; that isn't
  documented, so the driver presses "Start a post" (or "Create" → "Start a post") when it doesn't. Checks before the button,
  each a stop with nothing posted: the window names exactly the linked account (`wrong_account`), it isn't set to a limited
  group (`limited_audience`; an unknown label goes on with a step in the log), no old draft with a photo (an old draft's text is
  cleared), every photo and video was taken (`media_unsupported` with LinkedIn's words), the text in the box is the approved
  text **word for word** (hashtag suggestions can swallow words). Looked at again right before Post. Post is pressed once.
  After it: LinkedIn's "View post" link gives the id; else the account's newest posts are searched for the text (two lists,
  two looks); a refusal or no answer is "maybe posted" and goes to the check, never to a second post. The post's link is
  `https://www.linkedin.com/feed/update/<urn>/`.
- **`linkedin.metrics@1`**: reactions, comments, reposts and impressions as the post's own page shows them; for impressions one
  more own page when needed (the Page's list of posts, or the analytics page a profile post links to). LinkedIn shows
  impressions only to the author, so they may be missing. Views stand in for reach. A deleted post answers `post_gone`.
- **`linkedin.comments@1`**: the comments the post's page shows (no "Load more"), number, name, words, time; the account's own
  comments are left out and its reply marks a comment as answered. A reply: LinkedIn comments as the *person* unless the Page
  is chosen, so the driver opens the post as the Page (`actorCompanyId`), looks at who the page names as the one commenting,
  and uses LinkedIn's "who comments" button once to choose the Page; when that can't be confirmed nothing is typed
  (`wrong_account`). Then "Reply" on that comment, that comment's own box (an old draft is cleared), the approved words
  compared word for word, the box's own button (never Enter, which starts a new line there), and the reply must show **under
  that comment**. The same words under another comment don't count as this answer.
- English LinkedIn only (`unsupported_language` otherwise). A login page, a security check or a restriction notice stops
  everything on LinkedIn (`not_logged_in`, `checkpoint`, `blocked`); what other people wrote in the feed never counts as one.

### Tests
- `apps/extension/test/linkedin.spec.ts` (26, in `test:drivers`) on fake LinkedIn pages (`test/fixtures/linkedin/`), unit tests
  beside the drivers; `shared/rules/__tests__/linkedin.test.ts`; `apps/api/src/__tests__/linkedin.int.test.ts` (a fake extension
  over a real WebSocket); web `components/platform/__tests__`, `components/publish/__tests__`, mock e2e `e2e/linkedin.spec.ts`,
  real e2e `e2e-real/linkedin.spec.ts` (sign-up to an approved reply; comments come from the e2e server's test route).

### Live test (owner's TEST Company Page only; the supervisor)
**Only the test Page "SpreadBloom Test" (number 144297881) may get posts. The real Page "SpreadBloom" (number 144296858) and the
owner's own profile never get a test post: check the number of the linked account before each step that posts.**
1. `pnpm db:migrate` (0031), then start the API, the worker and the web app with this code (`TREND_FAST=true` reads comments every
   10 minutes instead of about 4 hours; `EXTENSION_MIN_VERSION` ≤ 1.0.25).
2. `pnpm --filter @contentbee/extension build:dev`; in Brave open `brave://extensions`, Developer mode, Load unpacked
   `apps/extension/dist/unpacked` (or Reload when it is loaded already): the popup must say **1.0.25**. Brave asks for access to
   linkedin.com after an update: allow it.
3. In that Brave profile be logged in to LinkedIn (language English) as the person who administers the test Page.
4. In a **Software / app / online service** test workspace: Accounts → LinkedIn → Connect. The notice opens; "Not now" closes it
   and nothing opens in the browser. Again: tick the box, Continue. Pair the browser if asked → "Find my accounts". A window
   opens LinkedIn's home page, the own profile and the Pages' admin views, then closes.
5. The list shows the test Page, the real Page and the profile. Pick **SpreadBloom Test** ("Company Page"). The account card
   shows its name; open "How TrendBerry posts" and check the linked LinkedIn account is the test Page.
6. Write a post for LinkedIn only with AI: two or three short paragraphs, calm tone, at most 3 hashtags. Approve, "Publish
   now". Watch the window: the post window names the test Page, text typed once, Post pressed once. The post shows Published
   with a `linkedin.com/feed/update/…` link that opens the right post on the test Page.
7. The same with one photo, then two or three photos, then a short MP4 (3 seconds or longer).
8. Close Brave, schedule a post some minutes ahead: "Waiting for your browser"; open Brave: it goes out once.
9. Results: the 24-hour read (or run the metrics job by hand): reactions, comments, reposts and impressions as the page shows
   them, "(from the page)".
10. Comments: Settings → Trend reading → Comment helper on; write a comment on a test post from another account (or the
    personal profile). Approvals → Comments shows it with a suggestion. Approve: the reply appears once, under that comment,
    **as the test Page**, never as the person.
11. Any `ui_changed`: note the step in the post's job steps, fix `drivers/linkedin/selectors.ts`, rebuild, Reload. Delete the
    test posts on LinkedIn afterwards.
