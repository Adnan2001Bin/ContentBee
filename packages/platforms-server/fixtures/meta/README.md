# Recorded Meta Graph API responses (v27.0)

Response bodies the platform fake (`src/testing/fake-graph.ts`) replays. Ids, names and tokens are fake.

- **Source today:** the response shapes in Meta's developer docs (checked 2026-12-13): Facebook Login manual flow,
  `me/accounts`, `debug_token`, Pages API posts/photos/videos/Reels/stories, Instagram content publishing,
  `content_publishing_limit`, media insights, Page post insights, error handling and the Instagram error codes.
- **Re-recording:** the `@live` suite (`pnpm --filter @contentbee/platforms-server live`, see
  `src/__tests__/meta.live.test.ts`) runs against the owner's test Page and Instagram account. With `RECORD=1` it writes
  the real bodies here as `*.recorded.json`, with tokens, app-scoped ids and names replaced by these fake ones.
  Compare them with the files below and update the fake when Meta's shapes changed.
