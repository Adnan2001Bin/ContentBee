# Buffer · motion and interaction

Probed 2026-12-07 at 1440 px: computed transitions/animations, a scroll-reveal probe (style before vs. after scrolling into view), a hover probe on visible controls, and the readable CSS. **Internal analysis only.**

## What stands out
- Restrained: a 45s linear infinite logo marquee, a slow "spark" spin in the AI section and fade-up (0.5s, `cubic-bezier(0.22,1,0.36,1)`) entrances.
- Hover: colour shifts at 0.15–0.2s; no big transforms. Motion never competes with the product screenshots.

## Libraries / platform detected
`next` · `svgs: 98`

## Scroll reveals (0 elements changed after scrolling into view)

_none captured_

## Hover (probed)

| Control | Change | Transition |
|---|---|---|
| Features | bg: rgba(0, 0, 0, 0) → rgb(228, 227, 221) | outline-color 0.15s ease-out, background-color 0.15s ease-out |
| Integrations | bg: rgba(0, 0, 0, 0) → rgb(228, 227, 221) | outline-color 0.15s ease-out, background-color 0.15s ease-out |
| Resources | bg: rgba(0, 0, 0, 0) → rgb(228, 227, 221) | outline-color 0.15s ease-out, background-color 0.15s ease-out |
| Pricing | bg: rgba(0, 0, 0, 0) → rgb(241, 241, 234) | outline-color 0.15s ease-out, background-color 0.15s ease-out |

:hover rules in CSS (sample):

- `[data-vaul-handle]:active, [data-vaul-handle]:hover { opacity: 1; }`

## Sticky / fixed elements

| Element | Position | top | Size | Background | Backdrop filter |
|---|---|---|---|---|---|
| header | sticky | 0px | 1440×73 | #fefdfb | none |

## Transitions (property | duration | easing)

| Transition | Count |
|---|---|
| `outline-color \| 0.15s \| ease-out` | 125 |
| `transform \| 0.15s \| ease-out` | 28 |
| `outline-color, background-color \| 0.15s \| ease-out` | 13 |
| `transform \| 0.4s \| ease-out` | 12 |
| `color \| 0.15s \| ease-out` | 12 |
| `transform, outline-color \| 0.15s, 0.15s \| ease-out, ease-out` | 12 |
| `opacity, transform \| 0.15s, 0.15s \| ease-out, ease-out` | 12 |
| `opacity \| 0.15s \| ease-out` | 8 |
| `filter \| 0.15s \| ease-out` | 5 |
| `transform, background-color \| 0.15s \| ease-out` | 4 |
| `transform, box-shadow \| 0.15s \| ease-out` | 4 |
| `border-color, background-color, transform \| 0.15s \| ease-out` | 2 |
| `background-color, border-color, outline-color, transform \| 0.15s \| ease-out` | 2 |
| `outline-color, background-color, transform, color \| 0.15s \| ease-out` | 1 |
| `grid-template-rows, opacity \| 0.7s, 0.4s \| cubic-bezier(0.22, 1, 0.36, 1), ease` | 1 |
| `padding, border-radius \| 0.55s, 0.55s \| cubic-bezier(0.22, 1, 0.36, 1), cubic-bezier(0.22,` | 1 |
| `opacity \| 0.2s \| ease` | 1 |
| `grid-template-rows, opacity \| 0.55s, 0.3s \| cubic-bezier(0.22, 1, 0.36, 1), ease` | 1 |

Easing curves:

| Easing | Count |
|---|---|
| `ease-out` | 266 |
| `cubic-bezier(0.22, 1, 0.36, 1)` | 4 |
| `ease` | 3 |

Durations:

| Duration | Count |
|---|---|
| `0.15s` | 254 |
| `0.4s` | 13 |
| `0.55s` | 3 |
| `0.7s` | 1 |
| `0.2s` | 1 |
| `0.3s` | 1 |

## CSS animations (name | duration | easing | iterations)

| Animation | Count |
|---|---|
| `SocialProofLogosSection_scroll-logos__x4PSd \| 45s \| linear \| infinite` | 1 |
| `AssistantScene_spark-turn__r_AVD \| 40s \| linear \| infinite` | 1 |
| `AssistantScene_fade-up__fuVWx \| 0.5s \| cubic-bezier(0.22, 1, 0.36, 1) \| 1` | 1 |

Keyframes defined:

- `fadeIn: 0%{opacity: 0;} 100%{opacity: 1;}`
- `fadeOut: 100%{opacity: 0;}`
- `slideFromBottom: 0%{transform: translate3d(0,var(--initial-transform,100%),0);} 100%{transform: translate3d(0px, 0px, 0px);}`
- `slideToBottom: 100%{transform: translate3d(0,var(--initial-transform,100%),0);}`
- `slideFromTop: 0%{transform: translate3d(0,calc(var(--initial-transform,100%) * -1),0);} 100%{transform: translate3d(0px, 0px, 0px);}`
- `slideToTop: 100%{transform: translate3d(0,calc(var(--initial-transform,100%) * -1),0);}`
- `slideFromLeft: 0%{transform: translate3d(calc(var(--initial-transform,100%) * -1),0,0);} 100%{transform: translate3d(0px, 0px, 0px);}`
- `slideToLeft: 100%{transform: translate3d(calc(var(--initial-transform,100%) * -1),0,0);}`
- `slideFromRight: 0%{transform: translate3d(var(--initial-transform,100%),0,0);} 100%{transform: translate3d(0px, 0px, 0px);}`
- `slideToRight: 100%{transform: translate3d(var(--initial-transform,100%),0,0);}`

## Recordings
- `raw/home-scroll-1440.webm`: scroll-through recording of the first page (local only, git-ignored)

## Other page: publish
Reveals: 0 · libs: next, svgs · top transitions: `outline-color | 0.15s | ease-out`; `opacity | 0.1s | ease-in-out`; `transform | 0.15s | ease-out`

## Other page: collaborate
Reveals: 0 · libs: next, svgs · top transitions: `outline-color | 0.15s | ease-out`; `transform | 0.15s | ease-out`; `outline-color, background-color | 0.15s | ease-out`

## Other page: small-business
Reveals: 0 · libs: next, svgs · top transitions: `outline-color | 0.15s | ease-out`; `transform | 0.15s | ease-out`; `outline-color, background-color | 0.15s | ease-out`

## Other page: pricing
Reveals: 0 · libs: next, svgs · top transitions: `outline-color | 0.15s | ease-out`; `background-color | 0.15s | ease-out`; `outline-color, color | 0.15s | ease-out`

## Other page: signup
Reveals: 0 · libs: svgs · top transitions: `border-color | 0.15s | ease-out`; `border-color, background-color, color | 0.15s | ease-out`
