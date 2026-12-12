# ContentBee design system (F2)

The source of truth for tokens and components. The wireframes in `design/wireframes/` use exactly these values
(`assets/wf.css`); `design/wireframes/components.html` shows every token and component with its states.
F3 wires the same tokens into Tailwind + shadcn/ui.

Direction and reasons: [design-plan.md](design-plan.md) (approved 2026-12-07). Short version: a calm, capable
marketing teammate. Warm paper surfaces, one confident brand colour, bold display type, soft layered cards, and motion
that explains what happened.

---

## 1. Colour

### 1.1 Brand (one editable value)
The brand colour is **one token**, `brand-base`. Everything else is generated from it, so changing the brand later is a
one-line change (decision 2026-12-07).

| Token | Rule | Default (honey `#F5A300`) |
|---|---|---|
| `brand-50` | base mixed 92% with white | `#FFF8E6` |
| `brand-100` | 78% white | `#FFEDBF` |
| `brand-200` | 58% white | `#FFDD85` |
| `brand-300` | 36% white | `#FFC94A` |
| `brand-400` | 16% white | `#FFB71F` |
| `brand-500` | the base | `#F5A300` |
| `brand-600` | 15% black | `#D48A00` |
| `brand-700` | 33% black | `#A86A00` |
| `brand-800` | 52% black | `#7A4D00` |
| `brand-900` | 70% black | `#4D3000` |
| `brand-on` | ink `#1A1712` or white, whichever contrasts more with 500 | `#1A1712` |

The honey scale is hand-tuned (the values above); any other base uses the mixing rule.

Aliases used by components: `brand` (primary fill: 500 light / 400 dark), `brand-text` (brand-coloured small text:
800 light / 300 dark), `brand-tint` (50 light / 14% alpha dark), `brand-tint-2` (100 light / 22% alpha dark).

**Guard rails** (the wireframe toolbar warns about these; the F3 settings screen must too):
- `brand-on` on `brand-500` must reach 4.5:1.
- The hue must stay more than 9° from the status hues (danger 0°, ember 26°, leaf 146°, sky 213°, AI violet 252°),
  so a brand button is never mistaken for a status.
- Pages never contain a brand hex. They use `brand-*` tokens only.

### 1.2 Neutrals
| Token | Light | Dark ("night hive") | Use |
|---|---|---|---|
| `paper` | `#FBF9F4` | `#0E0D0B` | page background |
| `surface` | `#FFFFFF` | `#171511` | cards |
| `raised` | `#FFFFFF` | `#1F1C17` | popovers, menus |
| `sunken` | `#F4F1EA` | `#12110E` | wells, KPI tiles, inputs in wells |
| `line` | `#E9E4D8` | `#2B2720` | borders, dividers |
| `line-strong` | `#D9D2C2` | `#3A352C` | input borders, ghost buttons |
| `ink` | `#1A1712` | `#F4F1EA` | main text |
| `ink-2` | `#4A4539` | `#CFC8B8` | secondary text |
| `muted` | `#6F695B` | `#A39C8C` | helper text (4.5:1 on paper) |
| `faint` | `#A59F90` | `#6E685C` | placeholders, disabled |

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

**Dawn gradient**: `brand-300 → #FF8A5B → #8B6CFF`, only for the landing hero glow, the AI progress and the final CTA band.
Never behind body text.

### 1.4 Post lifecycle colours
| Status | Label | Colour |
|---|---|---|
| idea | Idea | slate |
| draft | Draft | faint grey |
| review | In review (or "Changes requested" in ember) | **brand** |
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
| `glow` | `0 0 0 4px brand/22%, 0 8px 24px -6px brand/45%` | same |

Dark mode separates layers with lighter surfaces and an inset 1 px highlight (`rgb(255 255 255/.06)`), not shadows.
Focus is always the `glow` ring.

## 5. Icons and images
- Lucide icons, 1.75 px stroke, 16/18/20/24 px. Icons always sit next to a text label, except standard icon buttons (which have an `aria-label`).
- Platform icons come from the platform registry (icon + colour from the manifest). Coming-soon platforms are greyed.
- Product images are the shop's own photos. The AI never alters the product; the quality gate checks it.
  Wireframes use generated placeholder garments, never real photos.
- Brand motif: the hexagon (logo mark, loaders, empty-state art, faint honeycomb texture). No mascot.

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

Signature motions: honey shimmer skeletons (1.6 s); hexagon "AI working" loader; publishing tracker with a pulsing active
step; count-up numbers and drawn sparklines (900 ms, once); approve = row slides out + count ticks down + toast;
drag = lift and tilt + best-time glow on the grid. Every page has motion notes: off by default; toolbar ◆ Motion shows them as small ◆ pins, and hovering or tapping a pin opens the note.
`prefers-reduced-motion` turns all of it into instant state changes.

---

## 7. Components and states
`[]` = states that must be designed and built. All interactive components also have hover, focus (glow ring) and disabled.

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
| Skeleton | per component shape, honey shimmer |
| AI working | hexagon loader + steps [done, active, waiting] |

### Marketing
Sticky glass nav, announcement pill, hero product composition (calendar window + phone + floating preview), platform strip
(from the registry), problem→solution chips, pinned scroll story, bento feature tiles, Telegram demo, Approval/Autopilot toggle,
journey strip, use-case cards (instead of testimonials), pricing cards + monthly/yearly toggle, comparison table,
FAQ accordion, dawn CTA band, footer.

---

## 8. Rules for every page
1. Brand colour only through `brand-*` tokens. It must work with any base colour and in dark mode.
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
- Type styles are utilities: `type-display-xl`, `type-display-l`, `type-h2`, `type-h3`, `type-page-title`, `type-section-title`, `type-card-title`, `type-lead`, `type-body`, `type-small`, `type-micro`, `type-eyebrow`, `type-kpi`; plus `skel` (honey shimmer), `publishing-stripe` and `hex-clip`.
- Breakpoints: `sm` 640, `md` 761 (sidebar appears; phone bottom bar below), `lg` 1100 (full sidebar; icons only below), `xl` 1280, `2xl` 1440.
- The brand scale is computed in `apps/web/src/lib/brand.ts` (same rules and guard rails as §1.1). A small inline script in `<head>` applies a saved brand colour before the first paint; the scenario panel and later Settings change it with `applyBrand()`.
- Fonts: `next/font/google` loads Bricolage Grotesque (`--font-bricolage`) and Inter (`--font-inter`); market packs append script fonts to the stacks.
- Dark mode: `next-themes` sets the `.dark` class on `<html>`.
