# TrendBerry browser extension (X1)

The TrendBerry Publisher extension (Chrome and Brave, Manifest V3) posts the posts a customer approved in TrendBerry
(or that Autopilot scheduled) to their Facebook Page, Instagram account and LinkedIn Page or profile (LI1, 1.0.25+)
**from the customer's own logged-in browser**, and reads the numbers of those posts. TrendBerry's server sends it jobs over a WebSocket; the
protocol is `packages/shared/src/rules/browser-protocol.ts`.

It never reads or sends cookies or passwords, never sends screenshots or whole pages. It sends back only: the post's
link and id, numbers (likes, comments, shares, views, reach where shown), the names/ids/pictures of the accounts the
person can post to, and an error code with a short message; with the owner's switches on (R1–R4) also short public
text of the trend and insights reads and the text and display name of comments on the business's own posts. The only
write besides publishing is an approved comment reply (`postReply`, 1.0.24+: Facebook as the Page through Business Suite's Facebook comments, never Messenger; an identity check first). See [PRIVACY.md](PRIVACY.md).

## For pilot testers: install the extension by hand

1. Download the zip you were sent (`trendberry-extension-<version>.zip`).
2. Unzip it into a folder you **keep** (for example `Documents\TrendBerry extension`). Don't delete or move this
   folder: the browser loads the extension from it.
3. Open the extensions page: Chrome `chrome://extensions`, Brave `brave://extensions`.
4. Turn on **Developer mode** (top right).
5. Click **Load unpacked** and pick the folder from step 2 (the one with `manifest.json` in it).
6. Pin the extension: click the puzzle-piece icon in the toolbar, then the pin next to "TrendBerry Publisher".
7. In TrendBerry open **Settings → Accounts → Connect your browser** and make a code. Click the TrendBerry icon in the
   toolbar, type the code and press **Connect**.
8. Keep this browser running: posts go out from it at their time. It doesn't need an open window (R0, version 1.0.17
   and later, `background` permission):
   - **Chrome:** open `chrome://settings/system` and turn on **Continue running background apps when Google Chrome is
     closed**. **Brave:** open `brave://settings/system` and turn on **Continue running background apps when Brave is
     closed**. Closing the last window then keeps the extension posting; the browser's icon stays in the tray next to
     the clock. Choose **Exit** there only when posting should stop.
   - **Start with the computer:** with that setting on, the `background` permission makes the browser start when you
     sign in to Windows and stay in the background. If it doesn't on your computer: press **Windows + R**, type
     `shell:startup`, press Enter and put a shortcut to Chrome or Brave in that folder. On a Mac: System Settings →
     General → Login Items → add the browser.
   - A sleeping computer can't post: keep it awake around posting times (Windows Settings → System → Power & battery).
   About an hour before a post TrendBerry tells you (app and Telegram) if no browser that can post it is online.

**Updating:** when TrendBerry needs a newer extension, the popup says "Please update the TrendBerry extension".
Unzip the new zip over the same folder (replace its contents), then press **Reload** (the circular arrow) on the
extension's card in `chrome://extensions` / `brave://extensions`. Pairing is kept. Version 1.0.26 only changed the name
and the icon (TrendBerry Publisher, BR1): the same permissions and the same work, and codes now start with `TB-`.

Production customers will install from the Chrome Web Store (Brave installs from the Chrome Web Store too); the
store package is built below but not submitted yet.

## Build

```bash
# Development: talks to a local API (default http://localhost:4000), allows http/ws for localhost only
pnpm --filter @contentbee/extension build:dev
pnpm --filter @contentbee/extension build:dev -- --api-origin=http://localhost:4100

# Production: needs an https API origin (refuses http and localhost); uses wss
EXTENSION_API_ORIGIN=https://app.example.com pnpm --filter @contentbee/extension build

# The tester zip (manifest.json at the zip root). Production rules unless --dev or EXTENSION_DEV=1:
EXTENSION_API_ORIGIN=https://app.example.com pnpm --filter @contentbee/extension zip
EXTENSION_DEV=1 pnpm --filter @contentbee/extension zip      # localhost testers (http://localhost:4000)
```

