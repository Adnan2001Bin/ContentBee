# ContentBee design plan (F1)

> History. Since BR1 (2026-12-26) the product is TrendBerry, and the colours (§2), the bee idea and the hexagon motif were replaced:
> see [design-system.md](design-system.md) §0–§1 and §5. The layout, type, spacing and motion decisions still hold.

Status: **approved** (2026-12-07), with the recommended options and an editable brand colour (see §2 "The brand colour is editable" and §10). Any of these can be changed later.
Research behind it: [research-summary.md](research-summary.md). Pages: [../frontend/pages.md](../frontend/pages.md). Mock data: [../frontend/mock-data.md](../frontend/mock-data.md).

The references were analysed, not copied. Every choice below is ContentBee's own and is explained by what our users need. The "inspired by" notes name only the *pattern* that a reference proved works (for example "pinned scroll story"), never its look.

---

## 1. Design direction

### Personality: "a calm, capable marketing teammate"
| We are | We are not |
|---|---|
| **Warm**: honey and paper tones, friendly words, every caption language treated as first-class | Cold enterprise grey, or "AI magic" purple-space visuals |
| **Confident**: big, bold headlines, one clear action per screen | Busy dashboards with ten equal buttons |
| **Honest**: labels on every AI claim (VERIFIED / ESTIMATED / AI SUGGESTION), "why?" behind every insight | Fake testimonials, made-up stats, hype |
| **Light and fast**: calm surfaces, skeletons instead of spinners, instant feedback | Heavy shadows, scroll-jacking, decorative motion that slows people down |
| **Phone-first**: the owner runs the shop from a phone between customers | A desktop tool with a squeezed mobile view |

Why: our users are busy shop owners with low design skill who are nervous about AI posting for them. The design has to feel **trustworthy and simple first, premium second**. Premium comes from restraint, type and spacing, not decoration.

### The brand idea: the hive
ContentBee is a small team of AI "bees" working for the shop. We use this lightly:
- **Honey** is the brand colour (warm, friendly in every market, and not used by any competitor we studied: they use blue, green, purple or black).
- **The hexagon cell** is the logo mark, the shape of the "AI is working" loader, and a faint honeycomb pattern (3–4% opacity) in hero and empty-state backgrounds.
- **No mascot, no cartoon bees, no 3D robots.** The research showed mascots (Ocoya) read as gimmicky; our users need trust.

---

## 2. Palette

All colours are ContentBee's own. Contrast is checked for WCAG AA (4.5:1 small text, 3:1 large text and UI).

### Light theme (default)
| Token | Hex | Use |
|---|---|---|
| `paper` | `#FBF9F4` | Page background (warm off-white, easier on the eye than pure white) |
| `surface` | `#FFFFFF` | Cards, panels, inputs |
| `sunken` | `#F4F1EA` | Wells, table headers, segmented controls, skeletons |
| `line` | `#E9E4D8` | Hairline borders (most separation is done with lines, not shadows) |
| `line-strong` | `#D9D2C2` | Input borders, dividers that must be seen |
| `ink` | `#1A1712` | Main text (warm near-black) |
| `ink-2` | `#4A4539` | Secondary text |
| `muted` | `#7A7466` | Helper text, labels (4.6:1 on paper) |
| `faint` | `#A59F90` | Placeholders, disabled (decorative only) |

**Brand scale** (default value: honey): `brand-50 #FFF8E6 · 100 #FFEDBF · 200 #FFDD85 · 300 #FFC94A · 400 #FFB71F · 500 #F5A300 · 600 #D48A00 · 700 #A86A00 · 800 #7A4D00 · 900 #4D3000`
- Primary button: `brand-500` background with `brand-on` text (default `ink`, 8.8:1). Hover `brand-400` + brand glow.
- Brand text on light backgrounds: `brand-800` for small text, `brand-700` only for large text and icons.
- Brand tints (`50`/`100`) mark "needs you" (waiting for approval) and the current selection.

#### The brand colour is editable
The user asked for the brand colour to be easy to change later. So:
- **One source of truth.** Every brand-coloured thing (buttons, focus ring, glow, "needs you" tint, `in review` status, links, the dawn gradient's first stop, the logo hexagon, charts' highlight series) uses the `brand-*` tokens. **No component may hard-code a honey hex value.** Wherever this plan says "honey", it means "the brand token, honey by default".
- **Generated from one value.** The whole `brand-50 … 900` scale, `brand-on` (the text colour on brand backgrounds, ink or white, picked by contrast) and the dark-theme variant are generated from **one base colour** (the `500` step). Changing the base regenerates everything.
- **Where it lives.** F2: `--brand-base` at the top of `design/wireframes/assets/wf.css`. F3: one `brand` entry in the theme config in `apps/web/` (CSS variables read by Tailwind/shadcn). Documented in `design-system.md`.
- **Guard rails.** The generator checks contrast (button text 4.5:1, small brand text 4.5:1 on paper) and warns if a chosen colour is too close to a status colour (success green, danger red, warning ember) so statuses stay readable.
- **Preview in F2.** The wireframe toolbar has a **brand colour switcher**: honey (default) plus 3 alternatives and a custom colour picker, so a new colour can be tried on every page before deciding.
- **Later (not now):** a per-workspace accent for agencies' white-label could reuse the same mechanism. Not in scope for the first release.

