# Attio · motion and interaction

Probed 2026-12-07 at 1440 px: computed transitions/animations, a scroll-reveal probe (style before vs. after scrolling into view), a hover probe on visible controls, and the readable CSS. **Internal analysis only.**

## What stands out
- Sticky **scroll-telling**: a 6,500px section pins the product frame while a left-hand step list advances (build pipeline → research → follow up …). Our section screenshot shows the empty pinned frame because the content animates in on scroll; see the full-page shots and the recording.
- Small looping "radar" rings and bobbing avatars (3.6–4.2s ease-in-out) make agents feel alive. Easing `cubic-bezier(0,0,0,1)` and `(0.2,0,0,1)` at 0.2–0.4s.

## Libraries / platform detected
`next` · `canvases: 2` · `svgs: 440`

## Scroll reveals (0 elements changed after scrolling into view)

_none captured_

## Hover (probed)

| Control | Change | Transition |
|---|---|---|
|  | border: rgba(0, 0, 0, 0) → #b5bdc9 | color 0.3s cubic-bezier(0.2, 0, 0, 1), background-color 0.3s cubic-bezier(0.2, 0 |
| Platform | bg: rgba(0, 0, 0, 0) → #f3f4f6; color: #2e3238 → #232529 | color 0.3s cubic-bezier(0.2, 0, 0, 1), background-color 0.3s cubic-bezier(0.2, 0 |
| Sign in | border: #cad0d9 → #6f7988 | color 0.3s cubic-bezier(0.2, 0, 0, 1), background-color 0.3s cubic-bezier(0.2, 0 |

:hover rules in CSS (sample):

- `:root .button-primary:hover, :root .button-primary[data-state="open"] { --button-primary-bg-from: var(--button-primary-bg-hover-from); --button-primary-bg-to: var(--button-primary-bg-hover-to); border-color: var(--button-primary-bor }`
- `:root .button-primary:hover, :root .button-primary[data-state="open"] { background-color: var(--button-primary-bg-hover-fallback); }`
- `:root .button-outline:hover, :root .button-outline[data-state="open"] { background: var(--button-outline-bg-hover); border-color: var(--button-outline-border-hover); color: var(--button-outline-text-hover); }`
- `:root .button-ghost:hover, :root .button-ghost[data-state="open"] { background: var(--button-ghost-bg-hover); color: var(--button-ghost-text-hover); }`
- `input:where([type="checkbox"]):checked:hover, input:where([type="checkbox"]):che { background-color: currentcolor; border-color: rgba(0, 0, 0, 0); }`
- `input:where([type="checkbox"]):indeterminate:hover, input:where([type="checkbox" { background-color: currentcolor; border-color: rgba(0, 0, 0, 0); }`
- `.attio-group-hover-underline:is(:where(.group):hover *) { --tw-duration: .3s; background-size: 100% 0.06em; transition-duration: 0.3s; }`
- `.group-hover\:block:is(:where(.group):hover *) { display: block; }`
- `.group-hover\:hidden:is(:where(.group):hover *) { display: none; }`
- `.group-hover\:translate-0:is(:where(.group):hover *) { --tw-translate-x: calc(var(--spacing) * 0); --tw-translate-y: calc(var(--spacing) * 0); translate: var(--tw-translate-x) var(--tw-translate-y); }`
- `.group-hover\:-translate-x-px:is(:where(.group):hover *) { --tw-translate-x: -1px; translate: var(--tw-translate-x) var(--tw-translate-y); }`
- `.group-hover\:translate-x-0:is(:where(.group):hover *) { --tw-translate-x: calc(var(--spacing) * 0); translate: var(--tw-translate-x) var(--tw-translate-y); }`
- `.group-hover\:translate-x-0\.5:is(:where(.group):hover *) { --tw-translate-x: calc(var(--spacing) * .5); translate: var(--tw-translate-x) var(--tw-translate-y); }`
- `.group-hover\:translate-x-0\.25:is(:where(.group):hover *) { --tw-translate-x: calc(var(--spacing) * .25); translate: var(--tw-translate-x) var(--tw-translate-y); }`
- `.group-hover\:translate-x-\[2\.5\%\]:is(:where(.group):hover *) { --tw-translate-x: 2.5%; translate: var(--tw-translate-x) var(--tw-translate-y); }`

## Sticky / fixed elements

