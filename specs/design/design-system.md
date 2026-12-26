# TrendBerry design system (F2, colours and logo from BR1)

The source of truth for tokens and components, as the web app has them (`apps/web/src/app/globals.css`; every one of
them is on the page `/dev/components`). The wireframes in `design/wireframes/` are the history of F2: they still have
the product's first name and its honey colours.

Direction and reasons: [design-plan.md](design-plan.md) (approved 2026-12-07; its colours were replaced by BR1). Short
version: a calm, capable marketing teammate. Light sea-mist surfaces, one confident brand colour, one warm accent, bold
display type, soft layered cards, and motion that explains what happened.

---

## 0. Brand and logo (BR1, 2026-12-26)

**One config.** Everything customers read or see as "us" is in `packages/shared/src/brand.ts` (`BRAND`): the name, the
tagline "Plan • Create • Grow", the line "your AI social media assistant", the domain, the email sender and support
address, the extension's name, the letters in front of short codes (`TB-…`), the brand colours and the logo files. The web
app, the emails, Telegram, the extension, the reports and the AI prompts read it. **To rename the product**: change this
file, the logo files, the extension's `README.md`, `STORE.md` and `PRIVACY.md`, the link preview's `opengraph-image.alt.txt`, and the
colours in `globals.css` and `lib/brand.ts` (the two tests below say what was forgotten).
Two tests guard it: `apps/web/src/__tests__/brand-guard.test.ts` (the old name in no text for a customer, the new one
written only in the config) and `apps/web/src/lib/__tests__/theme.test.ts` (tokens = config, contrast). `e2e/qa.spec.ts` checks
every page in both themes.

**Not renamed** (nobody outside reads them): the `@contentbee/*` packages, the database and its roles, env and Docker names,
cookies, storage keys, request headers.

