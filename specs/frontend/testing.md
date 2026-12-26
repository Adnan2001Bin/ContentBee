# Testing

## Tools
- **Vitest + React Testing Library**: components, hooks, utils, the mock API and the platform registry.
- **Playwright**: e2e flows in a real browser (desktop and mobile viewport), plus screenshot checks for key pages.
- **axe** (via `@axe-core/playwright`): accessibility checks on every page.

## Rules
- Every chunk adds tests for what it built. A chunk is `done` only when `pnpm test` and `pnpm e2e` pass.
- Test behaviour (what the user sees and does), not implementation details.
- The mock layer can force loading, empty and error states. Test all three for each page's main data.
- The platform contract tests run against every plug-in, including `mock`. When a platform is added, it must pass the same suite.
- Record the test count and results in `../STATUS.md` when closing a chunk.

## Minimum per chunk
| Chunk | Must test |
|---|---|
| F3 setup | registry lists enabled and coming-soon platforms; mock API returns data and errors; one smoke e2e test (app loads) |
| F4 marketing | landing renders all sections; nav and CTA lead to signup; mobile layout; axe passes |
| F5 onboarding + home | the full onboarding flow to the home page; home widgets show mock data |
| F6 brand | product CRUD; brand kit validation |
| F7 research + calendar + campaigns | labels render; drag to reschedule updates the slot; creating a campaign generates its slots |
| F8 studio | caption limit comes from the manifest; platform preview switches; quality-gate warnings show |
| F9 approvals + Telegram + automation | approving in Telegram changes the app state; bulk approve; Autopilot rules saved |
| F10 accounts + queue | mock connect/disconnect; expired token → reconnect; publish succeeds, fails and retries |
| F11 analytics | charts render from fixtures; date range filter |
| F12 settings / billing / agency | roles restrict actions; the workspace switch changes data |
| F13 QA | the full journey e2e (sign up → onboarding → plan → approve → publish → analytics) |
| BT1 software | both kinds of business: `e2e/software.spec.ts` (a software setup from step 1 to the first plan, screenshots and a video, its campaign types) next to the unchanged shop flow in `e2e/onboarding-home.spec.ts`; `components/layout/__tests__/software-pages.test.tsx` reads every main page as a software business and finds no shop wording (`test/software.ts` `shopWording`) |
| LI1 LinkedIn | `components/platform/__tests__/browser-connect.test.tsx` (notice, pairing, look, pick, every reason for an empty look), `components/publish/__tests__/browser-route.test.tsx`, `lib/__tests__/approvals.test.ts` (the demo chat changes each text as itself), `e2e/linkedin.spec.ts` (connect with the notice, a post for all three, a business only on LinkedIn; desktop and phone, axe). A shop that never connects it sees no LinkedIn anywhere except where accounts are connected: the older specs stay as they were |
| Changes are off (fix round 2026-12-25) | read-only, no card yet and staff viewing as the customer: `components/billing/__tests__/read-only.test.tsx` (Home's words, the main buttons for a change off with the reason, a workspace without a name) and `e2e/read-only.spec.ts` (the same in a browser on desktop and phone: a press changes nothing, axe). A new button for a change uses `GuardedButton` (or sits in `GuardedFields`) and gets a line there |
| BR1 rebrand | `src/__tests__/brand-guard.test.ts`: the old name in no text a customer can read (string literals, templates and JSX text of the web app, API, worker, extension and packages, read with the TypeScript parser; the extension's pages, texts and store files; styles and pictures), the new name written only in `packages/shared/src/brand.ts`, every logo file there. Comments, imports and identifiers don't count; the few internal words that stay are listed in the test with a reason, and an entry that is gone from the code fails too. `src/lib/__tests__/theme.test.ts`: the theme's tokens are the brand's colours, and every pair used for text or focus has enough contrast, light and dark. `e2e/qa.spec.ts` now opens every page once more in the dark theme (axe). **A new text that names the product uses `BRAND.name`** |

**A second dev server (LI1):** with `E2E_WEB_PORT=3110 pnpm --filter @contentbee/web e2e` the mock suite starts its own server on that port in demo mode with its own build folder (`.next-e2e-mock`), so it never meets a dev server that is running on 3100 against the real API. It leaves `next-env.d.ts` (generated, git-ignored) pointing at that folder; the next `pnpm dev` or build writes it again.

**F13 QA suites:** `e2e/journey.spec.ts` (the whole journey), `e2e/qa.spec.ts` (24 pages at 1440/768/390: axe, no horizontal overflow, screenshots in `test-results/responsive`; and in the dark theme: axe). To run e2e while your own dev server uses the `.next` lock, point Playwright at it with a config that sets `baseURL` to your server and `webServer: undefined`.
