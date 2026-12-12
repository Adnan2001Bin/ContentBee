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
| `maintenance` | schedule | expired links, unused media, old `telegram_updates`, retention pruning, stuck-job reaper | 1 | 1 |
| `ai` | (Phase 4) research, plan, copy, image | agents | later | later |

Job ids are deterministic (`pub-<publishJobId>`, `metrics-<jobId>-<window>`); BullMQ ids may not contain `:` and may not be all digits (checked in its docs), so ids use `-`. Adding a job with an existing id is a no-op, which is the queue-level dedupe.

## 3. Schedules (BullMQ job schedulers, `upsertJobScheduler`, created at worker boot, idempotent)
| Scheduler | Every | What |
|---|---|---|
| `scheduler:tick` | 30 s | find due work (§3.1) and enqueue it |
| `reaper` | 60 s | reclaim expired leases (§4.4), fail stuck `scanning` media |
| `tokens:daily` | 24 h (03:00 UTC) | token health for every connected account, refresh those inside the warning window |
| `metrics:weekly` | 24 h | schedule the weekly account and post metric pulls and rollups |
| `reports:tick` | 15 min | per workspace, when its local time crosses the report hour: daily Telegram report; Monday: weekly report |
| `maintenance:daily` | 24 h | cleanup, retention, backups check |
Metric windows after publishing (1 h, 24 h, 7 d) are **delayed jobs** created when a job reaches `published`; if Redis was empty, the daily rebuild re-creates missing ones from `post_metrics`.

### 3.1 The tick (what is "due")
Runs under `cb_system` and only selects ids; processing then runs per workspace under `cb_app`.
1. Posts with `status in ('scheduled')` and `scheduled_at <= now()` whose workspace is **not paused** (`paused_until` in the future or `paused_forever`), whose campaign is **not paused**, and that have no active `publish_jobs` row yet.
2. Quiet hours: Autopilot posts inside `automation_rules.quiet_*` wait until the window ends. Posts the owner approved by hand ignore quiet hours (the owner chose the time).
3. Caps: skip (leave `scheduled`) when the account already has `min(maxPerDay, manifest.limits.postsPer24h, live limit)` published in the last 24 h; they go next tick when room opens. The live Instagram `content_publishing_limit` is cached per account for 10 minutes.
4. For each post/platform: `INSERT publish_jobs (state='queued', idempotency_key = hash(workspace, post, platform, post_version_hash)) ON CONFLICT DO NOTHING`, set the post to `publishing`, then `queue.add('publish', {jobId}, {jobId: 'pub-' + id})`.
5. **Grace window:** if the post is more than **2 hours** past its time (server was down), it is not published silently; it becomes `failed` with "It missed its time" and the Retry button. *(Proposed; confirm in B7.)*
6. Account on hold (`needs_reconnect`) → the post is set to `reconnect` and no job is created.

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
| `transient` | network, 5xx, "try again", platform processing not ready, rate limit | retry with backoff **30 s → 2 min → 10 min** (max **3 tries**, from architecture §15), honour `Retry-After`; attempts recorded; after the last: `failed` + reason + Telegram "failed + reason" |
| `permanent` | content refused, unsupported ratio/length, text policy | `failed` at once with a human sentence and the fix buttons the queue page already has (Smaller image, Edit); no retries |
| `auth` | token invalid/expired, permission revoked | job → `reconnect`, post → `reconnect`, account → `needs_reconnect`, notify (Telegram + in-app + email); **no attempt used**; after a new login the on-hold posts return to `scheduled` and the job is recreated |
| `unknown` | outcome not known (timeout after the create call) | `outcome_unknown` flow (§4.3) |

Manual **Retry** (`publishing.retry`) starts a new attempt on the same job (smallerImage re-runs Prepare with a smaller target). Retrying never creates a second job.

**Rate limits:** per platform token buckets in Redis (shared by all workers) sized from the manifest `limits` and the platform's response headers; when the bucket is empty the job is delayed, not failed.

## 6. Media, metrics, tokens, notifications
- **media:** *(B5: the same steps run inline in `POST /v1/media/:id/complete` with `@contentbee/media`; images take well under a second. B7 moves them onto this queue, the API then answers `scanning` and the UI polls/SSE.)* `scanning` → (MIME sniff, size, sharp re-encode with `limitInputPixels`, ClamAV for videos when enabled) → derived variants per manifest ratio and thumbnails → `ready` or `rejected` with a reason. The UI shows pending/failed states already (F13 onboarding upload with retry).
- **metrics:** windows 1 h / 24 h / 7 d, then weekly. Each `adapter.metrics()` call respects the platform bucket. Results insert `post_metrics` (unique per job+window, so repeats are harmless), then roll up (`analytics_rollups`, `best_time_grid`) in the same job. The pinned-clock e2e uses seeded metrics.
- **tokens:** daily health check; refresh inside the warning window; a failed refresh marks `needs_reconnect` and notifies once (not daily).
- **notify:** fan-out of one domain event to Telegram, in-app notification, SSE and email, each respecting `member_prefs` and quiet hours; failures in one channel never block another.
- **email:** outbox pattern (`email_outbox`), so a crash cannot lose or double-send a message.

## 7. Live updates
Workers publish to Redis channel `ws:<workspaceId>` after every state change; the API's SSE handler relays them to connected clients (`event: job.updated`, `id`, `data`). The client invalidates its queries; if SSE drops it polls every 10 s.

## 8. Operational limits to test (B7, B12)
- 200 due posts in one tick: all enqueued, caps respected, no duplicate jobs.
- Worker killed at every step: after restart the job completes once, or fails once, never twice.
- Redis flushed mid-day: the next tick restores the queue; delayed metric jobs are rebuilt.
- Postgres failover/restart: jobs resume; no lost state.

## Media cleanup (B5)
`cleanupMedia` (`packages/media/src/cleanup.ts`) runs in the worker on a timer (first after 60 s, then hourly) until B7 moves it to a repeatable BullMQ job. It deletes, object first then row: uploads never completed after 1 day, rejected files after 7 days, removed files after 1 day, unused derived variants after 7 days, and expired public links. Files referenced by a brand kit logo, a video project or a Telegram message are never collected. Unattached ready uploads stay (they are the library).
