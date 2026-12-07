# Linear · motion and interaction

Probed 2026-12-07 at 1440 px: computed transitions/animations, a scroll-reveal probe (style before vs. after scrolling into view), a hover probe on visible controls, and the readable CSS. **Internal analysis only.**

## What stands out
- Product-led: each chapter shows a live-looking app panel; small "agent" indicators animate with dot grids (`steps(1)` infinite) and a 2s label sweep.
- Easing `cubic-bezier(0.25,0.46,0.45,0.94)` and `(0.32,0.72,0,1)` at 0.2–0.42s: quick, never bouncy.

## Libraries / platform detected
`next` · `svgs: 243`

## Scroll reveals (0 elements changed after scrolling into view)

_none captured_

## Hover (probed)

| Control | Change | Transition |
|---|---|---|
| Product | bg: rgba(0, 0, 0, 0) → rgba(255, 255, 255, 0.08); color: rgb(138, 143, 152) → rgb(247, 248, 248); border: rgb(138, 143, 152) → rgb(247, 248, 248) | color 0.1s cubic-bezier(0.25, 0.46, 0.45, 0.94), background 0.1s cubic-bezier(0. |
| Log in | bg: rgba(0, 0, 0, 0) → rgba(255, 255, 255, 0.08); color: rgb(138, 143, 152) → rgb(247, 248, 248); border: rgb(138, 143, 152) → rgb(247, 248, 248) | color 0.1s cubic-bezier(0.25, 0.46, 0.45, 0.94), background 0.1s cubic-bezier(0. |

:hover rules in CSS (sample):

- `.I_mUeq_variant-none:hover { color: currentcolor; }`
- `.I_mUeq_variant-underline:hover { text-decoration-color: var(--color-text-tertiary); }`
- `.I_mUeq_variant-dimmed:hover { color: var(--color-text-primary); }`
- `.I_mUeq_variant-primary:hover { color: var(--color-link-hover); }`
- `.I_mUeq_variant-fade:hover { color: var(--color-text-tertiary); }`
- `.Jmh1Wq_legalLink:hover { color: var(--color-text-tertiary); }`
- `.S36ykG_variant-primary:not([disabled]):hover { color: var(--color-brand-text); filter: brightness(115%); }`
- `.S36ykG_variant-secondary:not([disabled]):hover { background: var(--color-bg-level-3); }`
- `.S36ykG_variant-tertiary:not([disabled]):hover { color: var(--color-text-primary); border-color: var(--color-bg-tertiary); background: var(--color-bg-tertiary); }`
- `.S36ykG_variant-invert:not([disabled]):hover { background: var(--color-button-invert-bg-hover); }`
- `.S36ykG_variant-ghost:not([disabled]):hover { color: var(--color-text-primary); background: var(--color-bg-quaternary); }`
- `.S36ykG_variant-glass:not([disabled]):hover { backdrop-filter: blur(8px); background: rgba(255, 255, 255, 0.16); }`
- `.S36ykG_variant-inline:not([disabled]):hover { color: var(--color-text-primary); }`
- `.S36ykG_variant-border:hover { color: var(--color-text-primary); border-color: var(--color-bg-tertiary); background: var(--color-bg-tertiary); }`
- `.TZTsQG_anchor:hover { color: var(--color-text-primary); background: var(--anchor-glass-bg); }`

## Sticky / fixed elements

| Element | Position | top | Size | Background | Backdrop filter |
|---|---|---|---|---|---|
| a | fixed | 72px | 1440×32 | #5e6ad2 | none |
| header | fixed | 0px | 1440×73 | #000000 @0 | blur(20px) |

## Transitions (property | duration | easing)

| Transition | Count |
|---|---|
| `color \| 0.1s \| cubic-bezier(0.25, 0.46, 0.45, 0.94)` | 187 |
| `color \| 0.1s \| ease` | 36 |
| `filter, transform \| 0.16s, 0.16s \| cubic-bezier(0.25, 0.46, 0.45, 0.94), cubic-bezier` | 22 |
| `color \| 0.16s \| cubic-bezier(0.25, 0.46, 0.45, 0.94)` | 20 |
| `background \| 0.4s \| ease-out` | 18 |
| `transform \| 0.15s \| ease` | 10 |
| `background-color, border-left-color \| 0.1s, 0.1s \| cubic-bezier(0.25, 0.46, 0.45, 0.94), cubic-bezier` | 8 |
| `color, background \| 0.1s \| cubic-bezier(0.25, 0.46, 0.45, 0.94)` | 7 |
| `filter \| 0.16s \| cubic-bezier(0.25, 0.46, 0.45, 0.94)` | 6 |
| `filter \| 0.2s \| cubic-bezier(0.165, 0.84, 0.44, 1)` | 6 |
| `transform \| 0.7s \| cubic-bezier(0.32, 0.72, 0, 1)` | 5 |
| `stroke \| 0.7s \| cubic-bezier(0.32, 0.72, 0, 1)` | 5 |
| `border, background-color, color, box-shadow, opacity, filter \| 0.16s \| cubic-bezier(0.25, 0.46, 0.45, 0.94)` | 4 |
| `background, color \| 0.16s, 0.16s \| cubic-bezier(0.25, 0.46, 0.45, 0.94), cubic-bezier` | 4 |
| `filter \| 0.1s \| ease` | 4 |
| `background \| 0.16s \| cubic-bezier(0.25, 0.46, 0.45, 0.94)` | 3 |
| `transform \| 0.16s \| cubic-bezier(0.25, 0.46, 0.45, 0.94)` | 2 |
| `border-color, background \| 0.1s \| cubic-bezier(0.25, 0.46, 0.45, 0.94)` | 1 |

Easing curves:

| Easing | Count |
|---|---|
| `cubic-bezier(0.25, 0.46, 0.45, 0.94)` | 299 |
| `ease` | 50 |
| `ease-out` | 18 |
| `cubic-bezier(0.32, 0.72, 0, 1)` | 10 |
| `cubic-bezier(0.165, 0.84, 0.44, 1)` | 6 |

Durations:

| Duration | Count |
|---|---|
| `0.1s` | 251 |
| `0.16s` | 87 |
| `0.4s` | 18 |
| `0.15s` | 10 |
| `0.7s` | 10 |
| `0.2s` | 7 |

## CSS animations (name | duration | easing | iterations)

| Animation | Count |
|---|---|
| `fFDhtq_dotIn \| 0.42s \| cubic-bezier(0.25, 0.46, 0.45, 0.94) \| 1` | 438 |
| `-VOcTG_agentLabelSweep \| 2s \| linear \| 1` | 3 |
| `grid-dot-0-0-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-0-1-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-0-2-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-0-3-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-0-4-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-1-0-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-1-1-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-1-2-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-1-3-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-1-4-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-2-0-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-2-1-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-2-2-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-2-3-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-2-4-agent \| 3.2s \| steps(1) \| infinite` | 1 |
| `grid-dot-3-0-agent \| 3.2s \| steps(1) \| infinite` | 1 |

Keyframes defined:

- `_6QN9Vq_tooltipOpen: 0%{opacity: 0; transform: scale(0.9);} 100%{opacity: 1; transform: scale(1);}`
- `_6QN9Vq_tooltipClose: 0%{opacity: 1; transform: scale(1);} 100%{opacity: 0; transform: scale(0.9);}`
- `TZTsQG_mobileMenuIn: 0%{opacity: 0;} 100%{opacity: 1;}`
- `TZTsQG_mobileMenuOut: 0%{opacity: 1;} 100%{opacity: 0;}`
- `TZTsQG_slideFromRight: 0%{transform: translateX(var(--anim-amount));} 100%{transform: translate(0px);}`
- `TZTsQG_slideFromLeft: 0%{transform: translateX(calc(-1 * var(--anim-amount)));} 100%{transform: translate(0px);}`
- `TZTsQG_slideToRight: 0%{transform: translate(0px);} 100%{transform: translateX(var(--anim-amount));}`
- `TZTsQG_slideToLeft: 0%{transform: translate(0px);} 100%{transform: translateX(calc(-1 * var(--anim-amount)));}`
- `TZTsQG_scaleIn: 0%{opacity: 0; transform: scale(0.98);} 100%{opacity: 1; transform: scale(1);}`
- `TZTsQG_scaleOut: 0%{opacity: 1; transform: scale(1);} 100%{opacity: 0; transform: scale(0.98);}`
- `TZTsQG_fadeIn: 0%{opacity: 0;} 100%{opacity: 1;}`
- `TZTsQG_fadeOut: 0%{opacity: 1;} 100%{opacity: 0;}`
- `Sz_9La_load: 100%{opacity: 1; mask: var(--mask-end);}`
- `wOrUyW_scaleIn: 0%{opacity: 0; transform: translate(-50%) scale(0.96);} 100%{opacity: 1; transform: translate(-50%) scale(1);}`
- `wOrUyW_scaleOut: 0%{opacity: 1; transform: translate(-50%) scale(1);} 100%{opacity: 0; transform: translate(-50%) scale(0.96);}`
- `wOrUyW_fadeIn: 0%{opacity: 0;} 100%{opacity: 1;}`
- `wOrUyW_fadeOut: 0%{opacity: 1;} 100%{opacity: 0;}`
- `wOrUyW_dialogBounce: 50%{transform: translate(-50%) scale(0.98);}`
- `vaulFadeIn: 0%{opacity: 0;} 100%{opacity: 1;}`
- `vaulFadeOut: 100%{opacity: 0;}`
- `vaulSlideFromBottom: 0%{transform: translate3d(0, var(--initial-transform,100%), 0);} 100%{transform: translate(0px, 0px);}`
- `vaulSlideToBottom: 100%{transform: translate3d(0, var(--initial-transform,100%), 0);}`
- `xt7VyG_scroll: 0%{transform: translate(0px);} 100%{transform: translateX(calc(-100% - var(--Marquee-gap)));}`
- `xt7VyG_scroll-vertical: 0%{transform: translateY(0px);} 100%{transform: translateY(calc(-100% - var(--Marquee-gap)));}`
- `xt7VyG_scroll-abs: 0%{transform: translateX(calc(100% + var(--Marquee-gap)));} 100%{transform: translate(0px);}`

## Recordings
- `raw/home-scroll-1440.webm`: scroll-through recording of the first page (local only, git-ignored)

## Other page: plan
Reveals: 0 · libs: next, videos, svgs · top transitions: `color | 0.1s | ease`; `opacity | 0.1s | cubic-bezier(0.215, 0.61, 0.355, 1)`; `color, background | 0.1s | cubic-bezier(0.25, 0.46, 0.45, 0.94)`

## Other page: mobile
Reveals: 0 · libs: next, canvases, svgs · top transitions: `color | 0.1s | ease`; `color, background | 0.1s | cubic-bezier(0.25, 0.46, 0.45, 0.94)`; `background, border-color, color, transform | 0.16s | cubic-bezier(0.25, 0.46, 0.45, 0.94)`

## Other page: signup
Reveals: 0 · libs: svgs · top transitions: `color | 0.15s | ease`; `border, background-color, color, opacity | 0.15s | ease`; `opacity, transform | 0.2s | ease-out`