| Element | Position | top | Size | Background | Backdrop filter |
|---|---|---|---|---|---|
| div | sticky | 0px | 1440×116 | #000000 @0 | none |
| div | sticky | 116px | 1440×784 | #000000 @0 | none |
| div | sticky | 116px | 1440×365 | #000000 @0 | none |
| div | sticky | 0px | 1440×900 | #000000 @0 | none |
| nav | sticky | 116px | 347×784 | #fafafb | none |
| div | sticky | 116px | 1390×784 | #000000 @0 | none |

## Transitions (property | duration | easing)

| Transition | Count |
|---|---|
| `background-size \| 0.4s \| cubic-bezier(0.65, 0, 0.35, 1)` | 40 |
| `color \| 0.15s \| cubic-bezier(0, 0, 0, 1)` | 37 |
| `opacity, transform \| 0.3s, 0.3s \| ease, ease` | 36 |
| `color, background-color, border-color, outline-color, text-d \| 0.2s \| cubic-bezier(0, 0, 0, 1)` | 32 |
| `color, background-color, border-color, outline-color, text-d \| 0.5s \| cubic-bezier(0, 0, 0, 1)` | 18 |
| `color, background-color, border-color, outline-color, text-d \| 0.3s \| cubic-bezier(0.2, 0, 0, 1)` | 17 |
| `color, background-color, border-color, outline-color, text-d \| 0.5s \| cubic-bezier(0.32, 0, 0.67, 0)` | 17 |
| `color, background-color, border-color, outline-color, text-d \| 0.15s \| cubic-bezier(0.4, 0, 0.2, 1)` | 8 |
| `color, background-color, border-color, outline-color, text-d \| 0.4s \| cubic-bezier(0.2, 0, 0, 1)` | 8 |
| `color, background-color, border-color, outline-color, text-d \| 0.3s \| cubic-bezier(0.4, 0, 0.2, 1)` | 7 |
| `all \| 0.5s \| ease` | 6 |
| `opacity \| 0.2s \| ease` | 6 |
| `opacity \| 0.2s \| cubic-bezier(0.4, 0, 0.2, 1)` | 6 |
| `color, background-color, border-color, outline-color, text-d \| 0.2s \| cubic-bezier(0.65, 0, 0.35, 1)` | 6 |
| `color \| 0.32s \| cubic-bezier(0.33, 1, 0.68, 1)` | 5 |
| `color, border-color, --button-primary-bg-from, --button-prim \| 0.3s \| cubic-bezier(0.2, 0, 0, 1)` | 4 |
| `transform, translate, scale, rotate \| 0.55s \| cubic-bezier(0.2, 0, 0, 1)` | 2 |
| `opacity \| 0.15s \| cubic-bezier(0.4, 0, 0.2, 1)` | 2 |

Easing curves:

| Easing | Count |
|---|---|
| `cubic-bezier(0, 0, 0, 1)` | 89 |
| `ease` | 86 |
| `cubic-bezier(0.65, 0, 0.35, 1)` | 46 |
| `cubic-bezier(0.2, 0, 0, 1)` | 34 |
| `cubic-bezier(0.4, 0, 0.2, 1)` | 24 |
| `cubic-bezier(0.32, 0, 0.67, 0)` | 17 |
| `cubic-bezier(0.33, 1, 0.68, 1)` | 6 |
| `ease-out` | 1 |

Durations:

| Duration | Count |
|---|---|
| `0.3s` | 103 |
| `0.2s` | 51 |
| `0.4s` | 49 |
| `0.15s` | 47 |
| `0.5s` | 42 |
| `0.32s` | 5 |
| `0.55s` | 2 |
| `0.22s` | 2 |
| `0.25s` | 1 |
| `0.26s` | 1 |

## CSS animations (name | duration | easing | iterations)

| Animation | Count |
|---|---|
| `enter \| 0.5s \| ease \| 1` | 6 |
| `pipeline-radar-ring-outer \| 3.6s \| ease-in-out \| infinite` | 1 |
| `pipeline-radar-ring-inner \| 3.6s \| ease-in-out \| infinite` | 1 |
| `pipeline-radar-bob \| 3.8s \| ease-in-out \| infinite` | 1 |
| `pipeline-radar-bob \| 4.15s \| ease-in-out \| infinite` | 1 |
| `pipeline-radar-bob \| 4.5s \| ease-in-out \| infinite` | 1 |
| `pipeline-radar-bob \| 4.85s \| ease-in-out \| infinite` | 1 |
| `signal-roller-roll \| 24s \| linear \| infinite` | 1 |

Keyframes defined:

