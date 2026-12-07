# Later · motion and interaction

Probed 2026-12-07 at 1440 px: computed transitions/animations, a scroll-reveal probe (style before vs. after scrolling into view), a hover probe on visible controls, and the readable CSS. **Internal analysis only.**

## What stands out
- Hero calendar mock animates profile bubbles and posts into place; feature cards are static.
- The cookie banner offers only "Accept all". We never accept tracking; the banner could not be hidden either (it appears only on some loads and is not reachable from page scripts), so it covers a strip at the bottom of some fold shots.

## Libraries / platform detected
`videos: 2` · `svgs: 153`

## Scroll reveals (1 elements changed after scrolling into view)

| Element | Text | Changed | Opacity | Transform | Transition / animation |
|---|---|---|---|---|---|
| button | Cookie settings | vis | 1→1 | none → none | all |

## Hover (probed)

| Control | Change | Transition |
|---|---|---|
|  | opacity: 1 → 0.7 | opacity 0.2s |
|  | color: rgb(81, 36, 193) → rgb(255, 255, 255); border: rgb(81, 36, 193) → rgb(255, 255, 255) | background-color 0.2s |
|  | color: rgb(81, 36, 193) → rgb(255, 255, 255); border: rgb(81, 36, 193) → rgb(255, 255, 255) | background-color 0.2s |
|  | color: rgb(81, 36, 193) → rgb(255, 255, 255); border: rgb(81, 36, 193) → rgb(255, 255, 255) | background-color 0.2s |
|  | color: rgb(81, 36, 193) → rgb(255, 255, 255); border: rgb(81, 36, 193) → rgb(255, 255, 255) | background-color 0.2s |

:hover rules in CSS (sample):

- `.hover-underline a, .hover-underline-rev a:active, .hover-underline-rev a:hover, { text-decoration-color: currentcolor; }`
- `.hover-underline a:active, .hover-underline a:hover, .hover-underline-rev a { text-decoration-color: transparent; }`
- `.hover-shadowline a, .hover-shadowline-rev a:active, .hover-shadowline-rev a:hov { --s: var(--shadowline); }`
- `.hover-shadowline a:active, .hover-shadowline a:hover, .hover-shadowline-rev a { --s: 0; }`
- `.hover-shadowline-set a:active, .hover-shadowline-set a:hover { --s: -0.125rem; }`
- `.hover-color a:active, .hover-color a:focus, .hover-color a:hover, .hover-color  { color: var(--interactive-color); }`
- `.hover-scale:hover [data-scale-item] { transform: scale3d(var(--scale),var(--scale),1); }`
- `.LUO7H:focus-visible, .LUO7H:hover { opacity: 1; text-underline-offset: 0.22em; }`
- `.LUO7H:focus-visible .xjn1\+, .LUO7H:hover .xjn1\+ { transform: translateY(-100%); }`
- `.LUO7H:focus-visible ._5nrSf, .LUO7H:hover ._5nrSf { transform: translateY(0px); }`
- `._5Ky2o.luma-checkout--button, ._5Ky2o.luma-checkout--button:hover { background-image: ; background-position-x: ; background-position-y: ; background-size: ; background-repeat: ; background-attachment: ; background-origin: ; back }`
- `._5Ky2o:hover .XZ7Xg { transform: translateY(-100%); }`
- `._5Ky2o:hover .ROsHa { transform: translateY(0px); }`
- `._5Ky2o:hover ._8c7Jm { opacity: 0; transform: translate(160%, -50%); }`
- `._5Ky2o:hover .FDqIv { opacity: 1; transform: translateY(-50%); }`

## Sticky / fixed elements

| Element | Position | top | Size | Background | Backdrop filter |
|---|---|---|---|---|---|
| header | fixed | 0px | 1440×70 | #000000 @0 | none |
| div | fixed | 0px | 1440×900 | #000000 @0 | none |

## Transitions (property | duration | easing)

| Transition | Count |
|---|---|
| `transform, opacity \| 0.3s, 0.3s \| cubic-bezier(0.25, 0.46, 0.45, 0.94), cubic-bezier` | 26 |
| `transform \| 0.3s \| cubic-bezier(0.25, 0.46, 0.45, 0.94)` | 13 |
| `opacity \| 0.25s \| linear` | 10 |
| `all \| 0.3s \| ease-out` | 10 |
| `color, background, border-color, opacity, transform \| 0.3s \| ease-in-out` | 9 |
| `background-color, box-shadow \| 0.2s, 0.2s \| ease, ease` | 5 |
| `opacity \| 0.2s \| ease` | 1 |
| `text-decoration-color \| 0.2s \| ease` | 1 |
| `opacity \| 0.2s \| linear` | 1 |
| `color, background, border-color, opacity, transform \| 0.4s \| cubic-bezier(0.61, 1, 0.88, 1)` | 1 |
| `visibility, height \| 0s, 0.4s \| ease-out` | 1 |