**Secondary button**: `ink` background, white text. **Ghost**: transparent with `line-strong` border.

**AI accent, "pollen violet"**: `#7C5CFA` (tint `#F1EDFF`). Used only for AI-made things: AI SUGGESTION labels, the "✦ AI" marker on generated text, AI rewrite chips. It tells the owner "the AI did this" at a glance.

**The "dawn" gradient** (`honey-300 → #FF8A5B coral → #8B6CFF violet`): used in **three places only**: the hero glow, the AI-generating progress, and the final CTA band. Never on buttons or text.

**Semantic and status colours** (always paired with an icon or word, never colour alone):
| Meaning | Colour | Tint | Used for |
|---|---|---|---|
| Success | leaf `#1F9D57` | `#E3F5EA` | Published, connected, VERIFIED |
| Info | sky `#2F7FE0` | `#E6F0FD` | Scheduled, publishing, ESTIMATED |
| Warning | ember `#E36B00` | `#FFF0E0` | Token expiring, needs reconnect, weak posting time |
| Danger | `#D93D3D` | `#FCE8E8` | Failed, reject, destructive actions |
| AI | violet `#7C5CFA` | `#F1EDFF` | AI SUGGESTION, AI-generated |
| Teal | `#0F9B8E` | `#E0F5F2` | Approved |

**Post lifecycle colours** (badge = dot + word; calendar card = left edge):
`idea` slate · `draft` grey · `in review` **honey** ("waiting for you", the only status in brand colour so it stands out) · `approved` teal · `scheduled` sky · `publishing` sky + moving stripe · `published` leaf · `failed` danger · `needs reconnect` ember.

**Platform colours** come from each platform manifest (`color`) in the registry and appear **only** on platform chips, icons and previews, never as theme colours.

### Dark theme ("night hive")
A polished dark mode, warm rather than blue-black:
`paper #0E0D0B · surface #171511 · raised #1F1C17 · sunken #12110E · line #2B2720 · line-strong #3A352C · ink #F4F1EA · ink-2 #CFC8B8 · muted #A39C8C`.
Honey shifts to `honey-400 #FFB71F` for buttons, with a soft radial honey glow (6–8% opacity) behind hero and KPI areas. Cards get a 1px top highlight (`rgba(255,255,255,.06)`) instead of drop shadows. Status tints become 14% alpha of the base colour.
Theme follows the system setting, with a toggle in the top bar and on the marketing nav.

---

## 3. Typography (Latin by default, other scripts through market packs)

> Changed 2026-12-07: ContentBee is international. The default type is Latin only; scripts for other markets
> (Arabic, Bengali, Devanagari, …) are added by that market's pack. See `specs/product/markets.md`.

| Role | Default (Latin) | Added by a market pack | Why |
|---|---|---|---|
| Display (marketing headlines, page titles, big numbers in heroes) | **Bricolage Grotesque** (variable 200–800, optical size) | A display face for the pack's script with a matching weight range | Bricolage has warmth and character at large sizes, so ContentBee does not look like every Inter/Geist SaaS. |
| UI and body | **Inter** (variable) | A legible UI face for the script (e.g. a Noto Sans family) | Inter is very readable at small sizes and has tabular numbers for data. |
| Numbers in tables/charts | Inter with `tnum` | Number format and digits from the region setting | Prices and metrics must line up. |

Both default fonts are free (Google Fonts, OFL). Font stacks: display `"Bricolage Grotesque", system-ui`; text `"Inter", system-ui`.
A market pack appends its script fonts to these stacks, so mixed-script captions render correctly.

**Rules for non-Latin scripts (applied when a pack adds one)**
- Scripts with marks above and below the line need more room: body line height 1.7 (`.script-tall`; Latin 1.5), headings 1.3.
- Negative letter-spacing applies to Latin only; other scripts stay at 0.
- Uppercase eyebrows have no meaning in scripts without case; they become small honey-tinted pills (`.eyebrow.no-case`).
- Buttons and chips must allow two lines or grow, never cut text (some languages run 15–30% longer than English).
- Right-to-left scripts (Arabic, Hebrew) need the layout mirrored: use logical CSS properties (`margin-inline-start`, `inset-inline-end`) from day one.

**Type scale**
| Step | Marketing (desktop → mobile) | App |
|---|---|---|
| Display XL | 72/76, −3%, weight 700 → 44/48 | – |
| Display L | 56/60, −2.5% → 36/40 | – |
| H2 | 44/48, −2% → 30/34 | Page title 28/34 (Bricolage 650) |
| H3 | 28/34 → 22/28 | Section title 18/26 (Inter 600) |
| Lead | 20/30 → 18/28 | – |
| Body | 16/26 | 14/20 (dense lists) and 15/22 (reading) |
| Small | 14/20 | Label 13/18 (500) |
| Micro / eyebrow | 12/16, uppercase, +6% | Caption 12/16 |
| KPI number | 64 (hero counters) | 32/36 Inter 600 `tnum` |

