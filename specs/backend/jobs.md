# Jobs, scheduler and publishing engine

Built in **B7** (engine with the mock platform), **B8** (real Meta adapters), **B10** (metrics), **B11** (email). Related: [architecture.md](architecture.md), [data-model.md](data-model.md) §3.7, `docs/architecture.html` §14–§16, `specs/platforms/plugin-contract.md`.

## 1. Principles
1. **Postgres is the source of truth, BullMQ is the delivery.** Job state (`publish_jobs.state/step/checkpoint/attempts`) lives in Postgres. Redis can be flushed and the scheduler rebuilds the queue from the database within one tick.
2. **One job per platform version.** A post going to Facebook and Instagram is two independent jobs; one failing never blocks the other.
3. **Never post twice.** Three layers: a unique active job per `(post, platform)`; an idempotency key passed to the adapter; a recorded checkpoint before and after every call that creates something on the platform (§4).
4. **Anything slow is a job**: publishing, media processing, video rendering, metric collection, token checks, emails, reports. The API answers `202` and the page follows progress by SSE.
5. **Everything is explicit about time**: the scheduler reads the injected `Clock`, the workspace time zone, quiet hours and caps; tests control the clock.

## 2. Queues (BullMQ, one Redis)
| Queue | Producer | Work | Concurrency | Attempts / backoff |
|---|---|---|---|---|
| `publish` | scheduler tick, publish-now, retry | the six publish steps for one `publish_job` | 5 (per-account serial by DB claim) | handled by our own retry logic (§5), BullMQ `attempts: 1` |
| `media` | media complete, new image | scan, re-encode, resize per manifest, thumbnails, video probe/transcode | 2 | 3, exponential 10 s |
| `render` | video render (Phase 4 fills it) | video render | 1 | 2 |
| `metrics` | publish success, weekly schedule | collect metrics for a job or an account day | 3 | 5, exponential 1 min (respect platform limits) |
| `tokens` | daily schedule | check and refresh tokens, mark `needs_reconnect`, notify | 2 | 3 |
| `notify` | events | Telegram messages, in-app notifications, SSE publish | 5 | 5 |
| `email` | events | send email via `EmailSender` (outbox) | 3 | 6, exponential up to 1 h |
| `telegram` (A6 fix) | the bot webhook | one stored Telegram update (`telegram_updates`): the API process's worker runs it through the API's services and sends the replies; job id `tg-<update id>`; retries 2 s → 10 s → 30 s, never after the run marked `acting`; updates still queued after a minute are handed over again | 4 | 4 |
| `maintenance` | schedule | expired links, unused media, old `telegram_updates`, retention pruning, stuck-job reaper; (A2) Autopilot pre-write; (A4) weekly research; (AWP) next week's automatic plan after it; (R3) the twice-weekly trend check after both (`weeklyTick` → `trendCheckSweep`, ai/architecture.md §24, §28) | 1 | 1 |
| `ai` | (Phase 4) research, plan, copy, image | agents | later | later |

*(B7 built: `publish`, `metrics`, `tokens`, `maintenance` (media cleanup) and a `scheduler` queue for the tick and the reaper, in `packages/engine` (`startWorkers`). `media` processing stays inline in the API (see DECISIONS 2026-12-13): images take well under a second; the queue is used when videos get the FFmpeg probe/transcode.)*