Easing curves:

| Easing | Count |
|---|---|
| `cubic-bezier(0.25, 0.46, 0.45, 0.94)` | 65 |
| `ease` | 12 |
| `linear` | 11 |
| `ease-out` | 11 |
| `ease-in-out` | 9 |
| `cubic-bezier(0.61, 1, 0.88, 1)` | 1 |

Durations:

| Duration | Count |
|---|---|
| `0.3s` | 84 |
| `0.2s` | 13 |
| `0.25s` | 10 |
| `0.4s` | 2 |
| `0s` | 1 |

## CSS animations (name | duration | easing | iterations)

_none captured_

Keyframes defined:

- `fadeInRight: 0%{opacity: 0; transform: translate3d(0px, 5%, 0px);} 100%{opacity: 1; transform: none;}`
- `scroll-x: 0%{transform: translateX(var(--scroll-start));} 100%{transform: translateX(var(--scroll-end));}`
- `iDpnx: 0%{transform: rotate(0deg);} 100%{transform: rotate(1turn);}`
- `rti3M: 0%{transform: rotate(0deg);} 100%{transform: rotate(1turn);}`
- `QXp4m: 0%{transform: rotate(0deg);} 100%{transform: rotate(1turn);}`
- `qAC0O: 0%{transform: translateY(100%);} 100%{transform: none;}`
- `j6EtR: 100%{transform: translate(-50%,-50%) translate(-.972cqh,-32.572cqh) rotate(}`
- `AVqXK: 100%{transform: rotate(361.21deg);}`
- `puM5R: 0%{opacity: 0; transform: translateY(2rem) scale(0.96);} 100%{opacity: 1; transform: none;}`
- `tQ8qK: 100%{opacity: 1;}`
- `XzUCu: 100%{transform: none;}`
- `LHAzV: 100%{opacity: 1; transform: none;}`
- `dscXA: 0%{opacity: 0; transform: translateY(-10%);} 100%{opacity: 1; transform: translateY(0px);}`
- `DivDV: 0%{opacity: 1; transform: translateY(0px);} 100%{opacity: 0; transform: translateY(10%);}`
- `ZxFVG: 0%{opacity: 0; transform: translateY(-10px);} 100%{opacity: 1; transform: translateY(0px);}`
- `_6v5Gs: 100%{transform: scaleX(0);}`
- `DQdxr: 0%{transform: translateX(0px);} 100%{transform: translateX(-100%);}`
- `gmtwj: 0%{opacity: 0; transform: translate3d(0px, 40px, 0px);} 100%{opacity: 1; transform: translateZ(0px);}`
- `mieNS: 0%{opacity: 0; transform: translateY(-10px);} 100%{opacity: 1; transform: translateY(0px);}`
- `_9LcRb: 0%{opacity: 0; transform: translateY(-100%);} 30%{transform: translateY(0px);} 100%{opacity: 1; transform: translateY(0px);}`
- `go966318201: 0%{opacity: 0;} 100%{opacity: 1;}`
- `go2757218945: 0%{opacity: 0; transform: translate3d(0px, 24px, 0px);} 100%{opacity: 1; transform: translate3d(0px, 0px, 0px);}`
- `go754900079: 0%{opacity: 0; transform: translate3d(0px, 48px, 0px);} 100%{opacity: 1; transform: translate3d(0px, 0px, 0px);}`
- `go814515624: 0%{opacity: 0; transform: translate3d(0px, -48px, 0px);} 100%{opacity: 1; transform: translate3d(0px, 0px, 0px);}`
- `go3954843876: 0%{opacity: 0; transform: translate3d(-48px, 0px, 0px);} 100%{opacity: 1; transform: translate3d(0px, 0px, 0px);}`

## Recordings
- `raw/scheduler-scroll-1440.webm`: scroll-through recording of the first page (local only, git-ignored)

## Other page: approval-workflow
Reveals: 1 · libs: videos, svgs · top transitions: `transform, opacity | 0.3s, 0.3s | cubic-bezier(0.25, 0.46, 0.45, 0.94), cubic-bezier`; `transform | 0.3s | cubic-bezier(0.25, 0.46, 0.45, 0.94)`; `opacity | 0.25s | linear`

## Other page: analytics
Reveals: 1 · libs: videos, svgs · top transitions: `transform, opacity | 0.3s, 0.3s | cubic-bezier(0.25, 0.46, 0.45, 0.94), cubic-bezier`; `transform | 0.3s | cubic-bezier(0.25, 0.46, 0.45, 0.94)`; `opacity | 0.25s | linear`
