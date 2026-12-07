# Predis.ai · motion and interaction

Probed 2026-12-07 at 1440 px: computed transitions/animations, a scroll-reveal probe (style before vs. after scrolling into view), a hover probe on visible controls, and the readable CSS. **Internal analysis only.**

## What stands out
- Almost no motion beyond a 60s logo/creator marquee and autoplaying video tiles (21 videos on the home page). Sticky header.
- Shows that a *content* product can let the generated content itself provide the movement (video tiles), instead of UI animation.

## Libraries / platform detected
`videos: 21` · `svgs: 13`

## Scroll reveals (0 elements changed after scrolling into view)

_none captured_

## Hover (probed)

| Control | Change | Transition |
|---|---|---|
| Use Cases | bg: rgba(0, 0, 0, 0) → rgb(232, 240, 255); color: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8); border: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8) | color 0.15s ease-in-out, background-color 0.15s ease-in-out, border-color 0.15s  |
| Solutions | bg: rgba(0, 0, 0, 0) → rgb(232, 240, 255); color: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8); border: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8) | color 0.15s ease-in-out, background-color 0.15s ease-in-out, border-color 0.15s  |
| Features | bg: rgba(0, 0, 0, 0) → rgb(232, 240, 255); color: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8); border: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8) | color 0.15s ease-in-out, background-color 0.15s ease-in-out, border-color 0.15s  |
| API | bg: rgba(0, 0, 0, 0) → rgb(232, 240, 255); color: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8); border: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8) | color 0.15s ease-in-out, background-color 0.15s ease-in-out, border-color 0.15s  |
| Pricing | bg: rgba(0, 0, 0, 0) → rgb(232, 240, 255); color: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8); border: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8) | color 0.15s ease-in-out, background-color 0.15s ease-in-out, border-color 0.15s  |
| Demo | bg: rgba(0, 0, 0, 0) → rgb(232, 240, 255); color: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8); border: rgba(0, 0, 0, 0.65) → rgba(0, 0, 0, 0.8) | color 0.15s ease-in-out, background-color 0.15s ease-in-out, border-color 0.15s  |
| Login | color: rgb(26, 106, 255) → rgb(21, 85, 204); border: rgb(26, 106, 255) → rgb(21, 85, 204) | all |

:hover rules in CSS (sample):

- `.model-banner:hover, .model-banner:focus { color: rgb(255, 255, 255); text-decoration: none; }`
- `.model-banner:hover .cta { text-decoration: underline; }`
- `.bf-strip:hover, .bf-strip:focus { color: rgb(255, 255, 255); text-decoration: none; }`
- `.bf-strip:hover .bf-cta svg, .bf-strip:focus-visible .bf-cta svg { transform: translateX(3px); }`
- `.bf-strip:hover .bf-cta span { text-decoration: underline; text-underline-offset: 3px; }`
- `a:hover { --bs-link-color-rgb: var(--bs-link-hover-color-rgb); }`
- `a:not([href]):not([class]), a:not([href]):not([class]):hover { color: inherit; text-decoration: none; }`
- `.form-control:hover:not(:disabled):not([readonly])::file-selector-button { background-color: var(--bs-secondary-bg); }`
- `.btn:hover { color: var(--bs-btn-hover-color); background-color: var(--bs-btn-hover-bg); border-color: var(--bs-btn-hover-border-color); }`
- `.dropdown-item:hover, .dropdown-item:focus { color: var(--bs-dropdown-link-hover-color); background-color: var(--bs-dropdown-link-hover-bg); }`
- `.nav-link:hover, .nav-link:focus { color: var(--bs-nav-link-hover-color); }`
- `.navbar-brand:hover, .navbar-brand:focus { color: var(--bs-navbar-brand-hover-color); }`
- `.navbar-toggler:hover { text-decoration: none; }`
- `.btn-gradient:hover { filter: saturate(0.7); color: var(--bs-white); }`
- `.btn-primary-light:hover, .btn-primary-light:focus, .btn-primary-light:active { color: rgb(26, 106, 255) !important; background: rgb(205, 224, 255) !important; }`

## Sticky / fixed elements

| Element | Position | top | Size | Background | Backdrop filter |
|---|---|---|---|---|---|
| header | sticky | 0px | 1440×98 | #ffffff | none |
| div | sticky | 96px | 453×172 | #000000 @0 | none |