Job ids are deterministic (`pub-<publishJobId>-<seq>`, `metrics-<jobId>-<window>`; `seq` lives in the job's `checkpoint` and goes up each time the job is handed to the queue again (retry, busy account, reaper), so a new hand-off is never swallowed by an old id); BullMQ ids may not contain `:` and may not be all digits (checked in its docs), so ids use `-`. Adding a job with an existing id is a no-op, which is the queue-level dedupe.

## 3. Schedules (BullMQ job schedulers, `upsertJobScheduler`, created at worker boot, idempotent)
| Scheduler | Every | What |
|---|---|---|
| `scheduler:tick` | 30 s | find due work (§3.1) and enqueue it |
| `reaper` | 60 s | reclaim expired leases (§4.4), fail stuck `scanning` media |
| `tokens:daily` | 24 h (03:00 UTC) | token health for every connected account, refresh those inside the warning window |
| `metrics:weekly` | 24 h (04:30 UTC) | B10 ✓ (`metricsSweep` on the `metrics` queue, job name `sweep`): for every active workspace with a connected account: the account's numbers for the last 2 local days (platforms revise them for ~48 h; upsert), missing 1 h / 24 h / 7 d windows re-queued, the weekly pull for posts 7–90 days old (once a week; the `weekly` row is updated in place), then the analytics rebuild. One workspace failing never stops the others |
| `reports:tick` | 15 min | per workspace, when its local time crosses the report hour (from the automation rule's `report` text, default 21:00; up to 3 h late): daily Telegram report; on the region's first day of the week: weekly report. Once per link per day (`telegram_links.reports_sent`). The same tick sends "going out within the hour" reminders for scheduled/approved posts (once per member and post; a new time reminds again). B9: runs on the `notify` queue's job scheduler |
| `maintenance:daily` | 24 h | cleanup, retention, backups check |
Metric windows after publishing (1 h, 24 h, 7 d) are **delayed jobs** created when a job reaches `published`; if Redis was empty, the daily rebuild re-creates missing ones from `post_metrics`.

### 3.1 The tick (what is "due")
Runs under `cb_system` and only selects ids; processing then runs per workspace under `cb_app`.
1. Posts with `status in ('scheduled')` and `scheduled_at <= now()` whose workspace is **not paused** (`paused_until` in the future or `paused_forever`), whose campaign is **not paused**, and that have no active `publish_jobs` row yet.
2. Quiet hours: Autopilot posts inside `automation_rules.quiet_*` wait until the window ends. Posts the owner approved by hand ignore quiet hours (the owner chose the time).
3. Caps: skip (leave `scheduled`) when the account already has `min(maxPerDay, manifest.limits.postsPer24h, live limit)` published in the last 24 h; they go next tick when room opens. The live Instagram `content_publishing_limit` is cached per account for 10 minutes.
4. For each post/platform: `INSERT publish_jobs (state='queued', idempotency_key = hash(workspace, post, platform, post_version_hash)) ON CONFLICT DO NOTHING`, set the post to `publishing`, then `queue.add('publish', {jobId}, {jobId: 'pub-' + id})`.
5. **Grace window:** if the post is more than **2 hours** past its time (server was down), it is not published silently; it becomes `failed` with "It missed its time" and the Retry button. *(Confirmed in B7.)* Waiting that ContentBee chose never counts as late: an Autopilot post timed inside quiet hours counts from the end of them, and a post waiting for room under the platform limit is never "missed" for it.
6. Account on hold (`needs_reconnect`, disconnected, or access ended) → the post is set to `reconnect` and its job waits in state `reconnect` (no try used). A new login (`accounts.add` / `accounts.reconnect`) puts those posts back to `scheduled`; the next tick reuses the same job.
7. *(B7)* If one platform of a post must wait (quiet hours, limit), the whole post waits, so its platforms still go out together. `publish now` skips quiet hours and the grace window (the owner asked for now) but not the account checks.

*(B7: the rules are pure functions in `shared/rules/publishing.ts` (`dueAction`, `afterFailure`, `accountHealth`, `postStatusFromJobs`); the tick is `tick()` in `packages/engine/src/scheduler.ts`. Caps as built: the platform's `limits.postsPer24h` counts published **plus queued and publishing** jobs of the account, so one tick with many due posts can't overshoot. Autopilot's own "max a day" is applied when Autopilot approves (B6), not again here. The live Instagram limit comes with B8.)*

## 4. The publish job (the six steps from architecture §15)
Steps map to `PUBLISH_STEPS`: 1 Check account · 2 Prepare · 3 Upload · 4 Processing · 5 Publish · 6 Confirm. `publish_jobs.step` (0–6) updates as each completes and an SSE `job.updated` is sent, so the queue page animates the same six steps as the mock.

### 4.1 Claim and lease
`UPDATE publish_jobs SET state='publishing', claimed_by=$worker, claim_expires_at=now()+interval '2 minutes' WHERE id=$id AND state IN ('queued') RETURNING *`. The partial unique index on `social_account_id where state='publishing'` means **one publishing job per account at a time**; if the claim violates it, the job is delayed 15 s and retried (no attempt used). The worker extends the lease every 30 s while working.

### 4.2 Steps
1. **Check account:** account is connected and the token is fresh (`token_expires_at` > now + margin). Auth failure → `reconnect` (§5).
2. **Prepare:** `adapter.validate(post)` against the manifest, then `adapter.prepareMedia(post)`: resize/convert per platform ratio, chunk big videos, or create a **temporary link** (`media_links`, expires in minutes) for platforms that pull media.
3. **Upload:** push bytes (chunked, resumable per chunk) or hand over the link. The upload session / container id is saved to `checkpoint` immediately.
4. **Processing:** poll `adapter.status()` with backoff until the platform says ready (video/reel can take minutes; the lease is extended; hard cap 20 minutes → `failed` "The platform is taking too long").
5. **Publish:** the call that creates the public post. **Before** the call: `checkpoint.publish_called_at = now`, saved and committed. **After**: `external_id` and `external_url` saved.
6. **Confirm:** read the post back (or trust the response), set `state='published'`, post `published`, update `accounts.last_post_at`, enqueue the metric windows, send the Telegram + in-app notification, count usage.

### 4.3 Idempotency per platform (what "never twice" means in practice)
- **Instagram:** create a media **container** (id saved in `checkpoint`), then `media_publish` on that container. A container can be published once, so a retry after a crash reuses the saved container instead of creating a new one.
- **Facebook:** the Graph API has no idempotency key on posting. After a crash with `publish_called_at` set and no `external_id`, the job is **`outcome_unknown`**: before any retry the adapter runs `findExisting(jobKey)`, which looks in the Page's recent posts for the post we sent (we embed nothing visible; we match on the exact message + attached media hash + time window, and for photos on the returned photo id when we have it). If found → adopt it as the result; if not found → safe to publish again.
- **Contract change (proposed, B7/B8):** add an optional `findExisting(post, account, jobKey): Promise<PublishResult | null>` to `PlatformAdapter`, and a `docsCheckedOn` note per platform for whether it has a native idempotency key. The contract suite gets a "crash after publish" test using it.

### 4.4 Crash recovery (the reaper)
A job in `publishing` whose lease expired (worker died or was deployed over) is reclaimed: if `checkpoint.publish_called_at` is **not** set, it goes back to `queued` (safe); if it is set, it becomes `outcome_unknown = true` and goes to `queued` with a delay, and step 5 starts with `findExisting`. Deploys use graceful shutdown (`worker.close()` waits for active jobs) with a hard stop after 90 s; the lease covers what remains.

## 5. Errors, retries, backoff
Every adapter error is classified into one of four classes (the adapter maps platform codes to a class; unknown codes default to `transient` for a limited number of tries, then `permanent`):

| Class | Examples | Action |
|---|---|---|
| `transient` | network, 5xx, "try again", platform processing not ready, rate limit | retry with backoff **30 s → 2 min → 10 min** (3 automatic retries, so up to 4 attempts; B7), honour `Retry-After`; attempts recorded; after the last: `failed` + reason + Telegram "failed + reason" |
| `permanent` | content refused, unsupported ratio/length, text policy | `failed` at once with a human sentence and the fix buttons the queue page already has (Smaller image, Edit); no retries |
| `auth` | token invalid/expired, permission revoked | job → `reconnect`, post → `reconnect`, account → `needs_reconnect`, notify (Telegram + in-app + email); **no attempt used**; after a new login the on-hold posts return to `scheduled` and the job is recreated |
| `unknown` | outcome not known (timeout after the create call) | `outcome_unknown` flow (§4.3) |

Manual **Retry** (`publishing.retry`) starts a new attempt on the same job (smallerImage re-runs Prepare with a smaller target). Retrying never creates a second job.

**Rate limits:** per platform token buckets in Redis (shared by all workers) sized from the manifest `limits` and the platform's response headers; when the bucket is empty the job is delayed, not failed. *(B7 built: one publishing job per account at a time (DB claim; a busy account delays the job 15 s without using a try), the platform's 24-hour limit at the tick, and `Retry-After` / `retryAfterMs` from the adapter as the retry delay. The header-driven Redis bucket comes with the real adapters in B8: the mock platform has no rate to read.)*

## 6. Media, metrics, tokens, notifications
- **media:** *(B5: the same steps run inline in `POST /v1/media/:id/complete` with `@contentbee/media`; images take well under a second. B7 moves them onto this queue, the API then answers `scanning` and the UI polls/SSE.)* `scanning` → (MIME sniff, size, sharp re-encode with `limitInputPixels`, ClamAV for videos when enabled) → derived variants per manifest ratio and thumbnails → `ready` or `rejected` with a reason. The UI shows pending/failed states already (F13 onboarding upload with retry).
- **metrics:** windows 1 h / 24 h / 7 d, then weekly. Each `adapter.metrics()` call respects the platform bucket. Results insert `post_metrics` (unique per job+window, so repeats are harmless; the `weekly` row is updated), then the same transaction runs the analytics rebuild. The pinned-clock e2e uses seeded metrics.
  *B10 built (`packages/engine/src/analytics.ts`):* `rebuildIn` recomputes, from the raw rows of the last 200 days, the day and week rollups (shared `dailyRollups` / `weeklyRollups`: the account's own reach and engagement win when the platform gives them, otherwise the posts' sums; followers gained = the change in the daily follower count), the best-time grid (posts of the last 90 days, at least 5 per platform) and the rule insights (format, hour, pillar; "verified" with 5+ posts per side, else "estimated"; replaced as a set, an Undo kept by key). It is idempotent. `collectAccountDays` calls the optional `adapter.accountMetrics(account, from, to)` per local day. `weeklyReportFor` builds the report the API, the PDF and Telegram share.
- **tokens:** daily health check; refresh inside the warning window; a failed refresh marks `needs_reconnect` and notifies once (not daily).
- **notify:** fan-out of one domain event to Telegram, in-app notification, SSE and email, each respecting `member_prefs` and quiet hours; failures in one channel never block another.
  B9: Telegram notices (`posts_planned`, `approval_waiting`, `published`, `publish_delayed` on a job's first automatic retry, `publish_failed`, `reconnect` at 7 and 1 days left and when ended) are sent by the engine's `Notifier` right after the transaction commits (in the API for submit and "publish now", in the worker for the publish job and token health), not through a BullMQ job yet. Quiet hours send silently (no sound) instead of holding the message. A chat that blocked the bot (403) is unlinked and the member gets an in-app notification.
- **email:** outbox pattern (`email_outbox`), so a crash cannot lose or double-send a message.

## 7. Live updates
Workers publish to Redis channel `ws:<workspaceId>` after every state change; the API's SSE handler relays them to connected clients (`event: job.updated`, `id`, `data`). The client invalidates its queries; if SSE drops it polls every 10 s.

*(B7 built: `GET /v1/events` (`apps/api/src/routes/events.ts`), session + active membership, workspace from `X-Workspace` or `?w=` (EventSource can't send headers), `retry: 5000`, a heartbeat every 25 s that also re-checks the membership. Events (`shared/contract/events.ts`): `post.updated`, `job.updated {jobId, postId, state, step}`, `account.updated`, `notification.created`; ids only, never content. The engine sends them after the transaction commits (an outbox per call). The web's `useLiveUpdates` (app shell) refetches what changed; the queue page also refreshes every 1.5 s while a post is publishing, so a proxy that buffers the stream only makes it slower.)*

### 4.5 As built in B7
- `packages/engine` (server-only, shared by the worker and the API): `runPublishJob` (claim with a 2-minute lease on the real clock, heartbeat, the six steps with `crashAt` test hooks), `startPost`, `retryJob`, `releaseOnHold`, `holdQueued`, `tick`, `requeue` (queued jobs handed over again), `reap`, `tokenHealth`, `collectMetrics`, the connect flow (`startConnect`, `completeConnect`, `addAccount`, `disconnectAccount`, `refreshAccount`), `seal/open` token encryption, `MemoryJobQueue`/`BullJobQueue`, `MemoryEventBus`/`RedisEventBus`, `startWorkers`.
- Step 5 commits `publishCalledAt` before calling the adapter. A thrown call (no answer) is class `unknown`: `outcome_unknown` is set and the next run calls `findExisting` first and adopts what it finds. Without `findExisting` the adapter must be idempotent on the job key (the mock is).
- Steps 3 and 4 are no-ops for adapters that publish in one call (the mock); B8 fills them for container uploads.
- The demo's seeded mid-publish jobs (post c07) carry an expired lease (`claimed_by = 'seed'`): with a worker running, the reaper hands them back and they finish.
- Clocks: the product clock (`Clock`, pinned in e2e) for post times, attempts and notifications; the real clock for leases.
- Settling a post (published / failed / on hold from its jobs) locks the post row first, so two jobs finishing at the same moment can't each see the other still running. The SSE response sends `Cache-Control: no-store, no-transform` so compressing proxies pass events through at once.

## 8. Operational limits to test (B7, B12)
- 200 due posts in one tick: all enqueued, caps respected, no duplicate jobs.
- Worker killed at every step: after restart the job completes once, or fails once, never twice.
- Redis flushed mid-day: the next tick restores the queue; delayed metric jobs are rebuilt.
- Postgres failover/restart: jobs resume; no lost state.

## Media cleanup (B5)
`cleanupMedia` (`packages/media/src/cleanup.ts`) runs hourly as the `maintenance` queue's job scheduler (B7; it was a worker timer in B5). It deletes, object first then row: uploads never completed after 1 day, rejected files after 7 days, removed files after 1 day, unused derived variants after 7 days, and expired public links. Files referenced by a brand kit logo, a video project or a Telegram message are never collected. Unattached ready uploads stay (they are the library).

### 4.6 As built in B8
- Step 1 also waits (result `waiting`, job back in the queue with a delay, **no try used**) when the account's or the app's rate gate is closed (`engine/src/rate.ts`: `RedisRateGate` in the worker, keys `<platform>:acct:<id>` and `<platform>:app`, wait from Meta's `X-Business-Use-Case-Usage` / `X-App-Usage` headers or 5 minutes) or when the adapter's live `quota()` is used up (cached 10 minutes, re-checked every 30 minutes).
- Step 2 sets each media item's public URL (`media/links.ts`: a 30-minute public link to the platform's own copy, 1080 px when retrying with a smaller image) before `prepareMedia`.
- Step 3 calls `adapter.upload` and saves `{ref, parts}` in `checkpoint.upload` (not when `publishCalledAt` is already set); step 4 polls `uploadStatus` every `processingPollMs` until ready (failed → permanent, expired → transient, both drop the saved upload). A crash at any step reuses the saved container, so Instagram makes it once.
- Step 5 passes `{prepared, upload, calledAt}` to `publish` and `findExisting` (Facebook searches the Page's recent posts for the job key in the caption footprint/time; Instagram checks the container's `status_code` = `PUBLISHED`, then the media or stories edge).
- A failed result with a rate-limit code closes the gate and waits instead of using a try; `upload_expired` drops the checkpoint upload and retries.
- `forgetPlatformUser(engine, platforms, platformUserId, kind)` serves Meta's deauthorize and data-deletion callbacks (disconnect every account that login connected in every workspace, hold queued jobs, notify; deletion also wipes tokens, profile, `post_metrics`, `first_results` and that platform's daily account metrics).
- Real adapters come from `realAdapters(config)` (`@contentbee/platforms-server`) in the API and worker; without `META_APP_ID`/`META_APP_SECRET` the mock stands in for every platform (dev, demo, e2e).

### AI queue (A1)
`ai` (BullMQ, `packages/ai/src/queue.ts` + `worker.ts`, started by the worker app when AI is on): concurrency 4, at most 2 running per workspace (counted in `ai_runs`; a third is delayed 5 s without using a try), job id `ai-<ai_runs.id>`, 4 tries with 30 s / 2 min / 10 min between them (passing failures only: provider busy or down). The `ai_runs` row is the job record (queued → running → done / failed with a plain sentence); a repeat with the same idempotency key while queued or running returns the same job. Events `ai.progress`, `ai.done`, `ai.failed` (ids only) go through the same event bus as the publish engine. First job: `website.read` (A1). (A8) `video.render`: the storyboard (when asked) and the render, one render at a time per process on top of the queue's limits; progress saved on the video project. (A8 fix) Every try holds a lease on its run (`ai_runs.owner`, `lease_until`, renewed every 20 s, 90 s long, `starts` counted): a retry of a stalled job waits while the lease holds and then takes the run over; a try that lost its run writes nothing; the third start fails the run; the worker sweeps every minute (and at start) and fails a run whose lease ended over 2 min ago ("This stopped before it finished … Try again", a video project shows failed); a new start never joins a dead run. (A8 re-test 3) A run's progress never goes back (the highest share is kept across tries); what a dead try still held in `ai_usage` (`reserved`) is released when a later try takes the run over and when the run finishes or fails.

## X1 · Browser route (2026-12-21)
- The publish job's adapter is chosen per job: the plug-in's server adapter, or the browser adapter when the workspace route is `browser` and the manifest lists it (`checkpoint.route`).
- The browser adapter writes a `browser_jobs` row (key = the engine's job key), wakes the API gateway (Redis `cb:browser:wake`), and polls the row (pickup 90 s, answer timeout per kind: publish 10 min, readMetrics 3 min, listAccounts 4 min).
- Waiting codes (`browser_offline`, `account_not_in_browser`, `browser_paused`, `browser_off`, `paused`) → `waitRun` every minute without a try; after `BROWSER_GRACE_MINUTES` → failed (permanent, the code's sentence). `daily_cap` → waits 30 minutes, never fails.
- After-submit errors are `unknown`: the next run sends a `check` job (`findExisting`) before any publish. A failed check keeps the mark.
- A browser connecting (or the workspace resuming / switching to the browser route) wakes the workspace's waiting jobs (`wakeBrowserWaiting`).
- Metrics: daily windows 24h…7d for browser posts (no 1h, no weekly pull), read outside the write transaction; source `browser`. Account-day pulls skip browser-linked accounts.
- Housekeeping (gateway loop): expire pending jobs past their pickup, mark devices stale after 2 minutes without a ping, release a device's sent jobs when its socket closes (a sent publish becomes `timeout` after-submit, so it is checked).
- (LI1) A platform whose manifest has only the browser route (`routes: ["browser"]`) takes the browser adapter whatever the workspace chose, and waits as `browser_off` on a server without the route. Before a job is handed out the gateway checks it once more: the browser's extension knows the platform (`PLATFORM_MIN_VERSION`), and the workspace accepted the notice that covers it; until then the job waits (`account_not_in_browser`) and nothing is opened.
- (LI1) `listAccounts` names its platforms (at most 3 looks of one kind per browser and minute; one still running is reused) and stores only what was asked for.

## R3 · Trend check (2026-12-23)
- AI job `trend.check` on the `ai` queue (idempotency key `trend.check:<workspace>:window:<window>:<input hash>`); with the AI off the same code runs inline as a finished job.
- The hourly maintenance tick (`weeklyTick`) runs `trendCheckSweep` after the research and automatic-plan sweeps: per active workspace with `trend_settings.check_on`, the current window (region's week start + 1 and + 4 days, from 10:00 local; `TREND_CHECK_FAST` 15-min windows) when due and not yet in `trend_checks`. The unique (workspace, window) row is the idempotency guard; a crashed check's running row is taken over after 15 min, an unexpected error drops it so the next tick retries.
- A suggested post queues `post.generate` (`via: ai, ahead: true`): written, review, the approval notice in-app and on Telegram. The worker logs one line per check (`trendCheckLine`: started / suggested / no extra post (why) / failed).

## R4 · Reach playbook + comment helper (2026-12-23)
- Browser jobs (gateway, not BullMQ): read-only `readComments` (key `comments:<platform>:<minute>`) planned by `trendTick` after trend and insights reads (one read job of any kind per workspace at a time, same gap, hours, publish-first, page budget and stops; extension ≥ 1.0.23); its answer is stored by `trendAnswer` → `storeComments` (once per platform + post + comment id; the account's own and already-answered comments left out; older than 30 days pruned), then the gateway's `onComments` hook starts `comment.reply` suggestions.
- AI job `comment.reply` on the `ai` queue (one per batch of new comments, fast model, metered); with the AI off or capped code's suggestions run inline. Each comment → in-app `comment_new` + the Telegram card.
- `postReply` browser jobs only from a person's Approve (`queueReply`): key `reply:<commentId>:p<n>`; a failure after the button or a timeout → a `check` job `reply:<commentId>:c<n>` before any second try; at most 2 typed tries; waits up to 24 h for a ≥ 1.0.23 browser; never from Autopilot or a sweep.
- Live: a new comment and a reply's outcome each send `notification.created`; (LI1) an open Approvals → Comments list refreshes with it.
- The hourly maintenance tick also runs `rhythmSweep` (the posting-rhythm warning, at most once per workspace per 7 days, audit `playbook.rhythm`) and `systemRepo.pruneComments` (comments older than 30 days in every workspace).
## I1 · Own images (2026-12-24)
- With `IMAGE_ENGINE_ENABLED` off (default) no image job is queued (no first image after "Write it", no New image, no re-render, no cut-out) and the publish job sends the owner's stored photos as they are (`createMediaLinks(…, { asUploaded: true })`: no `platformVariant`, no smaller copy on retry; a text-format post sends no file).
- The scheduler tick runs `mediaAsks` (engine off only): posts in idea/draft/review/approved/scheduled whose time is within 48 h (idea posts 24 h) and that need media (`postMediaNeed`) get one ask per scheduled time: an in-app `media_needed` notification for each approver whose preference is on, a Telegram message (the ask, a link to the post in the app, "✅ Approve as text post" for a review post on a text-capable platform) and the audit marker `post.media_asked` (`detail.at` = the scheduled time; a moved post is asked again). The approval request's Telegram preview writes the same marker when it already says what is missing. Tick result: `asked`.

## B11a · Billing (2026-12-24)
- The worker's **hourly maintenance** runs the billing sweep (`packages/billing` `sweep`, with the fake provider while `BILLING_PROVIDER=fake`; off when `off`): (1) the provider's `tick` (the fake provider's own clock work: a trial that ended → the first charge, or cancelled when it was set to end; renewals, with a pending downgrade applied at the period's end; a failed charge → `past_due`; dunning over → cancelled), its webhook events delivered straight to `handleWebhook` (undelivered events are re-sent by the next tick); (2) **trial reminders** 3 days and 1 day before the first charge (or before the trial ends, when cancelled: "nothing will be charged"): in-app `billing` notification for owners whose preference is on, Telegram (`billing` notice through the bot's send path, quiet hours respected), email through the console sender; once each per subscription (`billing.once` marker `trial:<subscription>:<days>`; the 1-day reminder also marks a missed 3-day one); (3) a `past_due` grace (7 days) that ended → read-only + the provider subscription cancelled. A cancelled subscription (webhook) makes the workspace `read_only` for 30 days (planning, research, publishing and AI sweeps skip non-active workspaces); resubscribing sets it `active` again.
- Webhooks arrive at `POST /v1/webhooks/billing/:provider` (raw body, signature checked, idempotent through `billing_events`); the fake provider in the API delivers its own events in-process.
- **Plan limits in jobs**: the week plan, Autopilot's next week, the trend check and research ideas take posts from the period's allowance (`billingRepo.allowance`, plan posts first, then top-ups); none left → no new posts (the audit says why), approved and scheduled posts still publish. Trial: research and week plans stop after 2 each; learning runs only with the `learning_report` gate, the trend check only with `trend_check`.
- `billing.devAdvance` (development) moves one workspace's billing dates and post counts back, then runs the same sweep for that workspace only.

## AD2 · Admin system health, switches and cost warnings (2026-12-25)
- **System health** reads the BullMQ queues from the API process (`apps/api/src/admin/queues.ts`, `BullQueueAdmin`: read-only connections of its own, 5 s to answer, else "The job queues can't be reached right now"). The queues and their plain names are in `shared/rules/system-queues.ts` (`SYSTEM_QUEUES`: publish, metrics, scheduler, tokens, maintenance, notify, ai, telegram); a test fails when a queue is missing there.
- **Stuck** = ready to run for more than 10 minutes, or running for more than 30 (a retry counts from its last start). Looked for among the 200 oldest jobs per state.
- **Run again / Remove** act only on a job in the failed list. A retry gets all its tries back. It is safe for every queue: a publish job is claimed in Postgres, an AI job holds a lease, a Telegram message runs only while it is still queued, the sweeps are idempotent. The `ai` queue's failed list holds only unexpected errors: an AI answer that failed is kept on its run.
- **Switches in the worker**: `settingsReader` (`packages/db`) is read before the first job and then at most every 15 s. `browser_posting` off: the gateway hands out no job and no read, connected extensions are told, due posts wait with a plain note and fail after the grace time. `weekly_research` off: the hourly sweep skips the research, the week plan, the trend check and the learning report.
- **AI cost warnings**: the hourly maintenance compares today's AI cost (UTC day) with the two daily limits of the Settings page and logs a warning once per day and scope (`aiCostLine`). Nothing is stopped and no email is sent; the admin Overview and the AI page show the same warning.