Headlines use **two tones** (first clause `ink`, second clause `muted`), a pattern several references proved makes long promises easy to scan.

---

## 4. Spacing, layout, radius, shadows, icons

**Spacing**: 4px base. Scale `4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48 · 64 · 80 · 96 · 128 · 160`.
- Marketing: container 1200px (product frames may go to 1320px), 12 columns, 24px gutter. Section padding 128px desktop / 96 tablet / 64 mobile.
- App: sidebar 248px (72px collapsed), content max 1280px, page padding 32 / 24 / 16. Card padding 20–24px. Grid gaps 16 (dense) or 24.
- Breakpoints: `sm 640 · md 768 · lg 1024 · xl 1280 · 2xl 1440`. Design and test at 1440, 768 and 390.

**Radius**: `xs 6` (inner chips) · `sm 8` (inputs, small buttons) · `md 12` (buttons, menus) · `lg 16` (cards) · `xl 24` (marketing cards, modals) · `2xl 32` (phone frames, hero product frame) · `full` (pills, avatars, toggles). Slightly rounder than developer tools, because we want friendly, but not bubbly.

**Shadows** (warm-tinted, layered, soft):
- `xs` `0 1px 2px rgb(26 23 18 / .06)`: inputs, chips
- `sm` `0 1px 2px rgb(26 23 18 / .05), 0 2px 6px -1px rgb(26 23 18 / .06)`: cards at rest
- `md` `0 2px 4px rgb(26 23 18 / .04), 0 12px 24px -6px rgb(26 23 18 / .10)`: hovered cards, popovers
- `lg` `0 4px 8px rgb(26 23 18 / .04), 0 32px 64px -16px rgb(26 23 18 / .18)`: modals, hero product frame
- `glow` `0 0 0 4px rgb(245 163 0 / .22), 0 8px 24px -6px rgb(245 163 0 / .45)`: primary CTA hover and focus ring
- Dark theme: no drop shadows; use the 1px highlight and `line` borders.

**Glass**: only for the sticky marketing nav and the mobile bottom bar (`surface` at 80% + 16px backdrop blur). Nowhere else.

**Icons**: Lucide-style outline, 1.75px stroke, round caps, sizes 16/20/24 (matches shadcn/ui in F3). Platform logos come from the registry. Every status icon sits next to a word.

**Images and illustration**
- **Marketing**: the product UI *is* the illustration. Hero and features show real ContentBee screens filled with Fashion Store data, layered (window + phone + floating cards).
- **Photography**: warm, natural-light photos of small businesses from many countries (boutique rack, tailor, food stall, owner with phone). In wireframes these are labelled placeholders; final photos must be licensed or commissioned.
- **Product photos** in mock data: flat-lay clothing placeholders. The product itself is never altered (a product rule).
- **Empty states**: small two-tone line drawings (ink + honey) built from hexagon shapes, with one helpful sentence and one action.
- Avoid: stock "AI brain" images, 3D blobs, mascots, gradient meshes everywhere.

---

## 5. Motion rules

Motion explains what happened (a post moved, a status changed, the AI is working). It never decorates for its own sake.