- `target-highlight-fade: 0%, 30%{opacity: 1;} 100%{opacity: 0;}`
- `scroll-edge-reveal: 100%{opacity: 1;}`
- `spin: 100%{transform: rotate(360deg);}`
- `ping: 75%, 100%{opacity: 0; transform: scale(2);}`
- `pulse: 50%{opacity: 0.5;}`
- `enter: 0%{opacity: var(--tw-enter-opacity,1); transform: translate3d(var(--tw-en}`
- `exit: 100%{opacity: var(--tw-exit-opacity,1); transform: translate3d(var(--tw-exi}`
- `caret-blink: 0%{opacity: 1;} 100%{opacity: 0;}`
- `target-highlight: 0%{opacity: 1; transform: scaleX(0);} 30%{opacity: 1; transform: scaleX(1);} 100%{opacity: 0; transform: scaleX(1);}`
- `navigation-enter-from-right: 0%{opacity: 0; filter: blur(8px); transform: translate(200px);} 100%{opacity: 1; filter: blur(); transform: translate(0px);}`
- `navigation-enter-from-left: 0%{opacity: 0; filter: blur(8px); transform: translate(-200px);} 100%{opacity: 1; filter: blur(); transform: translate(0px);}`
- `navigation-exit-to-right: 0%{opacity: 1; filter: blur(); transform: translate(0px);} 100%{opacity: 0; filter: blur(8px); transform: translate(200px);}`
- `navigation-exit-to-left: 0%{opacity: 1; filter: blur(); transform: translate(0px);} 100%{opacity: 0; filter: blur(8px); transform: translate(-200px);}`
- `dialog-scale-in: 0%{opacity: 0; transform: scale(0.96);}`
- `dialog-scale-out: 100%{opacity: 0; transform: scale(0.96);}`
- `search-shine: 0%{transform: translate(-100%);} 100%{transform: translate(200%);}`
- `productivity-intro-width: 0%{opacity: 0.8; width: 0px;} 100%{opacity: 0.3; width: 100vw;}`
- `productivity-intro-height: 0%{opacity: 0.8; height: 0px;} 100%{height: var(--productivity-intro-height-to); opacity: 0.3;}`
- `slideDown: 0%{height: 0px;} 100%{height: var(--radix-accordion-content-height);}`
- `slideUp: 0%{height: var(--radix-accordion-content-height);} 100%{height: 0px;}`
- `infra-reveal-to-right: 0%{clip-path: inset(0px 100% 0px 0px);} 100%{clip-path: inset(0px);}`
- `infra-fade-in: 0%{opacity: 0;} 100%{opacity: 1;}`
- `swipe-out-left: 0%{transform: var(--y) translateX(var(--swipe-amount-x)); opacity: 1;} 100%{transform: var(--y) translateX(calc(var(--swipe-amount-x) - 100%)); op}`
- `swipe-out-right: 0%{transform: var(--y) translateX(var(--swipe-amount-x)); opacity: 1;} 100%{transform: var(--y) translateX(calc(var(--swipe-amount-x) + 100%)); op}`
- `swipe-out-up: 0%{transform: var(--y) translateY(var(--swipe-amount-y)); opacity: 1;} 100%{transform: var(--y) translateY(calc(var(--swipe-amount-y) - 100%)); op}`

## Recordings
- `raw/home-scroll-1440.webm`: scroll-through recording of the first page (local only, git-ignored)

## Other page: reporting
Reveals: 0 · libs: next, svgs · top transitions: `background-size | 0.4s | cubic-bezier(0.65, 0, 0.35, 1)`; `color | 0.15s | cubic-bezier(0, 0, 0, 1)`; `color, background-color, border-color, outline-color, text-d | 0.2s | cubic-bezier(0, 0, 0, 1)`

## Other page: workflows
Reveals: 0 · libs: next, canvases, svgs · top transitions: `background-size | 0.4s | cubic-bezier(0.65, 0, 0.35, 1)`; `color | 0.15s | cubic-bezier(0, 0, 0, 1)`; `color, background-color, border-color, outline-color, text-d | 0.6s | cubic-bezier(0.2, 0, 0, 1)`

## Other page: pricing
Reveals: 0 · libs: next, svgs · top transitions: `color, background-color, border-color, outline-color, text-d | 0.4s | cubic-bezier(0.4, 0, 0.2, 1)`; `background-size | 0.4s | cubic-bezier(0.65, 0, 0.35, 1)`; `color | 0.15s | cubic-bezier(0, 0, 0, 1)`
