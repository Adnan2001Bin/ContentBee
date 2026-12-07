# Sunny Side Up × Shopify demo store · motion and interaction

Probed 2026-12-07 at 1440 px: computed transitions/animations, a scroll-reveal probe (style before vs. after scrolling into view), a hover probe on visible controls, and the readable CSS. **Internal analysis only.**

## What stands out
- Scroll-scrubbed storytelling on fixed full-screen canvas layers with Lenis smooth scroll: the product rotates, the sky changes from evening to night while a clock counts the hours ("06:47 PM").
- Very expressive, but heavy (canvas image sequences) and partly hijacks the scroll.

## Libraries / platform detected
`lenis` · `canvases: 1` · `svgs: 11`

## Scroll reveals (1 elements changed after scrolling into view)

| Element | Text | Changed | Opacity | Transform | Transition / animation |
|---|---|---|---|---|---|
| p | 06:47PM | opacity | 0→1 | none → none | all |

## Hover (probed)

_none captured_

:hover rules in CSS (sample):

_none readable_

## Sticky / fixed elements

| Element | Position | top | Size | Background | Backdrop filter |
|---|---|---|---|---|---|
| div | fixed | 0px | 1425×800 | #000000 @0 | none |
| div | fixed | 0px | 1440×900 | #000000 @0 | none |
| div | fixed | 0px | 1440×900 | #000000 @0 | none |
| div | fixed | 0px | 20×20 | #000000 @0 | none |

## Transitions (property | duration | easing)

| Transition | Count |
|---|---|
| `all \| 0.3s \| cubic-bezier(0.45, 0.05, 0.55, 0.95)` | 10 |
| `transform, translate, scale, rotate \| 0.3s \| cubic-bezier(0.45, 0.05, 0.55, 0.95)` | 5 |
| `color, background-color, border-color, text-decoration-color \| 0.3s \| cubic-bezier(0.5, 1, 0.89, 1)` | 4 |
| `opacity \| 0.5s \| cubic-bezier(0.5, 1, 0.89, 1)` | 4 |
| `transform, translate, scale, rotate \| 0.5s \| cubic-bezier(0.5, 1, 0.89, 1)` | 4 |
| `transform, translate, scale, rotate \| 0.3s \| cubic-bezier(0, 0, 0.2, 1)` | 1 |

Easing curves:

| Easing | Count |
|---|---|
| `cubic-bezier(0.45, 0.05, 0.55, 0.95)` | 15 |
| `cubic-bezier(0.5, 1, 0.89, 1)` | 12 |
| `cubic-bezier(0, 0, 0.2, 1)` | 1 |

Durations:

| Duration | Count |
|---|---|
| `0.3s` | 20 |
| `0.5s` | 8 |

## CSS animations (name | duration | easing | iterations)

_none captured_

Keyframes defined:

_none readable_

## Recordings
- `raw/home-scroll-1440.webm`: scroll-through recording of the first page (local only, git-ignored)
