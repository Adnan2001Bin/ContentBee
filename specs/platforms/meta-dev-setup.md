# Meta developer setup (Development mode) and local testing

How the Development-mode Meta app, the test Page and the test Instagram account were set up on 2026-12-13, so it
can be repeated (a new machine, a new teammate, or the production app later). Done in Brave, driven by Playwriter.
Secrets (App Secret, tokens) never go into chat, specs or git: only into `.env`.

## What exists now

| Thing | Value |
|---|---|
| Meta app | "ContentBee Dev" (its name since before BR1; the app's name on Meta is an owner task), App ID 2301199320814420, Development mode (Unpublished) |
| Use cases | "Manage everything on your Page"; "Manage messaging & content on Instagram" (Instagram API with Facebook Login) |
| Permissions (all "Ready for testing") | pages_show_list, pages_read_engagement, pages_manage_posts, read_insights, instagram_basic, instagram_content_publish, instagram_manage_insights, business_management |
| Business portfolio | "Adnan Bin Hossen" (business_id 979555706189102), made by Meta with the app |
| Test Page | "Test Account", Page id 1572867569237945 |
| Test Instagram | @abtech2001, IG id 17841413545685776, Business account, linked to the Page (Inbox/DM access off) |
| Contact email on the app | the owner's chosen address (see the app's Basic settings) |

The owner's personal Instagram was used for the first live run, then switched back to Personal + Private and unlinked.
Don't use a personal account again; use @abtech2001.

## 1. Developer account and app

1. developers.facebook.com → Get started. Meta asks for phone (SMS) verification and the Facebook password: the owner
   does those steps.
2. My Apps → Create app. Use cases: **Manage everything on your Page** and **Manage messaging & content on
   Instagram**. Business portfolio: let Meta create one (it can be changed later).
3. In each use case → Customize → add the permissions in the table above. Adding `pages_read_engagement` shows a
   dialog ("will affect other use cases"): confirm Add.
4. App settings → Basic: copy the App ID into `.env` (`META_APP_ID`). The owner copies the App Secret into `.env`
   (`META_APP_SECRET`) themselves. If a secret ever lands in chat or git: App settings → Basic → App secret → Reset.

## 2. Test Page and Instagram

1. Create a Facebook Page (here "Test Account"); the owner is its admin.
2. Switch the Instagram account to Professional → **Business** (Instagram app → Settings → Account type and tools).
3. Link it to the Page **from the Page's settings**, not from the portfolio:
   Business settings `business.facebook.com/latest/settings/pages?business_id=<id>` → the Page → **Connect assets** →
   Instagram account → Log into Instagram. (Adding it under the portfolio's "Instagram accounts" only adds it to the
   portfolio and does not link it to the Page.)
4. Check: `GET /<page-id>?fields=instagram_business_account{username}` returns the account.

## 3. Tokens for the live test suite

1. Graph API Explorer → choose the app → add the permissions → Generate Access Token. In the login dialog pick
   **"all current and future"** Pages and Instagram accounts ("current only" leaves Continue disabled when none are
   listed yet).
2. Swap the short user token for a long-lived one by script, never pasted into chat:
   `GET /oauth/access_token?grant_type=fb_exchange_token&client_id=<app id>&client_secret=<secret>&fb_exchange_token=<token>`.
3. `GET /me/accounts` with the long-lived user token gives the Page token, which never expires (`expires_at` 0 in
   `debug_token`). Write it into `.env` as `META_TEST_PAGE_TOKEN`; also `META_TEST_PAGE_ID`, `META_TEST_IG_ID`.
4. Test media (free licence, public URLs Meta can fetch): `META_TEST_IMAGE_URLS` (three Unsplash photos at
   1080×1350) and `META_TEST_VIDEO_URL` (a Mixkit 720×1280, 11 s clip).
5. Run the live suite (`.env` is not loaded by vitest itself):
   `node -e "process.loadEnvFile('.env'); require('child_process').spawnSync('pnpm',['--filter','@contentbee/platforms-server','live'],{stdio:'inherit',shell:true})"`

Notes: the Graph API can't delete Instagram posts with these permissions (`(#10) Insufficient permissions`): delete
them in the Instagram app. Facebook test posts can be deleted on the Page.

## 4. Testing the website locally with real Meta

Meta logs in fine on `http://localhost` in Development mode ("localhost redirects are automatically allowed"), but
Meta downloads photos and videos by public URL, so media posts need a public HTTPS address: a tunnel.

1. `pnpm infra:up`, migrate, `pnpm db:seed demo` (sign in as the seeded owner).
2. Tunnel: `cloudflared tunnel --url http://localhost:3100`. Quick tunnels need no account but change address on every
   start, often answer 429 at first (retry after ~30 s) and can be removed after ~30 min. For longer sessions use a
   stable address (ngrok free static domain or a named Cloudflare tunnel; both need the owner's account).
3. API and worker: `APP_ORIGIN=<tunnel URL> PUBLIC_MEDIA_STREAM=true pnpm dev:api` (same for `pnpm dev:worker`).
4. Web (in `apps/web`): `ALLOWED_DEV_ORIGINS=<tunnel host> NEXT_DIST_DIR=.next-local-real API_PROXY_URL=http://127.0.0.1:4000
   NEXT_PUBLIC_API_URL= NEXT_PUBLIC_API_MODE=mock NEXT_PUBLIC_API_REAL_AREAS="auth,session,members,workspace,clients,products,settings,notifications,audit,regions,plans,onboarding,media,clock,posts,campaigns,research,automation,video,accounts,publishing" pnpm dev --port 3100`
   (`ALLOWED_DEV_ORIGINS` or the page loads but never fills in). Next may add the dist folder to `apps/web/tsconfig.json`:
   revert that, and delete `apps/web/.next-local-real/` afterwards.
5. Meta app → Facebook Login for Business → Settings → Valid OAuth Redirect URIs: add `<tunnel>/app/oauth/facebook`
   and `<tunnel>/app/oauth/instagram` → Save Changes. Redo for each new tunnel address.
6. Open `<tunnel>/app` (not localhost), Accounts → connect Facebook and Instagram.
7. Post editor → Upload a photo → pick the current hour **in the workspace's time zone** (the demo is Austin, not the
   owner's local time) → Send for approval → approve → the worker publishes at that hour.

Known local-only quirk: photo previews in the editor show broken on the tunnel page (storage serves plain
`http://localhost:9000` inside an https page); the file still uploads and posts.

First result (2026-12-13): the Facebook photo post published from the website. Instagram refused a 2:3 portrait,
which led to the quality-gate fix that checks the photo's real shape (Instagram feed: 4:5 to 1.91:1).