Outputs (git-ignored):
- `dist/unpacked/` — the folder to "Load unpacked".
- `dist/trendberry-extension-<version>.zip` — the same folder zipped, for testers.
- `dist/trendberry-extension-<version>-store.zip` (production builds) — the Chrome Web Store upload: no `key`, no
  source maps.

Options:
- `EXTENSION_API_ORIGIN` / `--api-origin=` — TrendBerry's API origin (no path). The WebSocket URL is derived from it
  (`https` → `wss`; `http` → `ws` only for localhost in dev builds).
- `EXTENSION_PUBLIC_KEY` — the base64 public key for the manifest's `key`, which gives the unpacked extension a stable
  id across machines. Never put in the store package (the store assigns the id).
- The name, the pairing code's letters and the colours come from the brand config (`packages/shared/src/brand.ts`): the
  build fills in the `{{…}}` words of `static/` and the manifest. The icon is `assets/icon.svg` (the simplified mark).
- The version is `package.json`'s `version`; it shows in the popup ("Version 1.0.0"). Raise it for every release; the
  server's minimum version (`EXTENSION_MIN_VERSION` on the API) makes older ones show "Please update".

Signing: Chrome Web Store uploads are signed by the store. A signed `.crx` for self-hosting can be made with Chrome's
own packer (`chrome --pack-extension=dist/unpacked --pack-extension-key=<private.pem>`); keep the `.pem` secret and
out of the repo. Developer-mode testers load the unpacked folder and need no signature.

## How it works

- `src/background.ts` — the service worker: pairing (`POST /v1/extension/pair`), the socket (`/v1/extension/socket`:
  `hello` → `welcome`, a `ping` every 20 s, which keeps an MV3 service worker alive on Chrome ≥ 116, reconnect with
  backoff 1 s → 60 s with jitter, an alarm every minute), token rotation, `update_required`, `revoked`.
- `src/lib/queue.ts` — one job at a time, a pause between jobs, dedupe by job key (a key that already posted returns
  its stored result with `repeated: true`), the daily cap per account, Pause, expiry, timeouts (publish 8 min).
- `src/tabs.ts` — runs a job: downloads media from `<api>/v1/extension/media/<token>` with the device token, opens a
  normal 1280×900 window that stays behind the person's windows, attaches `chrome.debugger` to that job tab only
  (debugger mode, 2026-12-22: `Emulation.setFocusEmulationEnabled`, `Page.setWebLifecycleState` "active",
  `Emulation.setIdleOverride`; since round 7 also `Input.insertText` / `Input.dispatchKeyEvent` (Enter) to type the
  caption into the focused caption box when the driver asks with a port `type` message, at most 5,000 characters; since round 9 `Input.dispatchMouseEvent` for a real click, port `click` message, only on the caption box and the post button after `elementFromPoint` confirms the point) so the page draws and acts focused; if attaching fails (DevTools open on
  it) the window is brought to the front and the job's log line says so. Injects `hook.js` (page world: catches the
  file picker the page opens and builds the files there from bytes) and `driver.js`, passes the files in chunks,
  detaches and closes the window when the job ends (also on errors and aborts).
- `src/drivers/<platform>/` — `publish.ts`, `metrics.ts`, `accounts.ts` (each with `DRIVER_VERSION`) and
  `selectors.ts` (every selector and text pattern, per UI language; English only for now).
- `src/popup.ts` — status, version, pairing, workspaces, accounts, the last 10 jobs, Pause, Disconnect. All strings are
  in `static/_locales/en/messages.json`.

## Fixing a selector when a platform changes its page

The drivers stop with `ui_changed` instead of guessing when a page doesn't look as expected (the customer sees the
error in TrendBerry; nothing is posted before the post button).
1. Open the page by hand, inspect the element (prefer `role`, `aria-label` and the visible button words).
2. Change it in `src/drivers/<platform>/selectors.ts` (the only place selectors live) and bump `DRIVER_VERSION` in the
   driver that uses it.