## Transitions (property | duration | easing)

| Transition | Count |
|---|---|
| `padding-top, background \| 0.3s, 0.3s \| ease, ease` | 20 |
| `margin-top \| 0.3s \| ease` | 20 |
| `background, color, opacity, transform \| 0.2s, 0.2s, 0.25s, 0.25s \| ease, ease, ease, ease` | 20 |
| `color, background-color, border-color, box-shadow \| 0.15s, 0.15s, 0.15s, 0.15s \| ease-in-out, ease-in-out, ease-in-out, ease-in-out` | 19 |
| `transform, box-shadow \| 0.25s, 0.25s \| ease, ease` | 8 |
| `color, background-color, border-color \| 0.15s, 0.15s, 0.15s \| ease-in-out, ease-in-out, ease-in-out` | 6 |
| `transform \| 0.5s \| ease` | 5 |
| `transform \| 0.25s \| ease` | 5 |
| `width, background \| 0.25s, 0.25s \| ease, ease` | 4 |
| `background-color \| 0.15s \| ease` | 4 |
| `opacity, box-shadow, background \| 0.2s, 0.2s, 0.2s \| ease, ease, ease` | 2 |
| `background, color, box-shadow \| 0.15s, 0.15s, 0.15s \| ease, ease, ease` | 2 |
| `transform \| 0.2s \| ease` | 1 |
| `opacity \| 0.2s \| ease` | 1 |
| `opacity \| 0.15s \| linear` | 1 |
| `transform \| 0.6s \| ease-in-out` | 1 |

Easing curves:

| Easing | Count |
|---|---|
| `ease` | 192 |
| `ease-in-out` | 95 |
| `linear` | 1 |

Durations:

| Duration | Count |
|---|---|
| `0.15s` | 105 |
| `0.25s` | 69 |
| `0.3s` | 60 |
| `0.2s` | 48 |
| `0.5s` | 5 |
| `0.6s` | 1 |

## CSS animations (name | duration | easing | iterations)

| Animation | Count |
|---|---|
| `scroll \| 60s \| linear \| infinite` | 1 |

Keyframes defined:

- `highlight: 0%{background-position: -200% -200%;} 50%{background-position: 200% 200%;} 100%{background-position: -200% -200%;}`
- `scroll: 100%{transform: translate(calc(-50% - 0.5rem));}`
- `scroll: 100%{transform: translate(calc(-50% - 0.5rem));}`
- `highlight: 0%{background-position: -200% -200%;} 50%{background-position: 200% 200%;} 100%{background-position: -200% -200%;}`
- `csFade: 0%{opacity: 0;} 100%{opacity: 1;}`
- `csPop: 0%{opacity: 0; transform: scale(0.96);} 100%{opacity: 1; transform: scale(1);}`
- `work-scroll: 0%{transform: translate3d(0px, 0px, 0px);} 100%{transform: translate3d(var(--work-shift,-50%),0,0);}`

## Recordings
- `raw/home-scroll-1440.webm`: scroll-through recording of the first page (local only, git-ignored)

## Other page: post-generator
Reveals: 0 · libs: videos, svgs · top transitions: `color, background-color, border-color, box-shadow | 0.15s, 0.15s, 0.15s, 0.15s | ease-in-out, ease-in-out, ease-in-out, ease-in-out`; `transform, box-shadow | 0.25s, 0.25s | ease, ease`; `color, background-color, border-color | 0.15s, 0.15s, 0.15s | ease-in-out, ease-in-out, ease-in-out`

## Other page: ecommerce
Reveals: 0 · libs: svgs · top transitions: `color, background-color, border-color, box-shadow | 0.15s, 0.15s, 0.15s, 0.15s | ease-in-out, ease-in-out, ease-in-out, ease-in-out`; `color, background-color, border-color | 0.15s, 0.15s, 0.15s | ease-in-out, ease-in-out, ease-in-out`; `transform | 0.6s | ease-in-out`

## Other page: approval-flow
Reveals: 0 · libs: svgs · top transitions: `color, background-color, border-color, box-shadow | 0.15s, 0.15s, 0.15s, 0.15s | ease-in-out, ease-in-out, ease-in-out, ease-in-out`; `color, background-color, border-color | 0.15s, 0.15s, 0.15s | ease-in-out, ease-in-out, ease-in-out`
