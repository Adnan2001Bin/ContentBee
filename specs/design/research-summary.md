# Design research summary (F1)

Captured 2026-12-07 with Playwright (`design/_tools/capture.js`, local only). Everything below is **analysis**: ContentBee gets its own design (see [design-plan.md](design-plan.md)). No logo, text, illustration, image or exact palette from these sites goes into the product.

## How the references were chosen
- Need coverage: landing page, app shell and dashboard, calendar, post editor with previews, approvals and chat approval, analytics, onboarding.
- **Current**: every site showed 2026 content during capture (2026 changelog entries, 2026 reports, MCP/AI-agent features that only appeared in 2025–2026).
- A mix of **our category** (social media schedulers and AI content tools) and **best-in-class modern SaaS** (for the level of craft we want).
- The user's first examples (Buffer, Peec AI, Primefold, the Sunny Side Up Shopify demo) were evaluated and all four kept, because each covers a different need.
- Galleries: **Saaspo** (landing + AI SaaS categories) and **recent.design** (formerly godly) were scanned for current trends; screenshots are in `design/references/_galleries/`. Trends seen there: warm off-white pages, real product UI (often desktop + phone together) in the hero, product UI combined with photography, serif or characterful display faces, inline icons inside headlines. Primefold is itself listed on Saaspo. **land-book** showed a bot check and **lapa.ninja** blocks automated visits (both skipped, no bypass attempted). **Mobbin and Dribbble need a login**, so no app screens were taken from them. App screens come from the official product shots on each company's own public pages. No accounts were created and no logins used.
- Cookie banners: we always chose "reject"/"necessary only". Where a site offered only "Accept all" (Later), we did not accept; that banner could not be hidden and covers a strip of some Later fold shots.

## The references

| # | Reference | What it is good for | Helps these ContentBee pages | Why it feels modern |
|---|---|---|---|---|
| 1 | **Buffer** · buffer.com (home, publish, collaborate, small business, pricing, sign-up) | Friendly scheduler marketing for small businesses; real product UI in colour-coded bento tiles; approval cards; calendar product shots | Landing, Pricing, Sign up, Calendar, Approvals, Accounts | Warm off-white + one bright action colour, big light-weight display type, pastel tiles that each hold real UI, honest "open company" tone |
| 2 | **Later** · later.com (scheduler, approval workflow, analytics) | Visual planner (preview the Instagram grid), calendar with media, approvals | Calendar, Post editor, Approvals | Bold display type, product mock in hero, focus on visuals for image-led brands |
| 3 | **Metricool** · metricool.com (home, planner, analytics, approval) | Real planner UI with a "Best times" control on the calendar toolbar, per-network analytics panels, numbered step lists beside product panels | Analytics, Calendar (best-time hint), Approvals | Real product UI right under a centred headline, a confident plum + chartreuse palette, 2027 planning content; useful mainly for *what* to show, less for look |
| 4 | **Ocoya** · ocoya.com (home, social, campaigns, Telegram integration, pricing) | AI-first marketing "copilot": day-in-the-life timeline, 4-step explainer, comparison vs legacy tools, pricing toggle | Landing (loop story, comparison), Pricing, Campaigns | Dark premium surfaces, gradient keywords, rotating hero words, ambient motion |
| 5 | **Predis.ai** · predis.ai (home, post generator, e-commerce, approval flow) | AI post/ad generation from a product: input → output flow, variants, per-platform capability table | Post editor, Video studio, Business brain (products), Landing (proof by output) | Shows real generated output everywhere; clear "one line → finished post" story |
| 6 | **Peec AI** · peec.ai (home, product page, pricing) | The cleanest "product UI as illustration" landing; dashboard, KPI deltas, charts, tables, FAQ | Landing, Home dashboard, Analytics, Research | Monochrome calm, Geist type at 520 weight, hairline grid framing, spring-like hover easing, data as decoration |
| 7 | **Attio** · attio.com (home, reporting, workflows, pricing) | Layered product UI hero, pinned scroll story, reporting chart cards, rule/workflow framing | Landing (loop section), Analytics, Automation, Pricing, Business brain | Two-tone headlines, calm ink/grey palette with dark bands, scroll-telling, changelog as proof |
| 8 | **Linear** · linear.app (home, plan, mobile, sign-up) | App shell, inbox/list density, keyboard-first, mobile app patterns, minimal auth | App shell, Approvals, Queue, Settings, Login | Dark-first polish, weight-510 Inter, overlays instead of borders, glass header, precise status iconography |
| 9 | **Primefold** · primefold.ai (home, plans) | Product UI shown inside real photography; auto-advancing product tabs; big-number outcome cards | Landing hero and use cases | Cinematic photo + calm editorial type with positive tracking, smooth scroll, progress-tab chips |
| 10 | **Sunny Side Up × Shopify demo store** · shopify.sunnysideup.work | Product-as-hero storytelling, giant type, time-based scroll story | Landing (weekly loop as "time passing"), product showcase moments | 300px display type, 3D product, scroll-scrubbed scenes, earthy palette |
| + | **Telegram bot features** · core.telegram.org/bots/features (functional reference) | What a bot can really do: inline keyboards, message editing, deep links, login | Telegram simulator, Approvals, Settings › Telegram, Onboarding (link step) | Not a visual reference; it keeps our simulator honest about Telegram's real capabilities |