3. Update the matching fixture in `test/fixtures/<platform>/` so the test mirrors the new page, run the tests, raise
   the extension version, build, and ship the new zip (and raise `EXTENSION_MIN_VERSION` if the old one must stop).

The selectors are **unverified against the real sites** until the owner's live check on the TEST Page, except what
was read live (read-only) on 2026-12-21: the "Pages you manage" cards (no list items; the asset id is in the Messages /
Promote links) and the Business Suite composer's controls (see `src/drivers/facebook/selectors.ts`).

### LinkedIn (LI1, 1.0.25)
`src/drivers/linkedin/`: `selectors.ts` (roles, aria-labels, links and button words only, no class names), `urls.ts` (no
DOM; the planner uses it too), `page.ts` (login, language and block checks, names, post ids), `accounts.ts`,
`publish.ts`, `metrics.ts`, `comments.ts`. LinkedIn may draw its dialogs inside a shadow root, so the drivers look with
`deepAll` / `controls`, never a plain `querySelector`, for anything in a dialog.
- **Who posts:** a Page's posts are written in its admin view (`/company/<id>/admin/page-posts/published/?share=true`,
  which posts as the Page), a profile's on the home page. The parameter that opens the post window isn't documented:
  when it doesn't open, the driver presses "Start a post" (or "Create" and then "Start a post").
- **Before Post:** the window must name exactly the linked account ("Acme" is never "Acme Test"), must not be set to a
  limited audience, must not hold an old draft with a photo, and must hold the approved text word for word (a hashtag
  suggestion can swallow a word: lines that end in a hashtag get one space). After it: LinkedIn's "View post" link, else
  the account's newest posts are looked through (`latest`). LinkedIn's ids carry their time, so an old post with the
  same words doesn't count.
- **Results:** the post's page, then (only when it shows no impressions) the Page's own list of posts or the post's
  analytics page. **Replies:** never with Enter (it starts a new line there), and only when the page names the linked
  account as the one commenting; the "comment as" menu is used once to choose the Page.
- **No trend or insights reads** (`canRun` in `src/drivers/plan.ts` refuses them).
- An extension before 1.0.25 refuses every message that names LinkedIn, so deploy the server first; it only sends
  LinkedIn work to browsers that know it.

### Facebook: posting through Meta Business Suite
Facebook Page posts go through `https://business.facebook.com/latest/composer/?asset_id=<the Page's asset id>`
(owner decision 2026-12-21): it posts as the Page without switching profiles, which "new Pages experience" Pages need
(their profile page only offers "Switch Now"). The accounts scan stores the asset id with the Page (`assetId`); an
account scanned by an older extension has none and the post stops with `account_not_found` ("Look for your Pages
again"). The driver: waits for the composer (≤ 30 s) → makes "Post to" exactly this Page (unticks its Instagram and
any other account; an unknown list shape stops with `ui_changed` before submit) → "Add photo/video" (a menu item
"Upload from computer" when there is one; the computer's file window is stopped and the files go to the file input)
→ caption → Story, Boost and "Set date and time" off → Publish once → a "published" sign → the link is read from the
public Page (`locate`, up to three looks; not found → `found: false`, the engine looks again before any retry). If the
composer itself moves to another page after Publish, the job goes on with `locate` (`DriverCtx.onLeave`). "Check" mode
reads the public Page only (`profile.php?id=<profile id>`).

## Tests

```bash
pnpm --filter @contentbee/extension test           # unit tests (vitest)
pnpm --filter @contentbee/extension test:drivers   # builds a dev copy for :4891, then Playwright
pnpm --filter @contentbee/extension typecheck
```

The driver tests load the built extension in Chromium (headless, Playwright's `chromium` channel), run a fake
TrendBerry server on port 4891, and answer every `www.facebook.com` / `business.facebook.com` / `www.instagram.com` (`test/drivers.spec.ts`)
and `www.linkedin.com` (`test/linkedin.spec.ts`) request from the local fixture pages in `test/fixtures/` with
`context.route`; any other outside request is aborted. They never reach the real sites.
