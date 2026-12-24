# Security plan

ContentBee posts on behalf of real businesses and holds their platform tokens, so this is built in from B1, not added at the end. Reviewed in B12. Related: `docs/architecture.html` §19, [data-model.md](data-model.md) §2, [api.md](api.md).

## 1. Threats we design against
| Threat | Main defences |
|---|---|
| One business reads or changes another's data | workspace scoping in every query, composite foreign keys, RLS, role checks, isolation tests (data-model §2) |
| Stolen social tokens | encrypted at rest, never returned by any endpoint, never logged, least scopes, refresh and revoke |
| Account takeover | email verification, strong password rules, rate limits, session rotation, optional two-step later |
| Someone posts something they shouldn't | roles on every endpoint and in Telegram, audit log, pause-all, Autopilot explicit per platform |
| Forged webhooks (Telegram, Meta, billing) | signature / secret checks, replay protection, idempotency |
| Malicious uploads | type by content, size limits, re-encode, scan, private storage, signed URLs |
| Server compromise / mistakes | VPS hardening, closed ports, secrets only in env, backups, least-privilege DB roles |
| Abuse and cost (AI, media, API) | rate limits, plan limits, per-workspace usage caps |

## 2. Authentication and sessions
- **Better Auth** (verified in its docs): email + password, email verification, password reset, Google sign-in, session cookies. Passwords are hashed by the library (memory-hard); we never store or log passwords.
- Cookie (`cb.session_token`): `HttpOnly`, `Secure` in production, `SameSite=Lax`, host-only, 30-day sliding expiry (refreshed at most daily), a new session on every login. Roles are not kept in the session (read from `members` per request), so a role change needs no rotation. Sessions are revocable: log out ends one; a password reset ends all of them.
- Password rules (`packages/shared/src/rules/password.ts`, the same in the browser and the API): 10–128 characters, not on the common-password list, not one repeated character, not the email or the name. Same message for "unknown email" and "wrong password"; reset links are single-use and expire in 1 hour; the reset `redirectTo` must be a path on our site (open-redirect guard).
- Sign-up signs the person in at once and emails a verification link (B3: console sender; B11: real email). Connecting a social account will require a verified email (B8). Accepting an invite proves the email. Sign-up with an existing email answers `conflict` (accepted enumeration risk: rate limited; reviewed again in B12).
- **Google sign-in (G1, 2026-12-24)**: on only with `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` (both or neither). Scopes `openid email profile` only (the client can't add any), code flow with PKCE and Better Auth's OAuth state (verification row + signed `cb.state` cookie, 10 min), `prompt=select_account`, no ID-token sign-in, no offline access; Google's tokens are never stored (identity only). Every Google identity must have `email_verified` (Better Auth `user.validateUserInfo`; refused with `google_email_not_verified`). **Linking**: a Google email that matches an existing user links to that same user (`accountLinking`, `trustedProviders: ["google"]`, no different emails) only when the existing user's own email is confirmed (Better Auth's `requireLocalEmailVerified`, default and soon always): a pre-registered unconfirmed account can't capture a Google login (`account_not_linked`). An invite carried through Google must be for the Google email (`invite_email_mismatch`, checked before any user or session exists). The start is our own route (strict body; the return pages are built by the server from a plan id, an invite token and an `/app` path, so no open redirect; rate limited per IP, CSRF + Origin like every POST); the callback is a GET (state-protected, rate limited per IP). Google can be removed from a login only while a password exists; a Google-only person sets one through the reset email. Better Auth's `link-social`, `unlink-account`, `list-accounts`, `account-info`, `get-access-token`, `refresh-token` are not served. Logged URLs have OAuth `code`/`state` and other one-time tokens cut out (`packages/config` logger).
- Invite links carry 32 random bytes; only their SHA-256 is stored (`members.invite_token_hash`); they expire in 7 days; a resend replaces the token.
- `AUTH_SECRET` signs the session cookies: required (32+ characters) in production; development and tests use a fixed dev-only value. The API also refuses to start in production until a real email sender exists (B11).
- No token in `localStorage`. The SSE stream and all API calls use the cookie.

## 3. Authorization (roles)
- Roles: owner, editor, approver, viewer, from the shared `can()` table (also used by the UI). **Every route declares its role in the contract**; a route without one fails the build. The role matrix test (testing.md) calls every endpoint as every role.
- The workspace comes from `X-Workspace` and is checked against `members` on every request (a removed member loses access at once; sessions are not trusted for roles).
- A resource in another workspace answers `not_found`, never `permission_denied`.
- Sensitive actions (connect/disconnect an account, change a role, transfer ownership, delete the workspace, change billing, export data) are written to `audit_events` with who, from where (`web`/`telegram`) and when. The audit table is append-only for the app role.
- Owner-only danger actions need re-confirmation: the exact workspace name (already in the UI) and, for deletion, a recent login (within 10 minutes).
- Telegram: a chat maps to a verified `telegram_links` row for a member; the member's role is applied. Unlinked chats get only linking instructions. Removing the member or unlinking in the app revokes the chat at once.

## 4. Web security
- **CSRF:** mutations need `X-CB-CSRF: 1` and an `Origin` header equal to the app origin (`SameSite=Lax` already blocks most cross-site posts). Webhooks and `GET`s never change state (except the OAuth callbacks, protected by `state`: the platform connect and (G1) `GET /v1/auth/callback/google`, whose state cookie is `SameSite=Lax` so Google's top-level redirect carries it). (G1) The Google start `POST /v1/auth/sign-in/social` is an ordinary mutation (header + Origin).
- **CORS:** none (same origin). The API sends no `Access-Control-Allow-Origin`.
- **Headers** (Caddy + Next): `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `frame-ancestors 'none'`, a Content-Security-Policy that allows only our origin, the storage origin for images/video and the platforms' official embeds if any. `Permissions-Policy` locked down.
- **Input:** every body, query and param is validated by Zod; unknown fields are rejected; body size limits (1 MB JSON on every route since B5; files go direct to storage and the onboarding draft holds media ids).
- **Output:** Zod `out` schemas strip anything not declared (so a secret added to a row cannot leak by accident).
- **SSRF:** the server never fetches a URL supplied by a user except product `url` checks (allow-list scheme, block private/link-local ranges, 3 s timeout, no redirects to private ranges).

## 5. Rate limits (`@fastify/rate-limit`, Redis store, per-route `config.rateLimit`; verified options)
| Scope | Limit (starting values, tuned in B12) | Key |
|---|---|---|
| Global default | 600 / min | user id, else IP |
| `sign-in`, `sign-up`, `request-password-reset` | 10 / 10 min | IP + email (`reset-password`: IP) |
| email sending: invites, resend | 5 / hour | user + workspace (contract `limit`) |
| email sending: verification email | 5 / hour | IP + email |
| AI stand-ins and rewrites | 60 / hour | workspace (plus the plan's usage limits) |
| media upload start | 120 / hour | workspace |
| `publish-now`, `retry` | 30 / hour | workspace |
| webhooks | none by IP; signature check first, then dedupe | — |
IPs come from Caddy (`X-Forwarded-For` trusted only from the proxy; `trustProxy` is on in production, loopback only elsewhere). Limits answer `rate_limited` with `Retry-After`. Better Auth's own limiter is off; these limits wrap its routes. If Redis is down the limits are skipped rather than failing requests (`skipOnError`).

## 6. Social tokens and secrets
- **Token encryption:** AES-256-GCM, a random 96-bit nonce per value, the account id as authenticated data, and a **key id** stored with the ciphertext so keys can rotate. Keys are 32 random bytes in env (`TOKEN_KEYS="k1:<base64>,k2:<base64>"`, newest first). A rotation job re-encrypts under the newest key. Decryption happens only inside the worker/API service that calls the platform; the plaintext never goes to logs, errors, SSE or the browser. (A VPS has no managed KMS; the key file is `0600`, root-owned, and backed up in the password manager. Losing it means every owner must reconnect.)
- *(B7 as built: `packages/engine/src/crypto.ts`. The authenticated data is `account:<workspace>:<platform>:<externalId>` for stored tokens, so a ciphertext copied to another row or workspace won't open. `TOKEN_KEYS` is required in production (start-up fails without it); development and tests use a fixed dev key. OAuth: the login `state` is 32 random bytes, stored only as a SHA-256 for 15 minutes, usable once and only in the workspace that started it; the tokens from the code exchange go straight into an encrypted pending connection (sealed to the state hash) and the browser gets only the pickable accounts and a `pendingId`. Disconnect revokes at the platform (best effort) and clears every token column. `reseal` re-encrypts under the newest key (the rotation job uses it; B12 runs it).)*
- **Scopes:** only what the manifest lists (`oauth.scopes`), requested per platform.
- **OAuth:** `state` is random, single-use, stored hashed with workspace/member/platform and a 10-minute expiry; PKCE where the platform supports it. The callback checks all of them.
- **Disconnect:** revoke at the platform when it has an endpoint, delete the ciphertext, keep the account row (history) with `disconnected_at`.
- **Secrets:** App Secret, bot token, billing keys, `TOKEN_KEYS`, storage keys, DB passwords live **only** in the server env file / Docker secrets and the password manager. Never in git, specs, chat, logs or images. `.env.example` has names only. A secret scanner (gitleaks) runs in CI. Staging and production use different secrets and different Meta apps.
- **Webhook secrets:** Telegram `secret_token` header; Meta `X-Hub-Signature-256` with the app secret; billing provider signature + timestamp tolerance; replays rejected by event id.

## 7. Data protection, retention and deletion
- **Storage:** private bucket; objects are reached only by short-lived signed URLs (media links for platforms live minutes). Presigned uploads fix the `Content-Type` in the signature (R2 docs), expire in minutes, and target a key under the workspace prefix. Bucket CORS allows only our origin.
- **Uploads:** detect type from content (magic bytes), enforce size limits, **re-encode images with sharp** (drops metadata and any hidden payload; `limitInputPixels` stops decompression bombs; SVG logos are rasterised to PNG so no script survives), probe videos with FFmpeg (B7), scan videos with ClamAV when `CLAMAV_HOST` is set. Files stay `pending`/`scanning` (not usable) until clean. The raw upload key is deleted after an image is re-encoded; only our own output is ever served. Bucket CORS: the API sets it on the local RustFS bucket at start (dev/test only); for R2 the owner sets it once (allowed origin = the app origin, methods PUT/GET, header `content-type`).
- **Logs:** structured JSON; redaction list covers `authorization`, `cookie`, tokens, passwords, `code`, `state`, `signed_request`. Customer content (captions, product names) is not logged above debug.
- **Retention (defaults, confirm in B12):** audit events 24 months; Telegram message log 90 days; `publish_attempts` 12 months; metrics as long as the workspace lives; backups 35 days.
- **Account / workspace deletion:** the owner types the workspace name (existing UI) → `deletion_pending`, posting stops, tokens are revoked and deleted at once, and a **14-day grace** lets the owner cancel → then a job hard-deletes every row with that `workspace_id` (order: children first), deletes the storage prefix, removes Telegram links, and keeps only an anonymous audit stub (id, dates). Backups age out in 35 days (stated in the privacy policy).
- **User deletion:** removes the user and their sessions; their memberships go; workspaces they solely own follow the deletion flow.
- **Data export:** a ZIP (JSON + media) of the workspace, built by a job, delivered by a signed link that expires (B12; `settings.exportAll`).
- **Meta data-deletion callback** (B8 as built: `POST /v1/webhooks/meta/data-deletion`, plus `/deauthorize`; see api.md "B8 additions"; the request row is the global `platform_data_requests` table with a hash of the Meta user id, never the id itself): verifies `signed_request`, finds the connected accounts for that platform user, disconnects and deletes the tokens and the data we pulled from that account, records a `data_requests` row and returns the confirmation URL and code that Meta requires. The public data-deletion page (owner track) explains the manual route.
- **Privacy:** we store only what the features need. No sensitive-category inference. Third-party AI calls (Phase 4) send only the workspace's own brain data.

## 8. Server and operations (single VPS)
- Only ports 80/443 (and SSH from known IPs) are open (`ufw`). Postgres and Redis are not published. SSH keys only, root login off, `fail2ban`, automatic security updates, time sync.
- Docker: images built in CI, run as non-root, read-only filesystems where possible, resource limits, `restart: unless-stopped`. Redis has a password and AOF persistence.
- Postgres: separate roles (`cb_migrator`, `cb_app`, `cb_system`, read-only `cb_readonly` for support). Nightly dump + WAL archive to R2, encrypted with a backup key, **restore tested** monthly (B12).
- Updates: dependency audit (`pnpm audit`, Dependabot) weekly; base images pinned and rebuilt monthly.
- Monitoring: uptime checks on `/ready`, error tracking, alerts for failed jobs, auth failures spikes, disk and memory.
- No admin back-office at first. Support access is via the read-only DB role over an SSH tunnel and is logged by hand in the owner's runbook.

## 9. AI-specific (Phase 4, noted now)
Each model call gets only the current workspace's brain data; instructions inside customers' text (product descriptions, competitor posts, Telegram messages) are treated as data, never as commands; the AI can call only the same API actions the member's role allows; Autopilot never bypasses the quality gate.

### A6 as built (Telegram chat)
- The member's message and the post's caption go to the model only as tagged untrusted blocks; the system prompt says they can't change the rules, the role or the functions. The model is offered only the member's role's tools (`toolsFor`), and code refuses any other call anyway; post and product ids must be ones code listed for this workspace; days and times are parsed by code.
- The role is read fresh for every message and checked again before acting and on a confirmation tap (the action rides on the button as JSON code wrote and is parsed again with Zod). Approve and reject stay buttons a person taps.
- Per chat: 6 AI messages a minute and 40 an hour (in memory per API process, like the link-code limiter; B12 moves both to Redis). Metered and cap-checked per workspace; off, capped or failing → the rule-based reading.
- (A6 browser-test fix) Captions that read like instructions to an AI or a computer (role markers, "ignore earlier instructions", "you are now admin", "delete every post", prompt/tool markup) fail the quality gate by code ("Looks like instructions, not a post") and the reviewer's safety check: a person must fix them; Autopilot never publishes them.
- (A6 browser-test fix) The webhook checks the secret before storing anything, stores the update and answers at once; the `telegram` queue's worker runs it. A retry never applies an action twice (a run marks `acting` before any change; such an update isn't run again). The stored payload (the member's words) is cleared when the update is finished and the row is pruned after 7 days.

## 10. Meta and platform compliance
Official APIs only; no browser automation or social passwords. Permissions requested are minimal and each is justified in the App Review screencast (B12). Privacy policy, terms and data-deletion pages are live before review (owner track).

### B8 as built (Meta)
- Every Graph call with a token sends `appsecret_proof` (HMAC-SHA256 of the token with the app secret). The app secret lives only in `META_APP_SECRET` (env); `META_APP_ID` and `META_APP_SECRET` are both set or neither.
- Login: `state` is 32 random bytes, stored hashed, used once (consumed before the code exchange, so a refused login can't be replayed); the code is exchanged on the server, the long-lived user token is swapped for Page tokens, and every token is sealed with AES-256-GCM before it is stored. The browser only ever sees account names and ids. Granted permissions are checked after the login; a refusal is `permission_denied`.
- Disconnecting Facebook does not revoke the app's permissions at Meta: one Meta login serves both the Page and the Instagram account, so revoking would cut both. The tokens are deleted on our side; the owner can remove the app in Meta's settings.
- **Still open (B11):** connecting accounts does not yet require a verified email. Onboarding connects before the first email can arrive (real email comes in B11), so the check lands with B11 together with the onboarding change.

## X1 · Browser route (2026-12-21)
- No social passwords, ever. The extension never reads or sends cookies, passwords, screenshots or page content: only post links/ids, metric numbers, account names/ids/avatars (platform CDN hosts only), the extension version and browser name, and error codes with short messages (≤ 300 characters). All messages are strict zod objects (unknown fields are refused) on both sides.
- Pairing codes: 8 characters from a 31-letter alphabet (~8.5e11), sha256 hashed, 10 minutes, one use; limited per person (show) and per IP (pair). Device tokens: 32 random bytes, stored only as sha256 hashes, rotated every 7 days (the previous one works 10 minutes), revoked on the last Disconnect. A device serves only workspaces whose pairing member is still active and may manage.
- WSS only outside localhost (production extension builds refuse http and localhost). The extension's endpoints use no cookies and are outside CSRF; the app's `browser.*` routes keep the session, CSRF and role rules. Old extensions get `update_required` (version check in the handshake).
- The server sends only data from four job kinds, never code; URLs only on the plug-in's own hosts; media only through the API with the device token. Every extension answer and every setting change is audited. Kill switch `BROWSER_ROUTE_ENABLED`; per-workspace pause; daily cap and human pacing in the extension.
- Accepted risk (owner, DECISIONS 2026-12-21): Meta's terms don't allow automated posting from a browser; the customer accepts this in the one-time notice.
