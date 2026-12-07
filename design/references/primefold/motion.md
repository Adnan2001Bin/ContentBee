# Primefold · motion and interaction

Probed 2026-12-07 at 1440 px: computed transitions/animations, a scroll-reveal probe (style before vs. after scrolling into view), a hover probe on visible controls, and the readable CSS. **Internal analysis only.**

## What stands out
- Smooth scroll (Lenis) and Framer; hero **tab chips** at the bottom auto-advance with a 6s progress bar (`rmxProgress`) and swap the photo + product screen with a 0.3–1s slide (`cubic-bezier(0.42,0,0,1)`).
- Product UI appears *inside the photo* (on a monitor), which makes the software feel real and in-context.

## Libraries / platform detected
`lenis` · `framer` · `canvases: 2` · `svgs: 58`

## Scroll reveals (1 elements changed after scrolling into view)

| Element | Text | Changed | Opacity | Transform | Transition / animation |
|---|---|---|---|---|---|
| button |  | opacity | 0.4→1 | none → none | opacity 0.2s, scale 0.15s |

## Hover (probed)

| Control | Change | Transition |
|---|---|---|
| Platform | bg: rgba(255, 255, 255, 0.12) → rgb(255, 255, 255); color: rgb(255, 255, 255) → rgb(26, 24, 20); border: rgba(255, 255, 255, 0.16) → rgba(255, 255, 255, 0.4) | all |
| Experience Intelligence | bg: rgba(255, 255, 255, 0.12) → rgb(255, 255, 255); color: rgb(255, 255, 255) → rgb(26, 24, 20); border: rgba(255, 255, 255, 0.16) → rgba(255, 255, 255, 0.4) | all |

:hover rules in CSS (sample):

- `[data-framer-component-type="Text"] a:hover, [data-framer-component-type="Text"] { --font-family: var(--framer-link-hover-font-family,var(--framer-link-font-family,var(--framer-font-family))); --font-style: var(--framer-link-hover-font-style,v }`
- `a.framer-text:where(:not(.framer-image)):hover, a.framer-text:hover span.framer- { font-family: var(--framer-font-family-preview,var(--framer-link-hover-font-family,var(--framer-link-font-family,var(--framer-blockquote-font-family,var(--framer }`
- `a.framer-text:hover, span.framer-text[data-nested-link]:hover { color: var(--framer-link-hover-text-color,var(--framer-link-text-color,var(--framer-blockquote-text-color,var(--framer-text-color,#000)))); text-decoration-line }`
- `a.framer-text:hover, span.framer-text[data-nested-link]:hover { color: var(--framer-link-hover-text-color-rgb,var(--framer-link-hover-text-color,var(--framer-link-text-color-rgb,var(--framer-link-text-color,var(--framer-bloc }`
- `code.framer-text a.framer-text:hover, code.framer-text span.framer-text[data-nes { color: var(--framer-link-hover-text-color,var(--framer-link-text-color,var(--framer-blockquote-text-color,var(--framer-code-text-color,var(--framer-text-color,# }`
- `code.framer-text a.framer-text:hover, code.framer-text span.framer-text[data-nes { color: var(--framer-link-hover-text-color-rgb,var(--framer-link-hover-text-color,var(--framer-link-text-color-rgb,var(--framer-link-text-color,var(--framer-bloc }`
- `a.framer-text:where(:not(.framer-image))[data-framer-page-link-current]:hover, a { color: inherit; font-family: var(--framer-font-family-preview,var(--framer-link-hover-font-family,var(--framer-link-current-font-family,var(--framer-link-font-f }`
- `a.framer-text[data-framer-page-link-current]:hover, span.framer-text[data-framer { color: var(--framer-link-hover-text-color,var(--framer-link-current-text-color,var(--framer-link-text-color,var(--framer-text-color,#000)))); text-decoration-li }`
- `a.framer-text[data-framer-page-link-current]:hover, span.framer-text[data-framer { color: var(--framer-link-hover-text-color-rgb,var(--framer-link-hover-text-color,var(--framer-link-current-text-color-rgb,var(--framer-link-current-text-color,v }`
- `code.framer-text a.framer-text[data-framer-page-link-current]:hover, code.framer { color: var(--framer-link-hover-text-color,var(--framer-link-current-text-color,var(--framer-link-text-color,var(--framer-code-text-color,var(--framer-text-color }`
- `code.framer-text a.framer-text[data-framer-page-link-current]:hover, code.framer { color: var(--framer-link-hover-text-color-rgb,var(--framer-link-hover-text-color,var(--framer-link-current-text-color-rgb,var(--framer-link-current-text-color,v }`
- `[data-framer-component-type="DeprecatedRichText"] a:hover, [data-framer-componen { font-family: var(--framer-link-hover-font-family,var(--framer-link-font-family,var(--framer-font-family,Inter, Inter Placeholder, sans-serif))); font-style: var }`
- `[data-framer-component-type="DeprecatedRichText"] a[data-framer-page-link-curren { font-family: var(--framer-link-hover-font-family,var(--framer-link-current-font-family,var(--framer-link-font-family,var(--framer-font-family,Inter, Inter Place }`
- `.framer-form-text-input-clear:hover, .framer-form-text-input-clear:focus-visible { color: var(--framer-input-font-color); }`
- `.rmx-ctawrap-r7:hover::before { opacity: 1; }`