Each reference folder `design/references/<site>/` holds `screenshots/` (fold + full page at 1440/768/390 and one image per section), `contact-sheet-*.jpg` (all sections on one image), `tokens.md`, `motion.md`, `sections.md`, plus local-only `raw/` (probe data, scroll recordings) and `assets/` (both git-ignored).

## What we learn from each (patterns and principles)

**Buffer**: *Show the real product, colour-coded, in plain words.* Each feature tile has one pastel colour and a collage of real UI, so a non-expert understands Publish / Create / Community / Insights in one glance. The tone is human (support team photo, open-company stats). Restraint in motion keeps the focus on screenshots. → Our bento tiles each show a real ContentBee screen piece; one brand colour for action; plain-language labels.

**Later**: *Image-led businesses want to see how their feed will look.* The visual planner lets a shop see the Instagram grid before posting. → We add an **Instagram grid preview** inside the calendar's month view and the post editor's preview.

**Metricool**: *Owners need "when should I post?" more than raw charts.* A "Best times" control sits right in the calendar toolbar, and analytics are shown per network. → A best-time heatmap in Analytics, and best-time bands (toggle in the toolbar, also shown while dragging) in the Calendar.

**Ocoya**: *Explain an AI product as a day or a sequence of steps, not as a feature list.* The "day with your copilot" timeline and "four steps, zero busywork" make automation tangible. The comparison table answers "why not my current tool?". → Our weekly-loop section and a short "ContentBee vs doing it yourself / vs a scheduler" comparison. **But**: space theme, robots and dark-only feel gimmicky for our audience.

**Predis**: *Proof by output.* Real generated posts and videos are the best argument for an AI content tool. The per-platform table (formats, caption limits, what works) sets expectations. → Our landing shows finished Fashion Store posts; the accounts page and landing show a **capability table generated from the platform registry**. **But**: gradient overload, sale banners and big unverifiable claims hurt trust.

**Peec AI**: *Calm data is beautiful.* A monochrome UI lets colour mean something (deltas, chart lines). Each feature chapter is "headline left, one-paragraph explainer right, big product panel below, three sub-features underneath": a rhythm that scales to many features without feeling repetitive. Weight 520 type and spring-like hovers feel crafted without being loud. → KPI tiles with delta chips, segmented range control, hairline-separated layouts, quiet hovers.

**Attio**: *Two-tone headlines, layered hero UI, and a pinned scroll story.* The hero layers an app window, a floating chat and a terminal card, which shows many capabilities in one image. The pinned story walks through what the agents do step by step. Reporting is a bento of chart cards each with a one-line caption. → Layered hero (calendar + phone with Telegram + post preview), the pinned weekly-loop section, chart cards with captions in Analytics, rules framed as "trust by default" in Automation.

**Linear**: *An app shell that disappears.* Quiet sidebar, precise status icons, inbox list + detail, keyboard shortcuts, overlays instead of heavy borders. Its mobile page explains the phone app with **callout labels pointing at a phone** ("tap to act, swipe to snooze"). → ContentBee's shell, approvals inbox, queue and settings borrow the calm density (with bigger touch targets and warm colours for our users); the landing uses annotated phone callouts for the Telegram approval story.

**Primefold**: *Software inside real life.* The product appears on a monitor in a real office photo; tabs auto-advance with a progress bar; outcomes are one big number on a photo. → Hero/use-case images that put ContentBee on a phone in a Dhaka boutique or food stall; auto-advancing use-case tabs.

**Sunny Side Up demo**: *Make the product the hero and tie scroll to time.* Giant confident type and a clock that advances as you scroll. → The weekly-loop section shows a small Mon→Sun day indicator that advances with scroll; product photos shown big and proud in the landing journey. **But**: no scroll-jacking or heavy canvas sequences.

**Telegram bot features**: inline keyboard buttons under a message, editing a message in place after a tap, deep links (`t.me/bot?start=code`) for linking an account, and Login Widget. → The simulator only shows things a real bot can do: preview with photo + caption, inline buttons, the message updating after a tap, free-text replies, and a one-time-code deep link for linking.