**Logo files** (from the owner's `ref/trendberry-logo/`, which stays untracked):

| File | What | Used for |
|---|---|---|
| `apps/web/public/brand/wordmark.svg`, `-dark` | the mark and the name | page headers (34 px high; 28 in the admin area, 40 in the footer) |
| `…/mark.svg`, `-dark` | the mark alone | phone header of the setup, small places |
| `…/logo.svg`, `-dark`, `logo-email.png` | the full logo with the tagline | emails, print. The tagline needs 110 px of height to be read, so pages write it as text |
| `…/app-icon.svg`, `app-icon-192/512.png`, `app-icon-maskable-512.png` | the white mark on a teal tile | installed app (`manifest.ts`), the bot's picture in the previews |
| `apps/web/src/app/{favicon.ico,icon.svg,apple-icon.png,opengraph-image.png}` | simplified mark, app icon, link preview | browser tabs, phones, shared links |
| `apps/extension/assets/icon.svg` | the simplified mark (fewer, larger berries) | extension icons 16–128 px |

`-dark` files are for dark backgrounds. In the app use `<Logo />` (`components/ui/misc.tsx`): it picks the right file. Keep
free space of at least a berry's width around the logo; never recolour, tilt or stretch it.

---

## 1. Colour

### 1.1 Brand (one editable value)
The brand colour is **one token**, `brand-base`. Everything else is generated from it, so changing the brand later is a
one-line change (decision 2026-12-07).

| Token | Rule | Default ("Harbour Teal", `#0E6B6B`) |
|---|---|---|
| `brand-50` | base mixed 92% with white | `#E9F4F3` |
| `brand-100` | 78% white | `#D3EAE7` |
| `brand-200` | 58% white | `#A5D8D2` |
| `brand-300` | 36% white | `#5CC2B8` (the primary on dark pages) |
| `brand-400` | 16% white | `#17A3A0` (the logo's second leaf) |
| `brand-500` | the base | `#0E6B6B` |
| `brand-600` | 15% black | `#0B5757` |
| `brand-700` | 33% black | `#094646` |
| `brand-800` | 52% black | `#073636` |
| `brand-900` | 70% black | `#052626` |

The teal scale is hand-tuned (the values above); any other base uses the mixing rule.

Teal is dark, so **a light page fills with step 500 and a dark page with step 300**. Components never pick a numbered step
for something that shows on both; they use these names:

| Name | Light | Dark | Used for |
|---|---|---|---|
| `brand` | 500 | 300 | primary buttons, switches, counts, progress, first chart colour |
| `brand-on` | ink `#142629` or white, whichever reads better on 500 (white, 6.3:1) | the same on 300 (ink, 7.4:1) | text on `brand` |
| `brand-hover` | 600 | 200 | a primary button under the pointer |
| `brand-strong` | 600 | 300 | borders of a chosen item, icons, chart marks |
| `brand-text` | the lightest of 600–800 that reaches 4.5:1 on `brand-100` (600) | 300 | links, small brand-coloured text |
| `brand-tint`, `brand-tint-2` | 50, 100 | 12%, 18% of 300 | chosen rows, soft badges |

**The accent** is `spark`, the orange arrow of the logo: `#F29E4C`, tint `#FDF0E2` (dark: 16%), text on the tint `spark-ink`
`#8A4708` (dark `#F7B97C`). It means **"waiting for you"** (the In review status) and marks single highlights. Text on solid
orange is always ink, never white (white reaches only 2.1:1), and orange is never a button colour.

**Guard rails** (the scenario panel warns about these):
- `brand-on` must reach 4.5:1 on the fill.
- The hue must stay more than 9° from the status hues (danger 0°, ember 26°, leaf 146°, sky 213°, AI violet 252°),
  so a brand button is never mistaken for a status.
- Pages never contain a brand hex. They use `brand-*` and `spark-*` tokens only.

### 1.2 Neutrals
| Token | Light | Dark ("harbour at night") | Use |
|---|---|---|---|
| `paper` | `#F4F9F8` | `#0D191B` | page background |
| `surface` | `#FFFFFF` | `#142427` | cards |
| `raised` | `#FFFFFF` | `#1B2F32` | popovers, menus |
| `sunken` | `#E9F1F0` | `#101F21` | wells, KPI tiles, inputs in wells |
| `line` | `#DAE6E4` | `#22373A` | borders, dividers |
| `line-strong` | `#BFD0CD` | `#34504F` | input borders, ghost buttons |
| `ink` | `#142629` | `#E4F0EE` | main text |
| `ink-2` | `#3A4D50` | `#BDCFCC` | secondary text |
| `muted` | `#566A6C` | `#9BB0AD` | helper text (at least 4.5:1 on paper, surface and sunken) |
| `faint` | `#92A3A3` | `#5E7572` | icons and borders of disabled things |
| `ink-fixed` | `#142629` | `#142629` | words on something that is light in both themes (the dawn bands) |

### 1.3 Meaning
| Token | Solid | Tint (light) | Used for |
|---|---|---|---|
| `ok` (leaf) | `#1F9D57` | `#E3F5EA` | published, connected, pass |
| `info` (sky) | `#2F7FE0` | `#E6F0FD` | scheduled, publishing, info |
| `warn` (ember) | `#E36B00` | `#FFF0E0` | expiring, needs reconnect, warning |
| `danger` | `#D93D3D` | `#FCE8E8` | failed, delete, fail |
| `ai` (violet) | `#7C5CFA` | `#F1EDFF` | AI suggestions, Autopilot, event markers |
| `teal` | `#0F9B8E` | `#E0F5F2` | approved |
| `slate` | `#64748B` | `#EEF1F5` | ideas |

Each has an `-ink` text colour for use on its tint (for example `ok-ink #146B3B`). In dark mode tints become 16–22% alpha
of the solid colour, and `-ink` colours get lighter.

**Dawn gradient**: teal water, a pale sky and an orange sun (`brand-300 → #F6E3C3 → spark`), only for the landing hero glow, the
AI progress and the final CTA band. Text on it is `ink-fixed` (readable on all of it) and short: never body text.

### 1.4 Post lifecycle colours
| Status | Label | Colour |
|---|---|---|
| idea | Idea | slate |
| draft | Draft | faint grey |
| review | In review (or "Changes requested" in ember) | **spark** (orange: a person has to act) |
| approved | Approved | teal |
| scheduled | Scheduled | sky |
| publishing | Publishing | sky + moving stripes |
| published | Published | leaf |
| failed | Failed | danger |
| reconnect | Needs reconnect | ember |

The colour shows as a 3 px left edge on post cards and as a dot badge.

### 1.5 Research labels
| Label | Colour | Icon | Meaning |
|---|---|---|---|
| VERIFIED | leaf | badge-check | measured from the user's own data or a named public source |
| ESTIMATED | sky | gauge | sampled or modelled; shows the sample |
| AI SUGGESTION | violet | sparkles | an idea to try; never presented as fact |

---

## 2. Typography
| Token | Font | Size / line | Weight | Letter-spacing |
|---|---|---|---|---|
| `display-xl` | Bricolage Grotesque | 72/76 (mobile 44/48) | 700 | −3% |
| `display-l` | Bricolage Grotesque | 56/60 (mobile 36/40) | 700 | −2.5% |
| `h2` | Bricolage Grotesque | 44/48 (mobile 30/34) | 650 | −2% |
| `h3` | Bricolage Grotesque | 28/34 (mobile 22/28) | 600 | −1% |
| `page-title` | Bricolage Grotesque | 28/34 (mobile 24/30) | 650 | −1.5% |
| `section-title` | Inter | 18/26 | 600 | 0 |
| `card-title` | Inter | 15/22 | 600 | 0 |
| `lead` | Inter | 20/30 | 400 | 0 |
| `body` | Inter | 15/1.5 | 400 | 0 |
| `small` | Inter | 13/18 | 400–600 | 0 |
| `micro` | Inter | 12/16 | 400–600 | 0 |
| `eyebrow` | Inter | 12/16, uppercase | 600 | +6% |
| `kpi` | Inter | 32/36, tabular | 600 | −2% |

- `font-display` is one token. Switching to a quieter look later (for example Inter Display) is a one-line change.
- **Other scripts** come from market packs (see `specs/product/markets.md`): the pack appends its fonts to the stacks.
  Scripts that need more height use `.script-tall` (line height 1.7, letter-spacing 0); scripts without case use `.eyebrow.no-case` (tinted pill). Right-to-left packs use logical CSS properties.
- Numbers in tables, KPIs and times are tabular. Prices are formatted with `Intl.NumberFormat` from the workspace region (currency, locale); never a hard-coded symbol.

## 3. Spacing and layout
- 4 px base: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64.
- App: sidebar 248 px (72 px collapsed under 1100 px; hidden under 760 px), top bar 60 px (56 on mobile), page padding 28/32 px
  (18/16 on mobile), max content width 1320 px (1440 for calendar and approvals).
- Mobile: bottom tab bar 68 px (Home · Calendar · **Create** · Approvals · More).
- Marketing container 1200 px.
- Bento grid: 12 columns, 16 px gap; tiles span 3/4/5/6/7/8/12. Under 1100 px small tiles go to 6, wide tiles to 12; under 760 px everything is 12.
- Breakpoints: 640, 760 (mobile layout), 1024/1100 (compact sidebar), 1280, 1440.

## 4. Radius and shadow
| Radius | px | Used for |
|---|---|---|
| `xs` | 6 | tags, research labels |
| `sm` | 8 | inputs, small buttons, menu items |
| `md` | 12 | buttons, post cards, wells |
| `lg` | 16 | cards |
| `xl` | 24 | modals, sheets, hero cards |
| `2xl` | 32 | marketing hero blocks |
| `full` | 999 | chips, badges, avatars |

| Shadow | Light | Dark |
|---|---|---|
| `xs` | `0 1px 2px rgb(26 23 18/.06)` | none |
| `sm` | `0 1px 2px …/.05, 0 2px 6px -1px …/.06` | none + 1 px top highlight |
| `md` | `0 2px 4px …/.04, 0 12px 24px -6px …/.10` | `0 12px 32px -8px rgb(0 0 0/.6)` |
| `lg` | `0 4px 8px …/.04, 0 32px 64px -16px …/.18` | `0 32px 80px -16px rgb(0 0 0/.7)` |
| `glow` | `0 0 0 4px brand/22%, 0 8px 24px -6px brand/45%` (the thing to press now, a chosen plan) | same |
| `focus` | `0 0 0 2px paper, 0 0 0 4px brand` | same |

Dark mode separates layers with lighter surfaces and an inset 1 px highlight (`rgb(255 255 255/.06)`), not shadows.
Keyboard focus is always the `focus` ring: solid, with a gap, at least 3:1 on every surface in both themes.

## 5. Icons and images
- Lucide icons, 1.75 px stroke, 16/18/20/24 px. Icons always sit next to a text label, except standard icon buttons (which have an `aria-label`).
- Platform icons come from the platform registry (icon + colour from the manifest). Coming-soon platforms are greyed.
- Product images are the shop's own photos. The AI never alters the product; the quality gate checks it.
  Wireframes use generated placeholder garments, never real photos.
- Brand motif: the berry, round dots in rows (`berry-bg`: a faint texture; `BerryLoader`: six berries that pop one after the
  other, the last one orange; `BerryArt`: the drawing in empty states). No mascot. The first version's hexagons are gone.

## 6. Motion
| Token | Duration | Easing | Used for |
|---|---|---|---|
| `instant` | 80 ms | standard | press (scale .98), toggles |
| `fast` | 140 ms | standard | hover colour, chips |
| `base` | 200 ms | standard | menus, tabs, page enter (fade + 6 px) |
| `slow` | 320 ms | enter | drawers, toasts, hints |
| `slower` | 480 ms | enter | scroll reveals (fade + 16 px + blur 6 px, 60 ms stagger) |
| `hero` | 700 ms | enter | hero, chart draw, meters |

Easings: standard `cubic-bezier(0.2,0,0,1)`, enter `cubic-bezier(0.22,1,0.36,1)`, exit `cubic-bezier(0.4,0,1,1)`
(exits are ~30% faster than enters), spring `cubic-bezier(.34,1.4,.64,1)` (switch thumb, drop settle).

Signature motions: shimmer skeletons (1.6 s); the berry "AI working" loader; publishing tracker with a pulsing active
step; count-up numbers and drawn sparklines (900 ms, once); approve = row slides out + count ticks down + toast;
drag = lift and tilt + best-time glow on the grid. Every page has motion notes: off by default; toolbar ◆ Motion shows them as small ◆ pins, and hovering or tapping a pin opens the note.
`prefers-reduced-motion` turns all of it into instant state changes.

---

## 7. Components and states
`[]` = states that must be designed and built. All interactive components also have hover, focus (the focus ring) and disabled.

### Shell and navigation
| Component | Notes | States |
|---|---|---|
| App shell | sidebar groups Home · Plan · Create · Approve · Publish · Learn, footer Business brain · Settings · Billing · user | [expanded, collapsed (72 px), mobile (hidden + bottom bar + "More" sheet)] |
| Workspace switcher | popover: search, **All clients** row, clients with waiting/failed counts and health dot, New workspace | [single business, agency] |
| Top bar | search (Ctrl K), mode chip, Create, notifications, language, theme; on mobile: menu, client badge, mode chip | – |
| Mode chip | per-platform mode list + pause menu | [approval/autopilot, paused] |
| Bottom tab bar | 5 items, centre Create button with glow, count on Approvals | [active] |
| Tabs, segmented control | brand underline / raised thumb | [default, active, with count]. A segmented control that changes a value (not a panel) is a radio group (`Segmented`); arrow keys move the choice. |
| Notifications popover | icon tone per event | [unread, read, empty] |

### Content
| Component | States |
|---|---|
| Post card (default, compact, approval row) | [default, hover, selected, dragging, disabled, every lifecycle status] |
| Platform icon, chip, filter | [enabled, selected, coming soon] |
| Platform preview frame (feed, reel, story) | [image, carousel 1/n, video, text-only, loading] |
| Caption editor | [counter ok, near limit, over limit, AI rewriting shimmer, one tab per caption language, + Add language] |
| AI rewrite chip | [default, working, applied] |
| Quality gate (score ring + checklist) | [pass ≥90, warn 80–89, fail <80; item pass/warn/fail with note] |
| Status badge | 9 lifecycle statuses + "Changes requested" |
| Research label | VERIFIED, ESTIMATED, AI SUGGESTION |
| Product card / row | [in stock, low stock, out of stock (dimmed, "never promoted")] |
| Campaign card, sequence stepper | [draft, active, finished; slot status] |
| Trend / insight card | [with "Why?" drawer, "Use in plan" applied] |
| Chat bubbles (bot, preview card, inline keyboard, user, system, typing) | [button idle, busy, done] |
| Publishing tracker (6 steps) | [waiting, active, done, failed, retrying] |
| Video: scene card, 9:16 player, timeline, music row, render progress | [playing, paused, rendering, failed] |

### Data
| Component | States |
|---|---|
| KPI tile (number, delta, sparkline) | [default, loading, empty] |
| Line/area chart with event markers, bars, donut, best-time heatmap | [default, loading, empty, hover tooltip] |
| Table | [default, hover row, selected rows + bulk bar, empty] |
| Usage meter | [normal, near limit (ember), full (danger)] |

### Forms and feedback
| Component | States |
|---|---|
| Button: primary, ink, ghost, quiet, danger, danger-ghost, icon; sm/md/lg/xl | [default, hover, focus, pressed, loading, disabled] |
| Input, textarea, select, search, tag input | [default, focus, error with message, disabled with reason] |
| Switch, checkbox, radio card, slider, stepper, time range | [on, off, disabled] |
| Drop zone / uploader | [idle, drag over, uploading, done, error] |
| Alert (info, ok, warn, danger, brand) | with optional action |
| Toast | [success, info, undo action] |
| Modal, drawer (bottom sheet on mobile), popover, tooltip | [open, closing] |
| Empty state | picture + one sentence + one action |
| Error state | icon + what happened + what's safe + retry |
| Skeleton | per component shape, soft shimmer |
| AI working | berry loader + steps [done, active, waiting] |

### Marketing
Sticky glass nav, announcement pill, hero product composition (calendar window + phone + floating preview), platform strip
(from the registry), problem→solution chips, pinned scroll story, bento feature tiles, Telegram demo, Approval/Autopilot toggle,
journey strip, use-case cards (instead of testimonials), pricing cards + monthly/yearly toggle, comparison table,
FAQ accordion, dawn CTA band, footer.

---

## 8. Rules for every page
1. Brand colour only through `brand-*` tokens (and the accent through `spark-*`). It must work with any base colour and in dark mode.
2. Platform names, icons, limits and formats come from the platform registry; never hard-coded.
3. One primary (brand) button per view.
4. Every page designs default, empty, loading and error states.
5. Every number that matters has a caption that says what it means in plain words.
6. Text in any caption language fits: buttons and chips grow or wrap (other languages can be 15–30% longer than English).
7. Touch targets at least 40 px (48 px for the main mobile actions).
8. Text contrast at least 4.5:1 (3:1 for large display type and icons). The `faint` colour is for icons and borders only, never for text (axe flags it).

---

## 9. In code (F3)
- All tokens live in `apps/web/src/app/globals.css` (Tailwind v4, CSS-first). Raw tokens are CSS variables on `:root` and `.dark`; `@theme inline` maps them to Tailwind names, so components use classes like `bg-brand`, `text-brand-on`, `bg-surface`, `border-line`, `text-ink-2`, `bg-ok-tint text-ok-ink`, `rounded-lg`, `shadow-md`, `ease-spring`.
- The design-system "muted" text colour is the CSS variable `--muted-text` (Tailwind `text-muted-foreground`), because shadcn uses `--muted` for a background.
- shadcn variables (`--primary`, `--background`, `--ring`, ...) point at the tokens, so generated components follow the theme.
- Type styles are utilities: `type-display-xl`, `type-display-l`, `type-h2`, `type-h3`, `type-page-title`, `type-section-title`, `type-card-title`, `type-lead`, `type-body`, `type-small`, `type-micro`, `type-eyebrow`, `type-kpi`; plus `skel` (shimmer), `publishing-stripe` and `berry-bg`.
- Breakpoints: `sm` 640, `md` 761 (sidebar appears; phone bottom bar below), `lg` 1100 (full sidebar; icons only below), `xl` 1280, `2xl` 1440.
- The brand scale is computed in `apps/web/src/lib/brand.ts` (same rules and guard rails as §1.1). A small inline script in `<head>` applies a saved brand colour before the first paint; the scenario panel and later Settings change it with `applyBrand()`.
- Fonts: `next/font/google` loads Bricolage Grotesque (`--font-bricolage`) and Inter (`--font-inter`); market packs append script fonts to the stacks.
- Dark mode: `next-themes` sets the `.dark` class on `<html>`.