## Sticky / fixed elements

| Element | Position | top | Size | Background | Backdrop filter |
|---|---|---|---|---|---|
| div | sticky | auto | 1440×200 | #000000 @0 | none |
| div | fixed | 0px | 1440×72 | #000000 @0 | none |

## Transitions (property | duration | easing)

| Transition | Count |
|---|---|
| `opacity \| 0.2s \| ease` | 4 |
| `background \| 0.2s \| ease` | 4 |
| `box-shadow \| 0.3s \| ease` | 2 |
| `transform, scale \| 0.15s, 0.15s \| ease, ease` | 2 |
| `opacity, scale \| 0.2s, 0.15s \| ease, ease` | 2 |
| `transform \| 0.3s \| cubic-bezier(0.42, 0, 0, 1)` | 1 |

Easing curves:

| Easing | Count |
|---|---|
| `ease` | 18 |
| `cubic-bezier(0.42, 0, 0, 1)` | 1 |

Durations:

| Duration | Count |
|---|---|
| `0.2s` | 10 |
| `0.15s` | 6 |
| `0.3s` | 3 |

## CSS animations (name | duration | easing | iterations)

| Animation | Count |
|---|---|
| `rmxSlideInR-r7 \| 0.3s \| cubic-bezier(0.42, 0, 0, 1) \| 1` | 1 |
| `rmxIn60R-r7 \| 1s \| cubic-bezier(0.42, 0, 0, 1) \| 1` | 1 |
| `rmxIn80R-r7 \| 1s \| cubic-bezier(0.42, 0, 0, 1) \| 1` | 1 |
| `rmxIn100R-r7 \| 1s \| cubic-bezier(0.42, 0, 0, 1) \| 1` | 1 |
| `rmxProgress-r7 \| 6s \| linear \| 1` | 1 |

Keyframes defined:

- `__framer-editorbar-spinner-spin: 100%{transform: rotate(360deg);}`
- `rmxSlideInR-r7: 0%{transform: translateX(100%);} 100%{transform: translateX(0px);}`
- `rmxSlideInL-r7: 0%{transform: translateX(-100%);} 100%{transform: translateX(0px);}`
- `rmxIn60R-r7: 0%{transform: translateX(60px);} 100%{transform: translateX(0px);}`
- `rmxIn60L-r7: 0%{transform: translateX(-60px);} 100%{transform: translateX(0px);}`
- `rmxIn80R-r7: 0%{transform: translateX(80px);} 100%{transform: translateX(0px);}`
- `rmxIn80L-r7: 0%{transform: translateX(-80px);} 100%{transform: translateX(0px);}`
- `rmxIn100R-r7: 0%{transform: translateX(100px);} 100%{transform: translateX(0px);}`
- `rmxIn100L-r7: 0%{transform: translateX(-100px);} 100%{transform: translateX(0px);}`
- `rmxIn120R-r7: 0%{transform: translateX(120px);} 100%{transform: translateX(0px);}`
- `rmxIn120L-r7: 0%{transform: translateX(-120px);} 100%{transform: translateX(0px);}`
- `rmxProgress-r7: 0%{transform: scaleX(0);} 100%{transform: scaleX(1);}`

## Recordings
- `raw/home-scroll-1440.webm`: scroll-through recording of the first page (local only, git-ignored)

## Other page: plans
Reveals: 0 · libs: lenis, framer, canvases, svgs · top transitions: `opacity, visibility | 0.2s, 0.2s | ease, ease`
