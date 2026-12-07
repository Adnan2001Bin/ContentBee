# Ocoya · motion and interaction

Probed 2026-12-07 at 1440 px: computed transitions/animations, a scroll-reveal probe (style before vs. after scrolling into view), a hover probe on visible controls, and the readable CSS. **Internal analysis only.**

## What stands out
- Ambient loops: twinkling stars, bobbing 3D mascots, a dot moving along a workflow line (3.6–12s ease-in-out infinite).
- Festive-offer marquee bar at the top; rotating words in the hero H1 (social media / SEO / email).
- Reveals are simple opacity fades. Lots of motion, but decorative rather than explanatory.

## Libraries / platform detected
`next` · `videos: 4` · `svgs: 229`

## Scroll reveals (9 elements changed after scrolling into view)

| Element | Text | Changed | Opacity | Transform | Transition / animation |
|---|---|---|---|---|---|
| img |  | transform | 1→1 | matrix(1, 0, 0, 1, 0, 488.25) → matrix(1, 0, 0, 1, 0, 0) | all |
| img |  | transform | 1→1 | matrix(1, 0, 0, 1, 0, -0.31003 → matrix(1, 0, 0, 1, 0, -0.63375 | all |
| img |  | opacity | 1→0 | none → none | all |
| img |  | opacity | 0→1 | none → none | all |
| p | Tip #1: buy whole bean, grind fresh | opacity, transform | 1→0 | none → matrix(1, 0, 0, 1, 0, 4) | all |
| p | Summer just landed on the menu ☀️ Fresh, | opacity, transform | 0.590384→0 | matrix(1, 0, 0, 1, 0, 2.45769) → matrix(1, 0, 0, 1, 0, 6) | all |
| img |  | opacity, transform | 1→0 | matrix(1.04369, 0, 0, 1.04369, → matrix(1, 0, 0, 1, 0, 0) | all |
| img |  | opacity, transform | 0→0.642239 | matrix(1.08, 0, 0, 1.08, 0, 0) → matrix(1.07851, 0, 0, 1.07851, | all |
| img |  | transform | 1→1 | matrix(1, 0, 0, 1, 0, 488.25) → matrix(1, 0, 0, 1, 0, 0) | all |

## Hover (probed)

| Control | Change | Transition |
|---|---|---|
| Features | color: rgb(212, 212, 216) → rgb(255, 255, 255) | color 0.15s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.15s cubic-bezier(0. |
| Integrations | color: rgb(212, 212, 216) → rgb(255, 255, 255) | color 0.15s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.15s cubic-bezier(0. |
| Resources | color: rgb(212, 212, 216) → rgb(255, 255, 255) | color 0.15s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.15s cubic-bezier(0. |
| Pricing | color: rgb(212, 212, 216) → rgb(255, 255, 255) | color 0.15s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.15s cubic-bezier(0. |
| Login | color: rgb(212, 212, 216) → rgb(255, 255, 255) | all |
| Try free | bg: rgb(255, 255, 255) → rgb(228, 228, 231) | color 0.16s ease-out, background-color 0.16s ease-out, border-color 0.16s ease-o |

:hover rules in CSS (sample):

- `.prose-blog a:hover { text-decoration-color: rgb(var(--ink) / 1); }`
- `.prose-blog a:hover:is(.dark *) { text-decoration-color: rgb(255, 255, 255); }`
- `.hover\:\!z-20:hover { z-index: 20 !important; }`
- `.hover\:z-10:hover { z-index: 10; }`
- `.hover\:-translate-y-0\.5:hover { --tw-translate-y: -.125rem; transform: translate(var(--tw-translate-x), var(--tw-translate-y)) rotate(var(--tw-rotate)) skewX(var(--tw-skew-x)) skewY(var(--tw-s }`
- `.hover\:-translate-y-1:hover { --tw-translate-y: -.25rem; transform: translate(var(--tw-translate-x), var(--tw-translate-y)) rotate(var(--tw-rotate)) skewX(var(--tw-skew-x)) skewY(var(--tw-sk }`
- `.hover\:scale-\[1\.015\]:hover { --tw-scale-x: 1.015; --tw-scale-y: 1.015; transform: translate(var(--tw-translate-x), var(--tw-translate-y)) rotate(var(--tw-rotate)) skewX(var(--tw-skew-x)) sk }`
- `.hover\:border-cyan-300:hover { --tw-border-opacity: 1; border-color: rgb(103 232 249/var(--tw-border-opacity,1)); }`
- `.hover\:border-indigo-300:hover { --tw-border-opacity: 1; border-color: rgb(165 180 252/var(--tw-border-opacity,1)); }`
- `.hover\:border-ink\/30:hover { border-color: rgb(var(--ink) / .3); }`
- `.hover\:border-lime-500:hover { --tw-border-opacity: 1; border-color: rgb(132 204 22/var(--tw-border-opacity,1)); }`
- `.hover\:border-pink-300:hover { --tw-border-opacity: 1; border-color: rgb(249 168 212/var(--tw-border-opacity,1)); }`
- `.hover\:border-violet-300:hover { --tw-border-opacity: 1; border-color: rgb(196 181 253/var(--tw-border-opacity,1)); }`
- `.hover\:border-white\/25:hover { border-color: rgba(255, 255, 255, 0.25); }`
- `.hover\:border-zinc-200:hover { --tw-border-opacity: 1; border-color: rgb(var(--zinc-200) / var(--tw-border-opacity,1)); }`

## Sticky / fixed elements

| Element | Position | top | Size | Background | Backdrop filter |
|---|---|---|---|---|---|
| header | sticky | 0px | 1440×65 | #09090b @0.5 | blur(24px) saturate(1.5) |

## Transitions (property | duration | easing)

| Transition | Count |
|---|---|
| `color, background-color, border-color, text-decoration-color \| 0.15s \| cubic-bezier(0.4, 0, 0.2, 1)` | 115 |
| `opacity \| 0.15s \| cubic-bezier(0.4, 0, 0.2, 1)` | 49 |
| `color, background-color, border-color, text-decoration-color \| 0.16s \| ease-out` | 15 |
| `opacity \| 0.25s \| ease` | 4 |
| `transform \| 0.5s \| cubic-bezier(0, 0, 0.2, 1)` | 4 |
| `transform \| 0.2s \| cubic-bezier(0.4, 0, 0.2, 1)` | 3 |
| `transform \| 0.15s \| cubic-bezier(0.4, 0, 0.2, 1)` | 3 |
| `transform, box-shadow \| 0.25s, 0.25s \| ease, ease` | 3 |
| `box-shadow \| 0.15s \| cubic-bezier(0.4, 0, 0.2, 1)` | 2 |
| `color, background-color, border-color, text-decoration-color \| 0.2s \| cubic-bezier(0.4, 0, 0.2, 1)` | 1 |
| `width \| 0.7s \| cubic-bezier(0.65, 0, 0.2, 1)` | 1 |

Easing curves:

| Easing | Count |
|---|---|
| `cubic-bezier(0.4, 0, 0.2, 1)` | 173 |
| `ease-out` | 15 |
| `ease` | 10 |
| `cubic-bezier(0, 0, 0.2, 1)` | 4 |
| `cubic-bezier(0.65, 0, 0.2, 1)` | 1 |

Durations:

| Duration | Count |
|---|---|
| `0.15s` | 169 |
| `0.16s` | 15 |
| `0.25s` | 10 |
| `0.2s` | 4 |
| `0.5s` | 4 |
| `0.7s` | 1 |

## CSS animations (name | duration | easing | iterations)

| Animation | Count |
|---|---|
| `home-module__o_Q2AG__home-twinkle \| 3.6s \| ease-in-out \| infinite` | 44 |
| `showcase-sparkles-module__4XiSiW__tw-star \| 4.5s \| ease-in-out \| infinite` | 19 |
| `home-module__o_Q2AG__home-bob \| 5.5s \| ease-in-out \| infinite` | 18 |
| `bento-space-module__r8s1Aq__tw \| 5s \| ease-in-out \| infinite` | 10 |
| `showcase-module__ktn5Fa__sc-dot \| 12s \| ease-out \| infinite` | 9 |
| `pillar-module__WDrrTa__ps-ico \| 12s \| ease-in-out \| infinite` | 7 |
| `bento-live-module__aHDwGG__grow \| 6s \| cubic-bezier(0.3, 1.2, 0.5, 1) \| infinite` | 7 |
| `pillar-module__WDrrTa__ps-pop \| 12s \| ease-out \| infinite` | 6 |
| `bento-live-module__aHDwGG__snap \| 7s \| cubic-bezier(0.3, 1.5, 0.5, 1) \| infinite` | 6 |
| `showcase-sparkles-module__4XiSiW__tw-sparkle \| 5s \| ease-in-out \| infinite` | 5 |
| `ocoya-pop \| 4.5s \| ease-in-out \| infinite` | 5 |
| `bento-live-module__aHDwGG__drop \| 8s \| cubic-bezier(0.3, 1.4, 0.5, 1) \| infinite` | 5 |
| `why-module__Bvppla__w-stamp \| 12s \| ease-out \| infinite` | 5 |
| `why-module__Bvppla__w-r1 \| 12s \| ease-out \| infinite` | 5 |
| `why-module__Bvppla__w-r2 \| 12s \| ease-out \| infinite` | 5 |
| `why-module__Bvppla__w-r3 \| 12s \| ease-out \| infinite` | 5 |
| `home-module__o_Q2AG__home-reveal \| 12s \| ease-out \| infinite` | 5 |
| `ocoya-float \| 5s \| ease-in-out \| infinite` | 4 |

Keyframes defined:

- `float-a: 0%, 100%{transform: translate(0px, 0px) rotate(-3deg);} 50%{transform: translate(6px, -14px) rotate(3deg);}`
- `float-b: 0%, 100%{transform: translate(0px, 0px) rotate(4deg);} 33%{transform: translate(-8px, -8px) rotate(-2deg);} 66%{transform: translate(5px, -16px) rotate(6deg);}`
- `float-c: 0%, 100%{transform: translate(0px, 0px) scale(1);} 50%{transform: translate(-10px, 10px) scale(1.04);}`
- `invite-backdrop: 0%{opacity: 0;} 100%{opacity: 1;}`
- `invite-card: 0%{opacity: 0; transform: translateY(28px) scale(0.94);} 60%{opacity: 1; transform: translateY(-4px) scale(1.01);} 100%{opacity: 1; transform: translateY(0px) scale(1);}`
- `invite-mascot: 0%{opacity: 0; transform: translateY(40px) scale(0.6) rotate(-8deg);} 55%{opacity: 1; transform: translateY(-10px) scale(1.06) rotate(3deg);} 100%{opacity: 1; transform: translateY(0px) scale(1) rotate(0deg);}`
- `invite-rise: 0%{opacity: 0; transform: translateY(10px);} 100%{opacity: 1; transform: translateY(0px);}`
- `invite-shine: 0%{transform: translate(-120%) skew(-20deg);} 100%{transform: translate(320%) skew(-20deg);}`
- `marquee: 0%{transform: translate(0px);} 100%{transform: translate(-50%);}`
- `mascot-bob: 0%, 100%{transform: translateY(0px);} 50%{transform: translateY(-8px);}`
- `pulse: 50%{opacity: 0.5;}`
- `ocoya-ring-fill: 0%{stroke-dashoffset: 126px;} 50%, 100%{stroke-dashoffset: 18px;}`
- `ocoya-approve: 0%, 28%{opacity: 0; transform: scale(0.5);} 38%, 88%{opacity: 1; transform: scale(1);} 98%, 100%{opacity: 0; transform: scale(0.8);}`
- `ocoya-land: 0%, 6%{opacity: 0; transform: translateY(-18px) scale(0.85);} 20%, 86%{opacity: 1; transform: none;} 96%, 100%{opacity: 0; transform: translateY(0px) scale(0.95);}`
- `ocoya-float: 0%, 100%{transform: translateY(0px);} 50%{transform: translateY(-6px);}`
- `ocoya-drift: 0%, 100%{transform: translate(0px, 0px);} 50%{transform: translate(4px, -8px);}`
- `ocoya-blink: 0%, 100%{opacity: 1;} 50%{opacity: 0;}`
- `ocoya-ring: 0%{opacity: 0.55; transform: scale(0.7);} 80%, 100%{opacity: 0; transform: scale(1.9);}`
- `ocoya-fill: 0%, 8%{width: 4%;} 55%, 100%{width: var(--to,92%);}`
- `ocoya-sweep: 0%{transform: translate(-120%);} 60%, 100%{transform: translate(320%);}`
- `ocoya-draw: 0%{stroke-dashoffset: var(--len,300);} 45%, 100%{stroke-dashoffset: 0;}`
- `ocoya-type: 0%, 6%{width: 0px;} 55%, 92%{width: 100%;} 100%{width: 0px;}`
- `ocoya-rise: 0%, 100%{opacity: 0.55; transform: translateY(3px);} 50%{opacity: 1; transform: translateY(-3px);}`
- `ocoya-scroll-y: 0%{transform: translateY(0px);} 100%{transform: translateY(-50%);}`
- `ocoya-flow: 100%{stroke-dashoffset: -24px;}`

## Recordings
- `raw/home-scroll-1440.webm`: scroll-through recording of the first page (local only, git-ignored)

## Other page: social
Reveals: 10 · libs: next, svgs · top transitions: `color, background-color, border-color, text-decoration-color | 0.15s | cubic-bezier(0.4, 0, 0.2, 1)`; `opacity, stroke, stroke-width | 0.25s, 0.25s, 0.25s | ease, ease, ease`; `filter | 0.25s | ease`

## Other page: campaigns
Reveals: 13 · libs: next, svgs · top transitions: `color, background-color, border-color, text-decoration-color | 0.15s | cubic-bezier(0.4, 0, 0.2, 1)`; `margin-top | 0.25s | cubic-bezier(0.77, 0, 0.175, 1)`; `border-color, box-shadow | 0.25s, 0.25s | ease, ease`

## Other page: telegram
Reveals: 22 · libs: next, svgs · top transitions: `color, background-color, border-color, text-decoration-color | 0.15s | cubic-bezier(0.4, 0, 0.2, 1)`; `transform, box-shadow, border-color, color | 0.18s, 0.25s, 0.25s, 0.2s | ease, ease, ease, ease`; `left, top, width, height, transform, border-radius, border-w | 0.8s, 0.8s, 0.8s, 0.8s, 0.8s, 0.8s, 0.8s | cubic-bezier(0.22, 1, 0.36, 1), cubic-bezier(0.22,`

## Other page: pricing
Reveals: 0 · libs: next, svgs · top transitions: `color, background-color, border-color, text-decoration-color | 0.15s | cubic-bezier(0.4, 0, 0.2, 1)`; `opacity | 0.15s | cubic-bezier(0.4, 0, 0.2, 1)`; `transform | 0.15s | cubic-bezier(0.4, 0, 0.2, 1)`
