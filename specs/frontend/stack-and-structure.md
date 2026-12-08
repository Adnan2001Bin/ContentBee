# Frontend stack and structure

## Stack (recommended in the blueprint; confirm in F3 before installing)
- **Next.js (App Router) + React + TypeScript**
- **Tailwind CSS**, with design tokens from `specs/design/design-system.md` mapped into the Tailwind theme
- **shadcn/ui** (Radix-based) components restyled to the design system, plus **lucide** icons
- **Motion** (Framer Motion) for animations
- **TanStack Query** for data fetching against the mock API (so swapping to the real API later only changes the fetch layer)
- **Zustand** (small UI state) and **React Hook Form + Zod** (forms and validation)
- **Recharts** for analytics charts
- **Vitest + React Testing Library** for unit and component tests, and **Playwright** for e2e tests
- Package manager: pnpm

Before installing, check each library's current docs (Context7) for the current setup steps and versions.

## Folder layout
```
web/
  src/
    app/
      (marketing)/            landing, pricing, login, signup
      (app)/app/...           the dashboard (see pages.md for routes)
    components/
      ui/                     base components (button, card, dialog, tabs, ...)
      layout/                 app shell, sidebar, topbar, workspace switcher
      platform/               PlatformChip, PlatformPreview, ConnectCard (all read the registry)
      post/                   PostCard, StatusBadge, CaptionEditor, MediaPicker
      calendar/ research/ approvals/ analytics/ ...
    platforms/                registry.ts, types.ts, facebook/, instagram/, tiktok/, ... , mock/
    mocks/
      data/                   fixtures: workspace, brand, products, posts, campaigns, research, metrics
      api/                    mock API handlers (same function names the real API will have)
      scenario.ts             time controls: "advance to publish time", "fail next publish", etc.
    lib/                      api client, utils, formatters (Intl currency/number/date from the workspace region, language registry)
    stores/
  tests/
    e2e/                      Playwright specs, one per chunk plus the full journey
```

## Rules
- No platform names hard-coded outside `src/platforms/`. Read them from the registry.
- All data comes through `src/lib/api` → `src/mocks/api`. No component imports fixtures directly.
- Every page has loading, empty and error states (the mock layer can force each one).
- Desktop first, with tablet and mobile layouts. Light and dark theme only if the design system defines both.
- Accessibility: keyboard navigation, focus states, labels, and colour contrast at AA.