| Token | Value | Use |
|---|---|---|
| `instant` | 80ms | Press feedback |
| `fast` | 140ms | Hover colour, toggles |
| `base` | 200ms | Most UI transitions, page content in |
| `slow` | 320ms | Drawers, sheets, layout changes |
| `slower` | 480ms | Large reveals |
| `hero` | 700ms | Hero entrance, chart draw |
| `ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | Default |
| `ease-enter` | `cubic-bezier(0.22, 1, 0.36, 1)` (out-quint) | Things appearing |
| `ease-exit` | `cubic-bezier(0.4, 0, 1, 1)` | Things leaving (faster than enter) |
| `spring` | stiffness 400, damping 30 (Framer Motion) or a CSS `linear()` spring | Drag and drop, toggles, press-release |

**Patterns**
- **Scroll reveal (marketing)**: opacity 0→1, rise 16px, blur 6px→0, `slower` + `ease-enter`, children staggered 60ms, starts when 15% visible, runs once.
- **Pinned scroll story (landing "weekly loop")**: a left step list advances while the product panel on the right swaps screens. No scroll-jacking: normal scroll speed, and on mobile it becomes swipeable cards.
- **Hover**: cards lift 2px and go `sm → md` shadow (`base`); buttons change colour (`fast`); press scales to 0.98 (`instant`).
- **App page change**: the shell stays still; content fades in with a 6px rise (`base`).
- **Modals**: overlay fade `base`; dialog scale 0.96→1 + fade (`240ms` in, `160ms` out). Mobile uses bottom sheets that slide up with the spring.
- **Data**: KPI counters count up over 900ms on first view; line charts draw in `hero`; bars grow with 40ms stagger.
- **AI working**: skeleton cards with a honey shimmer (1.6s loop) inside hexagon-cornered placeholders, plus a step list that ticks (Researching → Planning → Writing → Designing).
- **Status change**: the badge cross-fades to the new state and the row flashes a honey tint once (1.2s). This is how a Telegram tap visibly updates the app.
- **Platform strip marquee**: 40s linear loop, pauses on hover and when off-screen.
- **Reduced motion**: no transforms, blur, marquees or loops; opacity fades only, max 150ms.
- **Performance**: animate only `transform`, `opacity` and `filter`. No smooth-scroll libraries. Motion must not delay interaction (content is usable before the animation ends).

---

## 6. Component inventory

Built in F2 (wireframes) and F3 (code, on shadcn/ui). States in brackets.

**Shell and navigation**
- App shell: sidebar (expanded/collapsed/mobile drawer), top bar, mobile bottom tab bar with a centre Create button
- Workspace switcher (single business / agency with many clients, search, counts per client)
- Mode chip in the top bar: Approval / Autopilot / Paused (with pause menu)
- Command palette (⌘K) and search
- Breadcrumbs, page header (title, subtitle, actions), tabs, segmented control
- Language and region menu (globe) and theme toggle
- Notifications popover
- Demo scenario panel (dev only, floating)

**Content**
- **Post card** (calendar, list, approval variants; with status edge, platform icons, format, time, thumbnail) [default, hover, selected, dragging, disabled]
- **Platform chip** and **platform filter** (from the registry; "Coming soon" variant)
- **Platform preview** frames: Facebook feed post, Instagram feed (1:1, 4:5), Instagram reel (9:16), story. Built from manifest rules, drawn in a neutral style that suggests each platform without copying its UI pixel-for-pixel
- Caption editor with character counter (limit from manifest), hashtag chips, AI rewrite chips, language tabs (one per workspace caption language, e.g. English / Español) and "+ Add language"
- Media picker and image tile (regenerate, crop to manifest ratios)
- **Quality gate** panel: score ring + checklist [pass, warning, fail]
- Status badge (lifecycle) and **research label** (VERIFIED / ESTIMATED / AI SUGGESTION, each with an icon)
- Product card and product row (photo, name, price in the workspace currency, sizes, stock badge)
- Campaign card and **sequence stepper** (teaser → launch → showcase → reminder → last chance)
- Trend / opportunity card with "Why?" and "Use in plan"
- Insight card (finding, evidence, label, plan change link)
- **Chat bubbles** for the Telegram simulator: bot message, preview card, inline button grid, user text, system event
- Publishing step tracker (Check account → Prepare → Upload → Processing → Publish → Confirm) [waiting, active, done, failed, retrying]
- Video: storyboard scene card, 9:16 player, timeline strip, music row, render progress

**Data**
- KPI tile (number, delta chip, sparkline) [loading skeleton, empty]
- Line/area chart with event markers, bar chart, donut, **best-time heatmap** (7 × 24)
- Data table (sortable, selectable rows, bulk bar)
- Usage meter (plan limits)

**Forms and feedback**
- Button (primary honey, secondary ink, ghost, destructive, icon; sizes sm/md/lg) [hover, press, focus, loading, disabled]
- Input, textarea, select, combobox, tag input, date/time picker, time-range, slider, stepper, switch, checkbox, radio cards
- Colour swatch picker, logo/photo uploader (drop zone with progress), QR code block
- Toast, inline alert/banner (info, warning, danger, success), confirmation dialog, drawer, sheet, tooltip, popover
- **Empty state** (illustration + one sentence + one action), **skeletons** per component, error state with retry
- Wizard stepper (onboarding), progress bar, "AI working" loader

**Marketing**
- Sticky glass nav, announcement pill, hero product composition (window + phone + floating cards), logo/platform strip, problem→solution chips, pinned scroll story, bento feature tiles, use-case cards, pricing card + toggle, compare table, FAQ accordion, CTA band, footer

---

## 7. Layout plan for each page

"Inspired by" names the reference **pattern** only (see research-summary.md for why it works). Sections are listed top to bottom.

### App shell (all `/app` pages)
- **Desktop**: left sidebar: workspace switcher at top; nav groups **Home** · **Plan** (Research, Calendar, Campaigns) · **Approve** (Approvals with a count, Telegram) · **Publish** (Queue, Accounts, Automation) · **Learn** (Analytics); bottom: Business brain, Settings, Billing, help, user menu. Top bar: search/⌘K, mode chip (Approval/Autopilot/Paused), **+ Create** (honey), notifications, language and theme toggles.
- **Mobile (390)**: top bar with workspace name and mode chip; bottom tab bar **Home · Calendar · (+ Create) · Approvals · More**. "More" opens a sheet with the rest.
- Inspired by: calm developer-tool shells with dense but quiet navigation (Linear), a sidebar plus workspace switcher (Buffer, Peec product shots).

### 1. Landing `/`
1. **Sticky glass nav**: logo, How it works, Features, Pricing, FAQ, language menu, Log in, **Start free**.
2. **Hero**: announcement pill ("Captions in 7 languages + Telegram approvals"), H1 two-tone, for example "Your AI marketing team. *You just approve.*", one-line sub, CTAs **Start free** + **Watch the 60-second demo**, trust line (no card · Facebook & Instagram · captions in 7 languages). Below: a **layered product composition**: calendar window (Fashion Store week) in the centre, a phone on the right showing a Telegram approval card with ✅ Approve, and a floating Instagram preview card on the left, on a soft dawn glow with a faint honeycomb. *Inspired by: real product UI as hero (Peec, Attio).*
3. **Platform strip** from the registry: Facebook and Instagram in colour; the others grey with "Soon". Marquee on mobile.
4. **"Sound familiar?"**: 8 problem chips (don't know what to post, no designer, no time…). Each flips to its solution on hover/tap. *Ours (from the blueprint review page).*
5. **The weekly loop**: pinned scroll story with 7 steps (Set up → Research → Plan → Create → Approve → Publish → Learn) on the left; the right panel swaps to the matching screen. Mobile: swipeable step cards. *Inspired by: pinned scroll-telling (Attio), "4 steps" explainer (Ocoya).*
6. **Feature bento** (6–7 tiles): Business brain · Captions in your languages · Real product photos, never altered · Reels made for you · Honest research labels · Best time to post · Quality check before anything goes out. Each tile shows a small real UI piece. *Inspired by: bento with real UI per tile (Buffer, Peec).*
7. **Approve from your phone**: left: animated Telegram conversation (preview → tap Approve → "Published ✓ on Instagram"). Right: **Approval vs Autopilot** explained with a toggle the visitor can flip. *Ours: no reference shows chat approval well.*
8. **One post, start to finish**: horizontal journey for Fashion Store (photo → research → plan → caption → approve → published → learned). *Ours (from the blueprint review page).*
9. **Made for shops like yours**: 4 use-case cards (online seller, restaurant, salon/gym, agency). Replaces testimonials until we have real customers. *Avoids fake social proof.*
10. **Pricing teaser**: 3 plans (USD by default) with monthly/yearly toggle, link to /pricing.
11. **FAQ**: two columns, title left, accordion right. *Inspired by: Peec FAQ layout.*
12. **Final CTA band** in the dawn gradient with a phone mock. 13. **Footer**: product links, language, legal, socials.

### 2. Pricing `/pricing`
Header (two-tone H1 + monthly/yearly toggle, "save 2 months") → 3 plan cards (Starter, **Growth** highlighted, Agency) with prices, posts/images/video credits and platforms → "What counts as a credit?" explainer with usage examples → full **compare table** with sticky plan header → add-ons (extra video credits, extra workspace) → payment methods row (cards by default; local methods come with market packs, as decided in the billing decisions; mock only) → FAQ → CTA. *Inspired by: pricing toggle + compare table (Ocoya, Attio).*

### 3. Login / Sign up `/login`, `/signup`
Split screen. Left: logo, title, **Continue with Google**, email + password (or email link), language toggle, link to switch login/signup, small terms text. Right (desktop only): honey panel with a looping phone mock (Telegram approval) and three one-line promises. Mobile: form only. States: error, loading, "check your email". *Inspired by: minimal centred auth forms (Linear, Buffer signup).*

### 4. Onboarding `/onboarding`
Full-screen wizard without the app sidebar. Top: logo, **7-step progress** (Business · Brand · Products · Accounts · Telegram · Mode · First plan), "Save and finish later".
- Two columns: **left** the step form in one card; **right** a **live "business brain" preview card** that fills in as the owner types (name, logo, colours, tone sample caption, product thumbnails, connected accounts, Telegram linked).
- Step 2 shows a live sample caption in the chosen tone, in each caption language the owner picked (e.g. English and Spanish).
- Step 3: drag-and-drop product photos; the AI fills name, category and colour tags for the owner to confirm.
- Step 4: connect cards from the registry; Facebook/Instagram run a **mock OAuth** dialog (go to platform → allow → pick Page/account → connected); others show "Coming soon".
- Step 5: QR code + one-time code + "Open Telegram" button; a "linked ✓" state.
- Step 6: two big radio cards, **Approval** (recommended) and **Autopilot**, with a per-platform note.
- Step 7: **"Your first plan is being made"**: full-screen AI-working state (Researching → Planning → Writing → Designing, about 8 s), then the first week's calendar slides in with "Go to my dashboard".
- Mobile: one column; the preview becomes a "Preview" pill that opens a sheet. Back/Continue in a sticky bottom bar.
- *Ours: no public reference shows a good onboarding wizard. Uses the live-preview idea from the blueprint ("AI preview builds trust early").*

### 5. Home `/app`
Greeting + date ("Good morning, Nadia"), mode chip, **Pause** and **+ Create**. Then a bento grid:
1. **Needs you** (largest tile): approval cards with thumbnail, platform, time, quality score and inline **Approve / Edit**; "View all".
2. **This week**: 7-day strip with post dots per day and today highlighted; click opens the calendar.
3. **Next up / publishing now**: the next 3 posts, a live step tracker for anything publishing.
4. **Top insight**: one plain-language finding with label and **Why?**
5. **Results (last 30 days)**: 3 KPI tiles with sparklines (reach, engagement rate, followers gained).
6. **Account health**: each connected account from the registry (connected / expiring in 5 days / needs reconnect).
7. **Quick actions**: New post, New campaign, Run research, Open Telegram.
Mobile order: Needs you (swipeable cards) → Next up → Insight → Health → Results.
Empty state (new workspace): checklist "finish setup". *Inspired by: KPI row + deltas (Peec); bento composition (Buffer).*

### 6. Business brain `/app/brand`
Page header + tabs **Profile · Brand kit · Products · Competitors**.
- **Profile**: form cards (about the business, audience, location, opening hours, website/WhatsApp) with a side note "How the AI uses this".
- **Brand kit**: logo uploader, colour swatches, tone picker (4 tone cards) with a live sample caption, caption languages (from the language registry, default per platform), banned words (tag input), standard hashtags, CTA phrases.
- **Products**: toolbar (search, category, stock filter, grid/table toggle, **Add product**, bulk photo upload) → product grid (photo, name, price, sizes, stock badge; out-of-stock cards dimmed with "never promoted") → edit drawer (photos, details, AI tags to confirm, colours, sizes, stock).
- **Competitors**: 3 competitor cards (handle, what they post, ESTIMATED labels), add competitor.
*Inspired by: record/list views with drawers (Attio); visual media library (Later).*

### 7. Research `/app/research`
Header ("Research · week 15", updated 2 h ago, **Run again**) → **top opportunity** hero card (label, topic ideas, **Add to plan**, **Why?**) → tabs **Overview · Trends · Competitors · Audience · Seasonal** → trend cards in a grid, each with a research label, source line, confidence note and **Use in plan** → competitor snapshot table (posting frequency, top formats, themes; ESTIMATED) → **seasonal events timeline** (from the market's holiday calendar, e.g. Earth Day, Mother’s Day) with suggested campaigns → suggested content mix donut. "Why?" opens a drawer with evidence and sources.
*Inspired by: prompt table with tag chips and side detail (Peec).*

### 8. Content calendar `/app/calendar`
Toolbar: date range, Today, **Week / Month / List** segmented control, platform filter chips (registry), campaign filter, status legend, **✦ Generate next week**.
- **Week**: 7 columns with time rows; post cards show thumbnail, platform icon(s), format, time and a status edge. **Drag to move**; while dragging, a best-time band glows on good hours, and dropping on a weak time shows a hint ("13:00 gets 40% less reach, move to 20:00?").
- **Month**: day cells with up to 3 mini thumbnails + "+2".
- **List**: grouped by day (default on mobile, with a horizontal day picker).
- Clicking a card opens a **side panel**: preview, status, quick actions (Edit in studio, Approve, Move, Duplicate, Delete).
- Empty week: "No posts planned" + Generate. Campaign slots carry a small campaign tag.
*Inspired by: week calendar with thumbnails (Buffer, Later); best-time overlay (Metricool).*

### 9. Campaigns `/app/campaigns`, `/app/campaigns/[id]`
- **List**: header + **New campaign**; cards with cover image, name, dates, goal, platform chips and a progress bar (slots published / planned); tabs Active / Draft / Finished.
- **New campaign** (drawer, 3 steps): theme + goal + dates → products picker (from the library) + platforms + extra instructions → AI proposes a sequence (AI-working state) → reorder/remove → **Create 10 posts**.
- **Detail**: header (name, dates, goal, status, edit) → **sequence stepper** (Teaser → Launch → Showcase → Reminder → Last chance) with each slot's post card and status → products used → mini results (reach, clicks) → posts list.
*Ours: no reference shows a campaign sequence; uses the stepper pattern.*

### 10. Post editor `/app/studio/[postId]`
Header: back, title, status badge, quality score, **Save**, **Send for approval** (primary). Under it: **version tabs per platform** (from the registry; one content item → many versions).
Desktop three columns:
- **Left, words**: caption variants A/B, caption editor with counter (limit from the manifest), language tabs per caption language, **AI rewrite chips** (Shorter · Add price · More professional · Translate · More emoji), hashtags, CTA, link field (disabled with a reason if the platform has no clickable links).
- **Centre, media**: image or carousel with product, **New image**, crop to manifest ratios, alt text; or "Open video studio".
- **Right, preview**: live platform preview in a phone frame, switchable feed/reel/story where the manifest allows; light/dark preview.
- **Bottom, ready to go**: quality gate checklist (price matches · product unchanged · ratio · length · banned words · tone) and schedule picker with suggested best time.
Mobile: stacked sections, preview in a toggle, sticky bottom bar (Save, Send for approval).
*Inspired by: composer with side preview (Buffer); AI post generator with variants (Predis).*

### 11. Video studio `/app/studio/[postId]/video`
Header (title, 15 s · 9:16, **Re-render**, **Use video**) → left: **storyboard** scene cards (time range, product photo, text overlay, transition) → centre: 9:16 player with play/scrub → right: inspector (template: Showcase / Lookbook / Slideshow / Tips; text overlays; music from a licensed list with preview; subtitles on/off; voice-over on/off) → bottom: timeline strip. Rendering shows a progress ring with steps and lets the owner leave the page. Mobile: player on top, scenes as a horizontal strip, inspector in a sheet.
*Inspired by: simple template-first video makers (Predis); timeline from common mobile editors, kept simple.*

### 12. Approvals inbox `/app/approvals`
Split view. Left list: filters (Waiting · Changes requested · Approved · All; platform chips), select-all + **Approve selected**, each row a post card with time and quality score. Right detail: large preview for each platform version, caption, quality results, **Approve · Edit · Reject · New image**; reject opens reason chips (wrong product, tone, image, timing, other), which teach the business brain. Bottom: **audit trail** ("Nadia approved via Telegram 12:03"). A banner shows when an item was handled on Telegram ("Approved on Telegram just now").
Mobile: one card per screen, big buttons, next/previous swipe. Empty state: "All caught up 🎉" with what's scheduled next.
*Inspired by: approval cards with inline approve/reject and comments (Buffer collaborate); inbox list + detail (Linear).*

### 13. Telegram simulator `/app/telegram`
Centre: a **phone frame with a chat** between the owner and the ContentBee bot (our own chat styling; Telegram behaviour, not its look): post preview with inline buttons (✅ Approve · ✏️ Edit · ❌ Reject · 🖼 New image · 🕒 Change time), the owner's free-text instruction ("make the caption shorter and add the price"), the bot's new version, publish confirmations, a daily report and a reconnect alert. The composer at the bottom accepts typed instructions; a quick-reply row offers sample messages.
Right panel: **"What happened in the app"**, a live event log; tapping a button updates the post state and the log, with a link to the post.
Header note: "This is a preview of what your Telegram bot sends." Link to Settings › Telegram to link the real bot.
*Functional reference: Telegram bot features (inline keyboards, message editing). Visual: ours.*

### 14. Automation `/app/automation`
Header with **Pause all** (menu: 1 hour, until tomorrow, until Monday, until I resume) → two big mode cards (Approval / Autopilot) → **per-platform table** from the registry (mode switch per platform; coming-soon rows disabled) → **Autopilot rules** cards: allowed formats, minimum quality score (slider), topics that always need approval (chips: price/discount claims, new products…), max posts a day (stepper), quiet hours (time range), report schedule (daily 21:00 on Telegram) → **"What this means"** live summary ("With these rules, 6 of next week's 10 posts would publish automatically").
*Inspired by: readable rule cards and "trust by default" framing (Attio workflows).*

### 15. Connected accounts `/app/accounts`
Header + short note "We use official APIs. We never ask for your password." → grid of **connect cards generated from the registry**: connected (avatar, name, type, health, token expiry, last post), expiring (ember banner + **Reconnect**), needs reconnect (danger), coming soon (muted, "Notify me") → selecting a card opens a **capabilities panel** (formats ✓/✕, caption limit, links, posting limit, account requirements with a "How to switch to a Professional account" guide) → connect flow modal (mock OAuth).
*Inspired by: channel connect lists (Buffer).*

### 16. Publishing queue `/app/queue`
Tabs **Upcoming · Publishing · Published · Failed** (with counts) + platform filter → list rows (time, thumbnail, title, platform, format, status, menu). A **publishing** row expands to the **step tracker** (Check account → Prepare → Upload → Processing → Publish → Confirm) with live progress. **Published** rows show the post link and first metrics. **Failed** rows show the reason in plain words, the attempt history (attempt 1 ✕ 401…), and **Retry** or **Reconnect**. Scenario controls can force each state.
*Inspired by: dense, calm lists with status (Linear); action list with status chips (Peec).*

### 17. Analytics & learning `/app/analytics`
Filter bar (30 days, platform chips, compare to previous) → **KPI row** (reach, engagement rate, link clicks, followers, posts) with deltas and sparklines → **engagement over time** chart with event markers (campaign start, holidays from the market calendar) → **by platform** cards → **by pillar / format** bars → **top posts** gallery → **best-time heatmap** (7 × 24, per platform) → **What the AI learned**: insight cards with label, evidence ("Styling reels: 2.1× your average over 6 posts") and **See plan changes** → **weekly report preview** (as sent on Telegram).
*Inspired by: chart cards with one-line captions (Attio reporting); delta chips, segmented D/W/M control and ranked tables (Peec); best-time heatmap (Metricool).*

### 18. Settings `/app/settings`
Left sub-nav: **Workspace · Team & roles · Telegram · Notifications · Language & region · Audit log · Danger zone**.
Team: members table (avatar, role select, Telegram linked ✓/link), **Invite** modal, roles matrix (Owner, Approver, Editor, Viewer). Telegram: link per member (QR + code). Notifications: matrix of events × channels (Telegram, email, in-app). Region & languages: country, time zone, currency, number/date format, week start, caption languages, interface language, and the **market packs** list (Global active; local packs coming soon). Audit log: filterable table.
*Inspired by: quiet settings layout with sub-nav (Linear).*

### 19. Billing `/app/billing`
Current plan card (Growth, renewal date, **Change plan**) → **usage meters** (posts, images, video credits, workspaces) with "resets in 12 days" → compact plan comparison → payment method card (mock) → invoices table (date, amount, status, download).
*Inspired by: usage-first billing pages (Attio/Linear pricing).*

### 20. Agency workspace switcher (in the shell)
Popover from the sidebar top: search, **All clients** summary row, list of client workspaces (logo, name, waiting approvals count, failed count, health dot), **+ New workspace**. Selecting **All clients** shows an overview panel (one row per client: approvals waiting, next post, failures, plan usage). The current workspace's name and colour show in the top bar so the agency never posts to the wrong client.
*Ours; switcher pattern common to Buffer/Attio/Linear.*

---

## 8. Mock data each page needs

The base scenario is in `mock-data.md` (Fashion Store, a boutique; demo region United States). F1 added the items marked **new** there.

| Page | Needs |
|---|---|
| Landing, Pricing | Plans in USD (monthly/yearly), credit examples, FAQ list, platform list from the registry, demo journey content (one Fashion Store post) |
| Login / Sign up | Demo user (Nadia), error cases |
| Onboarding | Draft workspace, tone samples (English/Spanish), 3 starter product photos with AI tags, mock OAuth Pages/accounts list, Telegram link code, the first generated week |
| Home | Approvals waiting (3), this week's slots, next posts, one publishing job, top insight, 30-day KPIs + sparklines, account health |
| Business brain | Profile, brand kit (logo, colours, tone, banned words, hashtags, CTAs), 12 products, 3 competitors |
| Research | 8 findings with labels + sources, top opportunity, competitor metrics, 2 seasonal events, content mix |
| Calendar | ~25 posts across states over 2 weeks, best-time scores per hour (for the drag hint), campaign tags |
| Campaigns | "Summer Collection" (10 slots) + 1 finished and 1 draft campaign, sequence template |
| Post editor | One content item with FB and IG versions, A/B captions in each caption language (EN + ES), media assets, quality checks, suggested times |
| Video | Video project (scenes, template list, licensed music list, render job states) |
| Approvals | Items waiting / changes requested / approved, reject reasons, audit events |
| Telegram | Message history (previews, inline buttons, taps, free-text instruction, report, reconnect alert) linked to post IDs |
| Automation | Rules object, per-platform modes, pause state, projected auto-publish count |
| Accounts | 2 connected accounts (IG expiring in 5 days), capabilities per manifest, mock OAuth flow |
| Queue | Jobs in each state with step progress, attempt history, failure reasons, published links |
| Analytics | 8 weeks of metrics per platform, top posts, best-time heatmap (7 × 24), insights with evidence, weekly report |
| Settings | Members + roles, Telegram link states, notification matrix, region settings, audit log |
| Billing | Plan, usage, payment method, 6 invoices |
| Agency | 3 more client workspaces with counts |

---

## 9. Plan for the F2 wireframes

**Fidelity**: mid-to-high fidelity HTML using the real tokens above (colour, type, spacing, radius), so the user judges the modern look, not grey boxes. Real Fashion Store data, light and dark, desktop and mobile for key pages, motion notes on each page.

**Files** (`design/wireframes/`)
- `index.html`: page index with thumbnails, grouped (Marketing · First run · Plan · Create · Approve · Publish · Learn · Account).
- `assets/wf.css` (tokens + components), `assets/wf.js` (switcher, theme, interactions, state toggles), `assets/mock.js` (shared Fashion Store data, one source for every page), `assets/img/` (placeholder product photos and avatars).
- `components.html`: the component sheet with all states (the visual check for `design-system.md`).
- One file per page: `01-landing.html` … `19-billing.html`, and the agency switcher shown inside the shell on every app page plus `20-agency.html` for the All-clients view.

**Shared toolbar** on every wireframe (hidden in screenshots): page dropdown, previous/next, light/dark, desktop/tablet/mobile width, state switch (default · empty · loading · error), **brand colour switcher** (honey default, 3 alternatives, custom picker; see §2), and "show motion notes".

**Order of work**
1. `design-system.md` + `components.html` (tokens and components first).
2. App shell + Home + Calendar + Post editor + Approvals + Telegram (the core weekly loop).
3. Onboarding, Research, Campaigns, Video, Automation, Accounts, Queue, Analytics.
4. Landing, Pricing, Login/Sign up.
5. Settings, Billing, Agency.
6. Screenshot every page at 1440 and 390 in the browser, fix, then hand over for review.

**Linking**: pages link to each other like the real app (a calendar card opens the editor, "Send for approval" goes to Approvals, a Telegram tap updates the approvals list through shared mock state in `localStorage`), so the user can click through the full journey.

---

## 10. Decisions at approval (2026-12-07)
The user approved the recommended options and said any of them can be changed later.
1. **Brand colour**: honey, **built as one editable token** (see §2 "The brand colour is editable").
2. **Display font**: Bricolage Grotesque for headlines (a market pack adds a matching face for its script). It is one token (`font-display`), so switching to a quieter Inter Display look later is a one-line change.
3. **Demo clock**: mock data uses a fixed "now" of **Monday 6 April 2026, 10:00 workspace time** (demo region: United States, Central Time). The real app will use the real clock.
4. **Landing social proof**: use-case cards ("Made for shops like yours") instead of testimonials or logos until real customers exist.
