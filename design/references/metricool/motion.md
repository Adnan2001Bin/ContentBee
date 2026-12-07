# Metricool · motion and interaction

Probed 2026-12-07 at 1440 px: computed transitions/animations, a scroll-reveal probe (style before vs. after scrolling into view), a hover probe on visible controls, and the readable CSS. **Internal analysis only.**

## What stands out
- Mostly static pages; product mocks with a hover cursor; numbered feature lists that expand next to a product panel.

## Libraries / platform detected
`svgs: 29`

## Scroll reveals (0 elements changed after scrolling into view)

_none captured_

## Hover (probed)

| Control | Change | Transition |
|---|---|---|
| Sign up here | bg: rgb(45, 26, 41) → rgb(195, 210, 77); color: rgb(231, 255, 86) → rgb(81, 71, 50); border: rgb(45, 26, 41) → rgba(45, 26, 41, 0.196) | width 1s ease-in-out |

:hover rules in CSS (sample):

- `.kt-blocks-carousel .splide__pagination__page:hover { outline: 0px; }`
- `.kb-splide.kb-slider-group-arrows .splide__arrows .splide__arrow:focus, .kb-spli { opacity: 1; }`
- `.kb-splide:hover .splide__arrow { opacity: 1; }`
- `.kb-splide .splide__arrow:focus, .kb-splide .splide__arrow:hover { opacity: 1; background: var(--splide-nav-background); color: var(--splide-nav-color); }`
- `.kb-splide .splide__pagination__page:hover { cursor: pointer; opacity: 1; }`
- `.wp-pagenavi a:hover, .wp-pagenavi span.current { border-color: var(--wp-pagenavi-border-color-current,currentColor); }`
- `#iubenda_policy a:hover, #iubenda_policy a:active { outline: 0px; }`
- `#iubenda_policy .btn:hover { background-position: 0px -15px; text-decoration: none; }`
- `#iubenda_policy .red a, #iubenda_policy .red a:hover:not(.btn) { color: rgb(255, 255, 255); }`
- `#iubenda_policy .red a:hover { border-bottom-color: rgba(247, 247, 247, 0.6); }`
- `#iubenda_policy a:hover:not(.btn) { color: rgb(18, 21, 24); border-bottom-color: rgb(214, 214, 214); transition: 0.1s linear; }`
- `#iubenda_policy a.no_border, #iubenda_policy a.no_border:hover { border-bottom-width: 0px; }`
- `#iubenda_policy .link_on_dark a:hover { border-bottom-color: rgba(247, 247, 247, 0.6); }`
- `.mauticform-innerform button.btn:hover::after { filter: brightness(0%); }`
- `.fondo-oscuro .wp-block-kadence-advancedbtn .kb-button.general:hover { background-color: rgb(208, 230, 77); }`

## Sticky / fixed elements

| Element | Position | top | Size | Background | Backdrop filter |
|---|---|---|---|---|---|
| header | sticky | 0px | 1440×141 | #ffffff | none |
| div | fixed | 0px | 1440×990 | #000000 @0 | none |
| div | fixed | 826px | 256×60 | #000000 @0 | none |

## Transitions (property | duration | easing)

| Transition | Count |
|---|---|
| `all \| 0.3s \| ease` | 69 |
| `all \| 0.6s \| ease-in-out` | 15 |
| `left, opacity \| 0.25s, 0.15s \| ease, ease` | 10 |
| `transform, color \| 0.25s, 0.6s \| ease, ease` | 10 |
| `all \| 0.2s \| ease-in-out` | 7 |
| `height, background-color \| 1s, 1s \| ease, ease` | 5 |
| `transform \| 0.8s \| cubic-bezier(0.25, 1, 0.5, 1)` | 2 |
| `max-height, opacity \| 3s, 2s \| ease, ease` | 2 |
| `opacity \| 0.3s \| linear` | 1 |
| `width \| 1s \| ease-in-out` | 1 |
| `opacity \| 0.25s \| ease` | 1 |
| `right \| 0.3s \| ease` | 1 |

Easing curves:

| Easing | Count |
|---|---|
| `ease` | 125 |
| `ease-in-out` | 23 |
| `cubic-bezier(0.25, 1, 0.5, 1)` | 2 |
| `linear` | 1 |

Durations:

| Duration | Count |
|---|---|
| `0.3s` | 71 |
| `0.6s` | 25 |
| `0.25s` | 21 |
| `1s` | 11 |
| `0.15s` | 10 |
| `0.2s` | 7 |
| `0.8s` | 2 |
| `3s` | 2 |
| `2s` | 2 |

## CSS animations (name | duration | easing | iterations)

_none captured_

Keyframes defined:

- `splide-loading: 0%{transform: rotate(0deg);} 100%{transform: rotate(1turn);}`
- `spin: 0%{transform: rotate(0deg);} 100%{transform: rotate(360deg);}`
- `blink: 0%{opacity: 0;} 50%{opacity: 1;} 100%{opacity: 0;}`
- `swiper-preloader-spin: 100%{transform: rotate(360deg);}`
- `splide-loading: 0%{transform: rotate(0deg);} 100%{transform: rotate(1turn);}`

## Recordings
- `raw/home-scroll-1440.webm`: scroll-through recording of the first page (local only, git-ignored)

## Other page: planner
Reveals: 0 · libs: svgs · top transitions: `all | 0.3s | cubic-bezier(0.17, 0.67, 0.35, 0.95)`; `all | 0.3s | ease`; `all | 0.6s | ease-in-out`

## Other page: analytics
Reveals: 0 · libs: svgs · top transitions: `all | 0.3s | cubic-bezier(0.17, 0.67, 0.35, 0.95)`; `all | 0.3s | ease`; `all | 0.6s | ease-in-out`

## Other page: approval
Reveals: 0 · libs: svgs · top transitions: `all | 0.3s | cubic-bezier(0.17, 0.67, 0.35, 0.95)`; `all | 0.3s | ease`; `all | 0.2s | ease-in-out`