### Shared patterns across the strongest references
1. **Real product UI is the illustration** (Buffer, Peec, Attio, Linear, Primefold).
2. **Big, tight-tracked headlines at medium weight** (500–600), often **two-tone**.
3. **Hairlines over shadows**; shadows only to lift a few layered elements.
4. **One action colour**; everything else neutral, so status colours carry meaning.
5. **Bento grids** with one idea per tile.
6. **Ease-out-quint entrances** (`cubic-bezier(0.22,1,0.36,1)`, seen on Buffer and Peec) at 0.5–0.9s, short hovers (0.15–0.2s), sometimes spring-like curves.
7. **Logo/platform marquees** at 40–60s linear.
8. **Two-column FAQ** (title left, accordion right) and a final CTA band.

## What our users need, and how the design serves them

| Our users | Design response |
|---|---|
| **Small business owners** (online sellers, restaurants, salons, gyms); busy, not marketers | One clear primary action per screen; plain words ("Waiting for you", not "Pending review"); Home starts with "Needs you"; every AI result has a one-line "why" |
| **Many work from a phone**, between customers, on mid-range Android phones and sometimes slow mobile data | Mobile-first layouts at 390px, bottom tab bar, big touch targets (min 44px), bottom sheets instead of modals, skeletons instead of spinners, light pages (no canvas sequences, no video autoplay on mobile data), approvals on Telegram |
| **Bangla + English** *(superseded 2026-12-07: ContentBee is international; this becomes part of a future Bangladesh market pack, see `../product/markets.md`)* | Bangla fonts chosen for UI and display, Bangla line-height rules, EN/বাং toggle everywhere, captions edited per language, no text in images that can't be translated, ৳ prices with Bangla or Latin digits |
| **Low design skill** | The AI does the design; the owner chooses (A/B captions, tone cards, template cards) instead of building; brand kit is set once with live previews |
| **Nervous about AI posting alone** | Approval mode is the default; honest research labels; quality-gate checklist before anything goes out; audit trail; a big "Pause all" |
| **Agencies** with many clients | Workspace switcher with counts per client; the current client's name always visible so nothing is posted to the wrong account |

## Gaps: what ContentBee needs that no reference shows well

| Gap | How we will design it |
|---|---|
| **Telegram-style chat approval** (Buffer shows comment threads; no one shows approving from a chat app) | A phone-frame chat simulator with preview cards and inline buttons, plus a live "what happened in the app" log; tapping updates the post everywhere with a visible flash |
| **Bangla typography in a SaaS UI** *(superseded 2026-12-07: moves to a future Bangladesh market pack)* | Our own type rules (fonts, line-height, no tracking, no uppercase eyebrows, larger body) and testing every component with real Bangla strings |
| **Honest research labels** (VERIFIED / ESTIMATED / AI SUGGESTION) | Three labels with distinct icon + colour + word, a "Why?" drawer with sources on every finding |
| **Platform previews that follow the manifest** | Preview frames and limits generated from each platform's manifest (ratios, caption length, clickable links), with "Coming soon" platforms visible but disabled |
| **Quality gate before publishing** | A score ring + checklist component reused in editor, approvals and Telegram |
| **Publishing step progress and failure recovery** | A 6-step tracker (from architecture §15) with plain-language failure reasons and one-click fix (Retry / Reconnect) |
| **Approval ↔ Autopilot per platform, with rules** | Mode cards, per-platform switches from the registry, rule cards and a live "what this means next week" summary |
| **Campaign sequences** (teaser → launch → showcase → reminder → last chance) | A sequence stepper with a post card per step |
| **Onboarding that fills the "business brain"** | A wizard with a live brain preview card and a first-plan generation moment |
| **Video storyboard for non-editors** | Template-first studio with scene cards and a simple timeline, no pro editing tools |
| **Agency safety** | Switcher counts, current-client badge in the top bar |

## What to avoid or remove
- **Mascots, robots, space themes, 3D blobs** (Ocoya): fun, but they reduce trust for a shop owner handing over their brand.
- **Gradient on everything** (Predis, Later): we keep one gradient for three moments only.
- **Fake or unverifiable social proof**: star ratings, "millions of users", testimonials we don't have. We use use-case cards and real product output instead.
- **Sale/festive countdown bars** in the product's own marketing (Ocoya, Predis): they cheapen a premium feel.
- **Scroll-jacking and heavy canvas sequences** (Sunny Side Up): bad on mid-range phones and mobile data.
- **Dark-only design** (Linear, Ocoya): we default to light (most owners work in bright shops) and offer a polished dark mode.
- **Low-contrast grey text** (several references use 30–50% alpha greys): our `muted` text stays above 4.5:1.
- **Very long SEO-style pages** (Predis): the landing stays focused; SEO pages can come later.
- **Developer jargon** (API, MCP, agents, SDK) in the owner-facing UI: we say "AI team", "posts", "approve".
- From the blueprint: remove TikTok/LinkedIn/YouTube from "works with" claims; they show as "Coming soon" from the registry.
