# Decision log

These are decisions made in conversation. They override the blueprint decision boxes (`docs/decisions.html`) where they overlap.
Newest first.

| Date | Decision | Reason |
|---|---|---|
| 2026-12-07 | **Design plan approved (F1)** with the recommended options: honey brand colour on a warm paper palette; Bricolage Grotesque + Inter (Latin) with Anek Bangla + Noto Sans Bengali (Bangla); light by default with a warm dark mode; no mascot; use-case cards instead of testimonials until real customers exist; a fixed demo clock (Mon 6 Apr 2026, 10:00 Asia/Dhaka). The user may change any of these later. Details in `design/design-plan.md`. | Fits small-business owners in Bangladesh (warm, trustworthy, Bangla-first), stands apart from competitors' blue/green/purple, and avoids fake social proof. |
| 2026-12-07 | **The brand colour must be editable.** All brand colours come from `brand-*` tokens generated from one base value (honey by default); no hard-coded brand hex in components; the F2 wireframes get a brand colour switcher; F3 keeps it as one theme setting. | The user may change the brand colour later and wants that to be a one-value change. |
| 2026-12-07 | **Design references (F1):** Buffer, Later, Metricool, Ocoya, Predis, Peec AI, Attio, Linear, Primefold, Sunny Side Up × Shopify; Telegram bot docs as a functional reference. Captures live in `design/references/`; downloaded assets and raw data stay local (git-ignored). | They cover every ContentBee area, show 2026 content, and include the user's four starting examples. |
| 2026-12-07 | **Frontend first, with mock data.** Backend, real platform APIs and AI come after the frontend is reviewed. | The user wants to see and click through how every feature works before building it. |
| 2026-12-07 | **Modern, premium design** (2025–2026 SaaS quality): bold type, bento grids, soft layered cards, subtle gradients, dark mode, smooth motion. References must be current (2024–2026). | The user wants a modern look, not a template or an old-style admin panel. |
| 2026-12-07 | **Claude researches and chooses the design references itself** (6–10, covering the landing page and every app area), instead of using a list from the user. F1 ends with a design plan for the user to approve. | The user wants references picked for what ContentBee needs, with a plan before wireframes. |
| 2026-12-07 | **Reference sites are analysed, never copied.** ContentBee gets a new, original design made for its users. | The user wants a design that matches the project, not a clone of other sites. |
| 2026-12-07 | **Design process: research the references, then the design plan, then wireframes, then the frontend.** The user's first examples (shopify.sunnysideup.work, peec.ai, primefold.ai, buffer.com) can be part of the reference set, but Claude chooses the final 6–10. | Agree on layout and look before writing app code. |
| 2026-12-07 | **Each chunk ships with tests**: unit/component tests (Vitest + Testing Library) and e2e tests (Playwright). | Keep quality steady as chunks are added across sessions. |
| 2026-12-07 | **Posting uses official platform APIs with ContentBee's own plug-in adapters.** No unified posting service, and never browser automation or social passwords. Assisted posting (a Telegram hand-off to the owner's phone) covers API gaps. | The Meta API is free with no per-account fee, gives full control and has no middleman. Browser automation breaks platform rules and gets accounts banned. |
| 2026-12-07 | **First release: Facebook Pages + Instagram.** TikTok, YouTube, LinkedIn, Pinterest, Threads and X come later as plug-ins. | One Meta app review covers both, and they are the biggest platforms in Bangladesh. |
| 2026-12-07 | **Platforms are plug-ins behind a registry and contract.** UI and logic never hard-code platform names. | Adding a platform later means adding a folder, not changing the system. |

## Cost notes (checked 2026-12-07; re-check before budgeting)
- Meta Graph API (Facebook and Instagram): free, with no per-call fee. It needs app review and business verification. Instagram allows about 100 API posts per account per 24 hours; check the `content_publishing_limit` endpoint for the exact number.
- The TikTok, YouTube, LinkedIn, Pinterest and Threads APIs are free but each needs approval. YouTube has a daily quota.
- X API: pay-per-use, about $0.015 per post and $0.20 per post with a link (2026). There is no free tier.
- Running cost for 100 businesses on Facebook and Instagram is about $20–75/month (server, DB, storage). This is a rough estimate.

## Open (still to decide, see `docs/decisions.html`)
The tech stack decisions (`tech-*`) are still pending. For the frontend phase, use the recommended option: Next.js + React + Tailwind.
