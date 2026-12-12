# Frontend stack and structure

## Stack (installed in F3, 2026-12-09)
- **Next.js (App Router) + React + TypeScript**
- **Tailwind CSS**, with design tokens from `specs/design/design-system.md` mapped into the Tailwind theme
- **shadcn/ui** (Radix-based) components restyled to the design system, plus **lucide** icons
- **Motion** (Framer Motion) for animations
- **TanStack Query** for data fetching against the mock API (so swapping to the real API later only changes the fetch layer)
- **Zustand** (small UI state) and **React Hook Form + Zod** (forms and validation)
- **Recharts** for analytics charts
- **Vitest + React Testing Library** for unit and component tests, and **Playwright** for e2e tests
- Package manager: pnpm

Versions installed in F3: Next.js 16.5 (Turbopack), React 19.3, TypeScript 5, Tailwind CSS 4.3 (CSS-first `@theme`, no `tailwind.config`), shadcn 4.24 (style `radix-nova`, `radix-ui` package), lucide-react 1.89 (no brand icons: platform icons are SVG paths in each manifest), TanStack Query 5, Zustand, Motion 15, React Hook Form 7 + Zod, Recharts, next-themes, sonner; Vitest 5 + jsdom + Testing Library, Playwright 1.65 + @axe-core/playwright. Node 26, pnpm 11.
Before adding a library, check its current docs (Context7) for the current setup steps and versions.

Scripts (in `apps/web/`): `pnpm dev` (port 3000; the e2e tests and `.claude/launch.json` use 3100), `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test` (Vitest), `pnpm e2e` (Playwright, desktop 1440 + Pixel 7).

## Folder layout
```
web/
  src/
    app/
      (public)/               landing, pricing, login, signup, onboarding
      (app)/app/...           the dashboard (see pages.md for routes)
      dev/components/         component gallery (dev and demo only)
    components/
      ui/                     base components (button, badge, card, dialog, sheet, tabs, states, query-state, misc)
      dev/                    scenario panel
      layout/                 app shell, sidebar, topbar, workspace switcher
      platform/               PlatformChip, PlatformPreview, ConnectCard (all read the registry)
      post/                   PostCard, StatusBadge, CaptionEditor, MediaPicker
      calendar/ research/ approvals/ analytics/ ...
    platforms/                registry.ts, types.ts, facebook/, instagram/, tiktok/, ... , mock/
    markets/                  market-pack registry, language registry, region types
    mocks/
      data/                   fixtures (generated once from design/wireframes/assets/mock.js)
      api/                    mock API (same function names the real API will have)
      state.ts                in-memory store, optional localStorage persist, reset
      publishing.ts           publish flow through the platform adapters
      scenario.ts             time controls: "advance to publish time", "fail next publish", etc.
    lib/                      api client + hooks (lib/api), brand colour maths, formatters (Intl currency/number/date from the workspace region)
    stores/                   small UI state (brand colour)
    test/setup.ts             Vitest setup (fresh mock data, no delay)
    **/__tests__/             unit and component tests next to the code
  e2e/                        Playwright specs, one per chunk plus the full journey
```

## Rules
- No platform names hard-coded outside `src/platforms/`. Read them from the registry.
- All data comes through `src/lib/api` → `src/mocks/api`. No component imports fixtures directly.
- Every page has loading, empty and error states (the mock layer can force each one).
- Desktop first, with tablet and mobile layouts. Light and dark theme only if the design system defines both.
- Accessibility: keyboard navigation, focus states, labels, and colour contrast at AA.

## After B1 (monorepo)
The app now lives in `apps/web/` and imports the pure code from `@contentbee/shared` (see the path map in `specs/README.md`). Run it from the repo root with `pnpm dev:web` (port 3000) or from `apps/web/` with `pnpm dev`; `pnpm e2e` still starts it on 3100. The old `@/lib/quality`-style imports for moved code are now `@contentbee/shared/rules/quality`, and so on.
