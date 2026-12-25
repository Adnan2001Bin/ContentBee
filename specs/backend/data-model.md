# Data model (PostgreSQL, Drizzle)

Maps every type in `packages/shared/src/types/index.ts` to tables. **Built in B2 (2026-12-12)** in `packages/db` (`src/schema/index.ts` is the source; this page is the overview). Related: [architecture.md](architecture.md), [api.md](api.md).

**As built in B2** (where the code differs from or adds to the tables below):
- Identity tables follow Better Auth's core schema with **text ids** (`users.id`, so `members.user_id` and `workspaces.created_by` are text). `auth_accounts` holds what Better Auth calls `account`.
- `workspaces`: region columns and `default_language` are null while `status = 'setup'`; a CHECK requires them (and at least one caption language) once active.
- `members` adds `name` (from the invite; the user's name wins once accepted) and `color`; `members.invited_by` is a composite self-reference. One row per user per workspace (partial unique).
- One-row-per-thing tables use a composite primary key that starts with `workspace_id` (`member_prefs (workspace_id, member_id)`, `video_projects (workspace_id, post_id)`).
- Ordered children carry `position` (`post_versions` — position 0 is the "first version" mirrored into `captions` —, `research_findings`, `research_competitors`, `insights`). `research_findings.hidden` stores the owner's toggle.
- `post_media.platform` is `''` (not null) for "every platform", so it can be part of the primary key.
- Encrypted values store their nonce: `social_accounts.token_nonce`, `refresh_nonce`; `pending_connections.candidates_nonce` and `key_id`.
- `telegram_messages` adds `link_post_id`, `link jsonb` and `image_seed` (the stand-in image) next to `image_media_id`. Its post links use `ON DELETE SET NULL (post_id)` (column list, Postgres 15+), so deleting a post keeps the message.
- `subscriptions` adds `currency` and `payment_method jsonb` (display only, e.g. "Visa ending 4242"); `invoices` adds `number`; `plans` adds `tagline` and `position`.
- Usage counter keys are `posts`, `ai_images` (seats are counted from members). (V1, 2026-12-20) `video_credits` is no longer used: plans have no video quota.
- Not yet created: `email_outbox` (B11) and `data_requests` (B12).
- **B4:** products list newest-added first (`created_at desc`; the demo seed staggers `created_at` to keep the fixture order); a new `setup` workspace has an empty `onboarding_drafts` row (`{}` = no draft yet); `member_prefs` is created on a member's first change (defaults from `shared/rules/notify.ts`); `deletion_pending` workspaces are invisible to membership checks (B4 sets it, B12 deletes).
- Security layer (migration `0001_security`): FORCE RLS on every scoped table, `cb_app` / `cb_system` get SELECT/INSERT/UPDATE/DELETE (and default privileges for future tables), `cb_app` loses UPDATE/DELETE on `audit_events` and writes on `plans`. Roles are created by `packages/db/src/sql/bootstrap-roles.ts` (`pnpm db:roles`).
- Code: `withWorkspace(db, id, fn)` = transaction + `SET LOCAL ROLE cb_app` + `app.workspace_id`; `withSystem(db, fn)` = `SET LOCAL ROLE cb_system`. Repositories in `src/repos` take the `ScopedTx`.

## 1. Conventions
- Primary keys: `id uuid` (UUIDv7, generated in the app). Names are snake_case; tables are plural.
- Every row has `created_at timestamptz not null default now()`; mutable rows also `updated_at`. Soft delete (`deleted_at`) only where the UI has **Undo** (products, posts) and for the workspace deletion grace period.
- Times are `timestamptz`. The API converts to workspace wall time (architecture §4). Dates without time (campaign start/end) are `date`.
- Money: `numeric(14,2)` plus a currency code. Never `float`. The workspace currency is `workspaces.currency`.
- Enums are `text` with a `CHECK` (easier to extend with migrations than Postgres enum types). Platform ids are `text` validated against the registry in code, **not** a DB enum (new platforms must not need a migration).
- Per-language text is `jsonb` `{ "en": "…", "es": "…" }` (`Captions`). Lists of simple strings are `text[]`.

## 2. Workspace scoping (the isolation rule)
1. **Every table except the identity tables and global catalogues has `workspace_id uuid not null references workspaces(id)`**, and every index that serves a request starts with `workspace_id`.
2. **Composite foreign keys.** A child row references its parent with `(workspace_id, parent_id)`, so a row can never point at another workspace's parent. Parents therefore declare `unique (workspace_id, id)`. Example: `post_versions (workspace_id, post_id) → posts (workspace_id, id)`.
3. **Row-level security as a second lock.** All tables with `workspace_id` have `ENABLE` and `FORCE ROW LEVEL SECURITY` and one policy: `workspace_id = current_setting('app.workspace_id', true)::uuid` (`using` and `with check`). The API wraps every request's database work in a transaction that runs `SET LOCAL app.workspace_id = '<id>'` (a helper in `packages/db`; repositories only accept a `ScopedTx`). If it is unset, zero rows match.
4. **Three database roles.** `cb_migrator` (owns tables, runs migrations), `cb_app` (API and worker request/job code: RLS applies, no `BYPASSRLS`, no DDL), `cb_system` (`BYPASSRLS`, used only by named cross-workspace queries such as "find due posts", token health and metric scheduling; each lives in `packages/db/system/` and returns ids that are then processed under `cb_app` with the right workspace).
5. **Tests enforce it** (testing.md §3): a test enumerates `information_schema` and fails if a new table has no `workspace_id`, no RLS, or an unscoped index, unless it is on the explicit allow-list.

## 3. Tables

### 3.1 Identity (owned by Better Auth; names mapped via config; generated with its CLI)
| Table | Notes |
|---|---|
| `users` | `id, email (unique, lowercased), name, email_verified, image, created_at`; (AD1) `two_factor_enabled`, `suspended_at`. Global (no workspace). |
| `sessions` | token hash, expiry, ip, user agent. Global. |
| `auth_accounts` | credential (password hash, argon2/scrypt per Better Auth) and social (Google) links. Global. |
| `verifications` | email verification and password-reset tokens (hashed, expiring). Global. |
| `two_factors` | (AD1, Better Auth's two-factor plugin) `user_id` (unique), TOTP `secret` and `backup_codes` (both encrypted with `AUTH_SECRET`), `verified`, failed-try count, `locked_until`. Global. |

### 3.2 Workspace and team
| Table | Columns (key ones) | Mock type |
|---|---|---|
| `workspaces` | `id, name, category, initials, color, city, plan_id, about, audience, website, phone, opening_hours jsonb, delivery text[], orders_by_inbox, logo_on_posts, status ('setup'\|'active'\|'read_only'\|'deletion_pending') (B11a: `read_only` after the plan ended; sweeps skip it), deletion_at, managed_by_workspace_id (agency) null, created_by, region_market, region_country, timezone, currency, locale, time_format, week_start, caption_languages text[], default_language, language_per_platform jsonb, markets text[], feature_switches jsonb, paused_until timestamptz null, paused_forever bool` | `Workspace`, `WorkspaceRegion`, `WorkspaceLanguages` |
| `workspace_platform_modes` | `(workspace_id, platform) pk, mode ('approval'\|'autopilot')` | `Workspace.modes` |
| `members` | `id, workspace_id, user_id null (until the invite is accepted), email, role ('owner'\|'editor'\|'approver'\|'viewer'), status ('invited'\|'active'\|'removed'), invite_token_hash, invite_expires_at, invited_by, accepted_at, last_active_at`; `unique (workspace_id, lower(email))`; exactly one active `owner` per workspace (partial unique index) | `Member` |
| `member_prefs` | `member_id pk, notify jsonb (key → {email,telegram,app}), quiet_on, quiet_from, quiet_to` | `settings.get` |
| `onboarding_drafts` | `workspace_id pk, step, data jsonb (OnboardingDraft), updated_at` | `OnboardingDraft` |

A **sign-up** creates the user and an empty workspace in status `setup` (the onboarding draft needs somewhere to live); `onboarding.finish` writes the answers into the workspace and sets `active`. An **agency** is a workspace on the agency plan; its client workspaces point at it with `managed_by_workspace_id` and the owner is a member of each.

### 3.3 Business brain and media
| Table | Columns | Mock type |
|---|---|---|
| `brand_kits` | `workspace_id pk, tone, colors jsonb (ordered BrandColor[] with roles), banned text[], hashtags text[], ctas text[], logo_media_id null, logo_dark_media_id null` | `BrandKit`, onboarding palette/logo |
| `products` | `id, workspace_id, name, category, price numeric null, price_known bool, sizes, stock int null (null = not counted, 0 = out of stock; migration 0008), color, color_name (the colour the AI read, in words; migration 0009), shape, tags text[], confirmed_tags text[], names jsonb, promote bool default true, description, url, sku, availability, billing_period null, link_kind null (both BT1: only a software business's plan or feature; migration 0029), deleted_at` ; index `(workspace_id, deleted_at, name)` | `Product` |
| `product_media` | `(workspace_id, product_id, media_id), position` (first = main; originals kept as references for the image agent) | `Product.images` |
| `media_assets` | `id, workspace_id, kind ('image'\|'video'\|'logo'), source ('upload'\|'ai'\|'render'\|'derived'), storage_key, mime, bytes, width, height, duration_ms, sha256, status ('pending'\|'scanning'\|'ready'\|'rejected'), reject_reason, name (the file name the person uploaded; migration 0002), parent_id null (derived from), purpose (e.g. 'thumb','instagram_4x5','cutout'; A7 'ai_image'; A8 'ai_video' with its cover as a derived 'thumb'), created_by, deleted_at`, (A7 browser test, migration 0015) `cutout_choice null ('cutout'\|'framed'; the owner's choice on a photo, null = the edge check decides), info jsonb null (on a cut-out row: `{edges, sandbox}`)` ; unique `(workspace_id, sha256, purpose)` where `parent_id is null` for duplicate detection | `ProductImage`, `DraftLogo`, studio media |
| `media_links` | `token_hash pk, workspace_id, media_id, expires_at, purpose` — the short-lived public links for platforms that pull media | architecture §15 |

### 3.4 Social accounts
| Table | Columns | Mock type |
|---|---|---|
| `social_accounts` | `id, workspace_id, platform, external_id, name, handle, account_type, followers, status ('connected'\|'needs_reconnect'), token_ciphertext bytea, token_nonce, token_key_id, refresh_ciphertext null, token_expires_at timestamptz, scopes text[], last_post_at, last_checked_at, connected_by, disconnected_at`; partial unique `(workspace_id, platform) where disconnected_at is null` (one account per platform per workspace for now) | `SocialAccount` (`health` = derived: `needs_reconnect`, or `expiring` when `token_expires_at` is under the manifest warning window) |
| `oauth_states` | `state_hash pk, workspace_id, platform, member_id, redirect_to, pkce_verifier_enc null, expires_at (10 min), used_at` | connect flow |
| `pending_connections` | `id, workspace_id, platform, member_id, state_hash, candidates_ciphertext (the pickable accounts with their tokens, encrypted), expires_at (15 min), used_at` | `completeConnect` → `add` |

### 3.5 Planning
| Table | Columns | Mock type |
|---|---|---|
| `campaigns` | `id, workspace_id, name, status, start_date, end_date, goal, platforms text[], sequence text[], cover_product_id, paused` | `Campaign` (`slots`, `published`, `reach`, `clicks` are **derived** by query) |
| `campaign_products` | `(workspace_id, campaign_id, product_id), position` | `Campaign.productIds` |
| `research_reports` | `id, workspace_id, week, region, updated_at, top jsonb, mix jsonb, made_by ('ai'\|'stand-in'), fallback null, searches, run_id null, sources jsonb` (A4, migration 0011) ; latest per workspace | `ResearchReport` |
| `research_findings` | `id, report_id, workspace_id, label, topic, title, detail, source, confidence, sources jsonb, basis` (A4), `rejected jsonb` (A5, migration 0012: the `{url, quote}` a live page didn't hold; audit only, never shown) | `ResearchFinding` |
| `research_competitors` | `id, report_id, workspace_id, name, handle, posts_per_week, formats, themes, followers, engagement_rate, label (default 'estimated'), basis, url` (A4) | `Competitor` |
| `research_plan_items` | `(workspace_id, key) pk, post_id` — what the owner put in the plan | `ResearchReport.inPlan` |
| `insights` | `id, workspace_id, label, title, evidence, change, undone, source jsonb, created_at` (B10: rule insights carry `source {kind: "rules", key}` and are replaced as a set by the rebuild; others, seeded or from Phase 4's learning agent, are kept) | `Insight` |

Seasonal events are **not stored**: they come from the market pack's holiday rules (`shared/markets/holidays.ts`) at read time.

### 3.6 Content and approvals
| Table | Columns | Mock type |
|---|---|---|
| `posts` | `id, workspace_id, title, product_id null, format, status ('idea'\|'draft'\|'review'\|'approved'\|'scheduled'\|'publishing'\|'published'\|'failed'\|'reconnect'), scheduled_at timestamptz, score int null, pillar, campaign_id null, step, changes_requested bool, note, fail_reason, has_video, image_seed, variant_b jsonb null, giveaway jsonb null (`{prize, howToEnter, endsOn}` the owner set; migration 0010), plan jsonb null (`{why, by: 'ai'|'rules', fallback?}` from the planner; A5, migration 0012), version int (optimistic lock), idempotency_key null (B6, `posts.create`), created_by, deleted_at`; indexes `(workspace_id, scheduled_at)`, `(workspace_id, status, scheduled_at)`, `(workspace_id, campaign_id)`, partial unique `(workspace_id, idempotency_key)`. The status moves only by the shared state machine (`shared/rules/posts.ts`) | `ContentItem` |
| `post_versions` | `(workspace_id, post_id, platform) pk, captions jsonb, hashtags text[], ratio` — the platforms of a post are the rows here | `ContentItem.versions`, `platforms`, `captions` (mirror of the first version, built by the API) |
| `post_media` | `(workspace_id, post_id, media_id), platform null (all), position` | studio media |
| `quality_runs` | `id, workspace_id, post_id, ran_at, score, checks jsonb (QualityCheck[]), blocking bool, needs_person bool, review jsonb (PostReview, A3; migration 0009)` ; latest per post is read | `qualityChecks`, `issues`, `ContentItem.review` |
| `approvals` | `id, workspace_id, post_id, member_id null, action ('approve'\|'unapprove'\|'reject'\|'request_changes'\|'auto_approve'), reason, via ('web'\|'telegram'\|'autopilot'), at` | approvals, Undo |
| `automation_rules` | `workspace_id pk, formats jsonb, min_score, always_ask text[], max_per_day, quiet_from, quiet_to, report, plan_next_week bool default true (AWP, 0018)` (`projected` is computed with `projectWeek`) | `AutomationRules` |
| `video_projects` | `post_id pk (+workspace_id), template, scenes jsonb, music jsonb, text_style, subtitles, render_state ('idle'\|'rendering'\|'done'\|'failed'), render_steps jsonb, output_media_id null`, (A8, migration 0016) `info jsonb null` (`{jobId, progress, output: VideoOutput, error, storyboard, attempt, lastTrack}`); `output` also keeps `sceneIds`, `trackId` (A8 fix: the next video takes others), `madeFloor`, `words`. (A8 re-test 2, no migration) `used` (the `VideoOutput` on the post: the explicit pointer the post, gate, approvals, Telegram and publishing read; `output` is only the latest render), `musicBy` (`owner` = the person picked the track, kept on every render; `auto` = code's pick), `waiting` (the job waits for the render step); `attempt` only grows with a new video | `VideoProject` |

### 3.7 Publishing
| Table | Columns | Mock type |
|---|---|---|
| `publish_jobs` | `id, workspace_id, post_id, platform, social_account_id, post_version_hash, idempotency_key (unique), state ('queued'\|'publishing'\|'published'\|'failed'\|'reconnect'), step 0–6, checkpoint jsonb (container id, upload session, external ref), run_at, claimed_by, claim_expires_at, outcome_unknown bool, external_id, external_url, note, first_results, started_at, finished_at`; indexes `(workspace_id, state, run_at)`, `(state, run_at)` for the scheduler (system role); partial unique `(social_account_id) where state='publishing'`; partial unique `(post_id, platform) where state in ('queued','publishing')` | `PublishJob` |
| `publish_attempts` | `id, workspace_id, job_id, n, at, step, result, error_class ('transient'\|'permanent'\|'auth'\|'unknown'), error_code, error_detail` | `PublishAttempt` |

### 3.8 Learning
| Table | Columns | Mock type |
|---|---|---|
| `post_metrics` | `id, workspace_id, job_id, taken_at, window ('1h'\|'24h'\|'7d'\|'weekly'), reach, likes, comments, saves, shares, clicks, engagement_rate, raw jsonb`; `unique (job_id, window)` (B10: the `weekly` row is updated with each weekly pull) | `PostMetricsSummary` |
| `account_metrics_daily` | `(workspace_id, platform, day) pk, followers, reach, engagement, link_clicks` | analytics |
| `analytics_rollups` | `(workspace_id, platform, grain ('day'\|'week'), period_start) pk, reach, engagement_rate, link_clicks, followers_gained, posts_published` | `Analytics` KPIs, series |
| `best_time_grid` | `(workspace_id, platform, dow, hour) pk, score 0–100, computed_at` | `bestTime` (7 × 24) |

| `brain_signals` (A9, 0019) | `id, workspace_id, kind ('edit'\|'reject'), post_id (no FK: posts may go), member_id → members, detail jsonb (title, before/after or reasons/note/hour/format/pillar/platforms), created_at, learned_at` | `LearnSignal` |
| `brain_lessons` (A9, 0019) | `id, workspace_id, key (unique per workspace), area ('caption'\|'tone'\|'timing'\|'offer'\|'product'\|'image'), text, evidence jsonb, summary, effect jsonb, by ('ai'\|'rules'), undone, created_at, updated_at` | `Lesson` |

`insights.explanation jsonb {text, by}` (A9). pgvector is not used (the learning data fits in the prompt; `ai/architecture.md` §25).

*B10:* the worker rebuilds `analytics_rollups`, `best_time_grid` and the rule insights from `post_metrics` + `account_metrics_daily`; the API only reads them. Day rows are keyed by the workspace's local day; week rows by the region's first weekday. The demo seed writes 26 weeks of account days shaped like the fixture charts and computes its rollups with the same shared functions, so a rebuild keeps them.

### 3.9 Telegram
| Table | Columns | Mock type |
|---|---|---|
| `telegram_link_codes` | `code_hash pk, workspace_id, member_id, expires_at, used_at` | `linkCode` |
| `telegram_links` | `id, workspace_id, member_id, tg_user_id, tg_chat_id, verified_at, revoked_at, reports_sent jsonb` (B9: `{daily: day, weekly: day}` already sent, so a report goes once); unique `(workspace_id, member_id)` active; index `(tg_user_id)` (a Telegram user can belong to several workspaces; typed changes go to the newest post message in that chat) | `Member.telegramLinked` |
| `telegram_messages` | `id, workspace_id, member_id, chat_id, direction ('out'\|'in'), kind, text, post_id null, buttons jsonb, done jsonb, undo jsonb, image_media_id null, tg_message_id, at`; index `(chat_id, at)` (B9, migration `0005`) | `TelegramMessage` |
| `telegram_updates` | `update_id pk, received_at`, (A6 fix, migration 0013) `payload jsonb null` (cleared when finished), `state` ('queued'\|'done'\|'failed', default 'done' for older rows), `stage null` ('heard'\|'acting'), `attempts int`, `done_at` — webhook idempotency and the hand-off to the `telegram` queue (kept 7 days) | — |

### 3.10 System, billing, usage
| Table | Columns | Mock type |
|---|---|---|
| `notifications` | `id, workspace_id, member_id null (all), kind, text, link, read_at, at` | `Notification` |
| `audit_events` | `id, workspace_id, at, actor_member_id null, actor_label, via ('web'\|'telegram'\|'ai'\|'autopilot'\|'system'), action, target_type, target_id, detail jsonb`; **append-only** (`cb_app` has INSERT and SELECT only); index `(workspace_id, at desc)` | `AuditEvent` |
| `plans` | `id, name, prices jsonb (currency → month/year), limits jsonb (posts, images, workspaces, seats; `video` removed in V1 2026-12-20), features jsonb, popular, provider_price_ids jsonb`, `gates jsonb` (B11a), `edited_at` (AD2) — global catalogue, written from the shared plan data by `syncPlans` at the end of every `migrate` and in the seeds (B11a fix 1); a row staff edited (`edited_at`) keeps its prices, limits, features and gates | `Plan` |
| `subscriptions` | `workspace_id pk, plan_id, status ('incomplete'\|'trialing'\|'active'\|'past_due'\|'canceled'), cycle, trial_ends_on, current_period_end, cancel_at, billing_email, provider, provider_customer_id, provider_subscription_id`; (B11a) `trial_started_at, trial_ends_at, current_period_start, grace_until, read_only_at, read_only_until, pending_plan_id, pending_cycle, trial_refused`; (AD2) `price`, `pending_price` (`incomplete` = signed up, no card yet; no row = unbilled: no limits, every gate) | `Billing`, `BillingView`, `WorkspaceAccess` |
| `usage_counters` | `(workspace_id, key, period_start) pk, used` ; `usage_events (id, workspace_id, key, amount, ref, at)` with `unique (workspace_id, key, ref)` so a retry never counts twice | `Usage` |
| `post_credit_ledger` *(B11a, replaces `video_credit_ledger`)* | `id, workspace_id, delta, reason, ref, at`, `unique (workspace_id, ref)`: + a top-up pack's posts (`topup:<transaction>`), − the top-up posts used when a period closes (`period:<start>`), + posts staff gave for free (AD2, `grant:<id>`, reason `adjust`); the balance carries over | `BillingView.posts.topup` |
| `invoices` | `id, workspace_id, provider_invoice_id, date, amount, currency, status, url`; (B11a) `kind ('subscription'\|'proration'\|'topup'), description`; (AD2) `refunded` (paid back so far) | `Invoice` |
| `trial_claims` *(B11a, global)* | `(kind ('card'\|'user'\|'page'), value_hash) pk, claimed_by (workspace id, a plain reference), user_id, at`; values are SHA-256 hashes (card fingerprint, user id, `platform:account id`); cb_app may insert, never update or delete | one free trial per card, user and connected account |
| `fake_billing` *(B11a, global)* | `id pk, kind ('customer'\|'subscription'\|'session'\|'transaction'\|'event'), data jsonb, created_at, updated_at` | the fake provider's own records (development and tests only) |
| `billing_events` | `(provider, event_id) pk, received_at, payload jsonb, processed_at` — webhook idempotency | — |
| `email_outbox` | `id, workspace_id null, to, template, data jsonb, status, attempts, send_after, sent_at` (B11) | — |
| `data_requests` | `id, workspace_id, kind ('export'\|'deletion'), status, requested_by, due_at, completed_at, result_media_id` (B12) | `settings.exportAll`, `deleteWorkspace` |

### 3.10a AI (A1, migration 0006)
- `ai_usage`: one row per AI call: member (null for schedules), task, provider, model, status (`reserved` → `recorded` / `released`), estimate and cost in micro-dollars, input / cached / cache-write / output tokens, searches, images, renders, run, job and request ids, the global period. The app role can't delete rows.
- `ai_runs`: AI results and jobs: task, prompt version, provider, model, input hash, idempotency key (partial unique index while queued/running), status, input and output (JSON), error, progress. (A8 fix, migration 0017) `owner` (the try that runs it), `lease_until` (renewed by its heartbeat), `starts` (tries started), and a partial index on `lease_until` while running for the sweeper.
- `ai_cache`: per-workspace result cache (`workspace_id`, `key`) with an expiry.
- `workspaces.brain_version`: bumped by triggers when the business fields, products, product photos or the brand kit change.
All three tables have forced RLS, the workspace policy and workspace-leading indexes; members are composite foreign keys.

### 3.11 Global (no workspace_id)
`users`, `sessions`, `auth_accounts`, `verifications`, `two_factors` (AD1), the staff tables (AD1: `admin_roles`, `staff`, `staff_sessions`, `admin_audit`, no `cb_app` privilege), `admin_settings` (AD2, `cb_app` reads only), `announcements` (AD2, no `cb_app` privilege), `plans` (B11a: `gates jsonb`, the plan's features), `billing_events` (matched to a workspace in the handler), `trial_claims` and `fake_billing` (B11a), `telegram_updates`, `platform_data_requests` (B8: a platform's data-deletion / deauthorize request: `id, platform, kind ('deletion'|'deauthorize'), platform_user_hash, confirmation_code unique, status ('received'|'done'), accounts, received_at, completed_at`; one request can touch several workspaces). The isolation test keeps this list explicit.

- `ai_spend_global` (A1): the AI spend of all workspaces per UTC month (`period` "YYYY-MM", micro-dollars) for the global cap; the app role can't delete rows.

## 4. Mock type → table, at a glance
`Workspace` → workspaces + workspace_platform_modes · `Member` → members + users · `SocialAccount` → social_accounts · `Product` → products + product_media + media_assets · `Campaign` → campaigns + campaign_products · `ResearchReport` → research_* · `ContentItem` / `PostVersion` → posts + post_versions + post_media · `QualityCheck` → quality_runs · `PublishJob` / `PublishAttempt` → publish_jobs / publish_attempts · `Kpi` / `Analytics` → analytics_rollups + best_time_grid + post_metrics · `Insight` → insights · `TelegramMessage` → telegram_messages · `AutomationRules` → automation_rules · `AuditEvent` → audit_events · `Notification` → notifications · `VideoProject` → video_projects · `ClientWorkspace` → workspaces (managed) + counts · `Plan` / `Billing` / `Usage` / `Invoice` → plans / subscriptions / usage_events + post_credit_ledger / invoices · `OnboardingDraft` → onboarding_drafts · `Faq` → static content in `shared` (not a table).

## 5. Seed
`packages/db/src/seed` loads the demo **Fashion Store** from the same fixtures the mock uses (`mocks/data`, moved to `shared/fixtures` in B1), so the real app looks like the mock. IDs are deterministic (`seedId(namespace, fixtureId)`, exported as `DEMO.postId("c08")` etc.), so e2e tests can name rows; the clock is pinned in dev/e2e (architecture §4). Commands: `pnpm db:seed demo|minimal|empty`. Seeds: `demo` (full Fashion Store + 3 members + client workspaces), `empty` (new workspace), `minimal` (for fast API tests). All seeds are idempotent and refuse to run against production.

## 6. Indexes and volume notes
At 100 workspaces × ~30 posts/week the tables stay small; the indexes above are enough. `post_metrics` and `account_metrics_daily` are the only growing tables (partition by month if they pass ~10 M rows). `audit_events` and `telegram_messages` are pruned by retention policy (security.md §7).

*(B8, migration `0004_meta_accounts`)* `social_accounts.platform_user_id` (the platform user who connected the account; index on `(platform, platform_user_id)` where not null) lets a data-deletion request find every account across workspaces; it is cleared when the account is forgotten and never sent to the browser.

## X1 · Browser route tables (migration 0020, 2026-12-21)
- `workspaces`: `publish_route` (`api` | `browser` | null = server default), `browser_ack_at`, `browser_ack_by`, `browser_paused`.
- `social_accounts`: `link` (`oauth` default | `browser`), `avatar_url`. `post_metrics`: `source` (`api` default | `browser`); metric windows add `2d`–`6d`.
- `browser_devices` (global, like `users`): name, browser, extension version, `token_hash` (unique, sha256), `prev_token_hash` + `token_rotated_at`, created by user, presence (`connected`, `connected_at`, `last_seen_at`), the accounts and logged-in flags the extension reported (`accounts`, `logged_in`, `accounts_at`), `revoked_at`.
- `browser_device_links` (RLS): workspace ↔ device with the pairing member; one live link per workspace and device.
- `browser_pair_codes` (RLS): `code_hash` (PK), member, `expires_at`, `used_at`.
- `browser_jobs` (RLS): kind (`publish` | `readMetrics` | `listAccounts` | `ping`), key (unique per workspace + kind), platform, social account, device (pinned or taken), body (the protocol job body), state (`pending` → `sent` → `done` | `failed` | `expired`), result, error code / message / stage, step, `expires_at`, `sent_at`, `finished_at`.

*(LI1, migration `0031_platform_notices`, 2026-12-25)* `workspaces.platform_notices` (jsonb, not null, default `{}`): per platform with a risk notice of its own, when it was accepted last and by which member (`{ "<platform>": { "at", "by" } }`); the audit has every acceptance. `browser_devices.accounts[]` entries may carry `type` (`page` | `profile`). `telegram_messages.undo` may hold a platform version's own texts under `"<platform>/<language>"` next to the shown ones (no migration; older rows keep working). Down migration `down/0031_platform_notices.sql` drops the column.

## R1 · Trend reading tables (migration 0022, 2026-12-23)
- `trend_settings` (RLS, one row per workspace): `on`, `picks` (jsonb: hashtags, competitors `{ platform, handle }`), `next_at` (the planner's next read, after a random gap), `stops` (jsonb per platform: code, at, message), `resumed` (jsonb per platform: when the owner resumed; sent to the extension as `resumedAt`).
- (R2) `trend_settings.insights_on` (default false): read the page's own insights in the browser; `browser_jobs.kind` also `readInsights`.
- (R2) `account_insights` (RLS, forced; migration 0023): job id, platform, source (`browser`), period_days, reach, engaged, followers, followers_change, profile_visits (bigint, nullable), active_hours (jsonb 24 scores 0–100 in the workspace's time zone), active_days (jsonb 7, Monday first), formats (jsonb `{ format, share }`), top_posts (jsonb own post links + counts, no captions), sources, notes (migration 0024: `viewers` = reach is the viewers count, `few_followers` = no audience data yet), read_at. Kept 120 days; the newest ≤ 30 days old feed the best-time grid and the audience insights. Never anything about a follower.
- `trend_signals` (RLS): job id, platform, kind (`hashtag` | `explore` | `competitor`), target, post url, format, likes / comments / views (nullable), snippet (≤ 150, mentions masked), hook, hashtags, sound, posted_at, read_at. Kept 35 days. Never people's names, comment text or profile data.
- `browser_jobs.kind` adds `readTrends`; its result holds only the cleaned items. Pages read today are counted from today's `readTrends` jobs: a finished job's `pages`, a sent or failed-after-sending job's `maxPages` (counted as used).

## R3 · Trend checks (migration 0025, 2026-12-23)
- `trend_settings.check_on` (default true): the twice-weekly trend check.
- `trend_checks` (RLS, forced): workspace, `window` (the window's local start date, or its wall time with `TREND_CHECK_FAST`), outcome (`running` | `suggested` | `none`), skip, text, by (`ai` | `rules`), trend (jsonb: the chosen candidate), candidates (jsonb, up to 3), post id, run id, at. Unique (workspace, window): one check, and at most one extra post, per window.
- `posts.plan.trend` (jsonb, no migration): the extra post's trend (key `<platform>:<format>`, title, platform, format, strength, window, evidence lines).

## R4 · Comments (migration 0026, 2026-12-23)
- `trend_settings.comments_on` (default false): the comment helper.
- `post_comments` (RLS, forced): workspace, post id (no foreign key), platform, post url, key (unique per workspace: platform + post link + comment id), external id, author (display handle only), text (≤ 500), commented at, read at, status (`new` | `suggested` | `flagged` | `approved` | `posting` | `replied` | `failed` | `skipped`), kind, flag, suggestion, by, reply (the approved text), decided by/at, job key, attempts, replied at, error. Pruned after 30 days (by the read and the worker's hourly maintenance). Nothing else about the commenter.
- `posts.plan.playbook` (jsonb, no migration): the reach playbook's choices with their reasons and labels.

## I1 · Own images (2026-12-24, no migration)
- No new table or column. The ask marker is an audit row (`action = 'post.media_asked'`, `detail.at` = the post's scheduled time); approving without media writes `post.text_only` (`detail`: kept, skipped, caption). `media_assets` of a photo uploaded with the engine off holds the stored file with only its metadata removed (`sha256` is the upload's, for dedupe); its `thumb` child is the WebP thumbnail. Engine images (`post_images`, cut-outs) stay in their tables untouched and unused while the flag is off.
- Seed (demo): one sample photo per product plus a square detail photo and a 9:16 photo (`media_assets` kind image, source upload, files from `demoFiles()`), linked in `product_media` and, for the demo's photo posts, `post_media` (carousels: the product photo + the detail photo).

## AD1 · Admin dashboard (migration 0028, 2026-12-24)
- `admin_roles` (global): `id` (text: `super_admin`, `support`, `billing`, `read_only` or `role-…` for custom), `name` (unique), `description`, `permissions text[]` (catalog keys; Super admin's stays empty and means "all"), `built_in`, times. The built-in rows are synced from `BUILT_IN_ROLES` at every migrate.
- `staff` (global): `user_id` (unique, → users, cascade), `role_id` (→ admin_roles), `added_by` (user id, null = the CLI), `disabled_at`, times.
- `staff_sessions` (global): `session_id` (→ sessions, cascade), `user_id`, `verified_at` (this session passed two-step login, by the server clock), `view_as_workspace_id`, `view_as_until` (the view-as grant).
- `admin_audit` (global, append-only for every app role): `at`, `staff_user_id` (null = command line), `staff_label` ("Name (email)"), `permission`, `action` (`user.suspended`, `role.created`, `workspace.viewed_as`, `privacy.exported`…), `target_type`, `target_id`, `target_label` (a deleted account keeps "deleted account" and a hash of the email in `detail`), `reason`, `detail jsonb`, `ip`. Indexes: time, staff + time, target.
- `workspaces.suspended_at`: set by staff (`workspaces.suspend`); the schedulers' due-work queries skip suspended workspaces (`liveWorkspace()`).
- **Privileges**: `admin_roles`, `staff`, `staff_sessions`, `admin_audit` are revoked from `cb_app` (no workspace route or job can read them or make staff); only the admin services reach them through `cb_system`; `cb_system` can't update or delete `admin_audit`. Down migration `down/0028_admin.sql`.

## BT1 · Plans and features (migration 0029, 2026-12-24)
- `products.billing_period` (`month` | `year` | null): how often a plan's price is paid; kept only with a price above 0. `products.link_kind` (`signup` | `trial` | `demo` | null): what the product's `url` opens. Both have a CHECK constraint, are null for every product a shop has, and are left out of its answers. Down migration `down/0029_plan_products.sql` (a rollback loses the two values, nothing else).
- No other column. What a business sells follows from its business type (`workspaces.category`; `productKind` in the type's data, `shared/fixtures/onboarding.ts`), so nothing per workspace has to be migrated. For a software business the service stores no stock, sizes or code (`stock` null, `sizes` and `sku` empty), `url` is a full web address, and `price_known = false` means "no price of its own".
- `product_media` may hold a ready video for a software business's plan or feature (`media_assets.kind = 'video'`, its cover is the thumbnail); for a shop's product still photos only (checked by the service).
- A campaign's type is not stored (it never was): it shapes the plan when the campaign is made, so campaigns made before a change of the lists or of the business type stay valid.

## AD2 · Admin business pages (migration 0030, 2026-12-25)
- `admin_settings` (global): `key` (`switches`, `trial`, `ai_alerts`, `captions_off`, `markets_off`), `value jsonb`, `updated_at`, `updated_by` (staff user id). A key without a row, or with a value that doesn't pass its check, means the code default (`shared/rules/system-settings.ts`), so an empty table is a working product.
- `announcements` (global): `id`, `text`, `level` (`info` | `warning` | `critical`), `audience` (`all` | `plan` | `workspace`), `audience_id` (null only for `all`), `starts_at`, `ends_at` (null = until staff end it; CHECK: after the start), times. A deleted banner's text stays in the audit row.
- `plans.edited_at`: when staff last changed the row (null = the plan data in code). `syncPlans` (every migrate, the seeds) writes name, tagline, order and "Most popular" on every row, and prices, limits, features and gates only on rows nobody edited. "Back to standard" clears it.
- `subscriptions.price` / `pending_price`: what this customer pays per cycle in `currency`, set when the subscription starts or changes plan or cycle; a scheduled downgrade has its own. Null (rows from before 0030) = the plan row's price; an edit of that price first writes the old one on such rows, so nobody's price moves.
- `invoices.refunded`: the total paid back, from the provider's `payment.refunded` webhook.
- `ai_usage_at_idx (at)`: the admin's AI page and the daily alert read all workspaces by day.
- **Privileges**: `cb_app` may only read `admin_settings` and can't touch `announcements` (the API picks a workspace's banners as `cb_system`).
- The migration also adds AD2's permission keys to the built-in roles of a database that already has them, and rewrites their descriptions when nobody edited them. Down migration `down/0030_admin_business.sql` removes the keys from every role, custom ones too.
