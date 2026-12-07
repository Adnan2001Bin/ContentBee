# Peec AI · motion and interaction

Probed 2026-12-07 at 1440 px: computed transitions/animations, a scroll-reveal probe (style before vs. after scrolling into view), a hover probe on visible controls, and the readable CSS. **Internal analysis only.**

## What stands out
- Entrances: `hx-rise` 0.9s and card-in 0.52–0.71s on `cubic-bezier(0.22,1,0.36,1)` (ease-out-quint); text fades in with opacity + blur.
- Hover uses a **spring-like `linear()` easing** (0.42s) for button backgrounds: tiny, but it makes controls feel physical.
- Charts trace in (`stage-trace` 2s ease-in-out).

## Libraries / platform detected
`next` · `videos: 1` · `canvases: 1` · `svgs: 153`

## Scroll reveals (10 elements changed after scrolling into view)

| Element | Text | Changed | Opacity | Transform | Transition / animation |
|---|---|---|---|---|---|
| p | What to do | opacity, filter | 0→1 | none → none | all |
| p | Impacted prompts | opacity, filter | 0→1 | none → none | all |
| p | What are the best modern CRM platforms t | opacity, filter | 0→1 | none → none | all |
| p | What are the most flexible, data-driven  | opacity, filter | 0→1 | none → none | all |
| p | Recommend the best CRM platforms that of | opacity, filter | 0→1 | none → none | all |
| p | Find me software platforms that integrat | opacity, filter | 0→1 | none → none | all |
| p | How does Attio compare to Salesforce for | opacity, filter | 0→1 | none → none | all |
| p | Triaging a new action | opacity | 0→1 | none → none | all |
| p | Get visibility by AI model | opacity | 0→1 | none → none | all |
| p | Monthly AEO visibility | opacity | 0→1 | none → none | all |

## Hover (probed)

| Control | Change | Transition |
|---|---|---|
| Product | bg: rgba(0, 0, 0, 0) → rgba(224, 224, 224, 0.5); color: rgba(23, 23, 23, 0.8) → #171717; border: rgba(23, 23, 23, 0.8) → #171717 | background-color 0.42s linear(0 0%, 0.0246 2.5%, 0.0865 5%, 0.1711 7.5%, 0.2674  |

:hover rules in CSS (sample):

- `.exs1Oq_link:hover { text-decoration-color: var(--color-ink); }`
- `.exs1Oq_pillOutlined:hover { border-color: var(--color-ink); }`
- `.exs1Oq_pillFilled:hover { background-color: var(--color-ink-hover); }`
- `.exs1Oq_manage:hover { color: var(--color-ink); }`
- `.OcGFDW_inverse:hover .OcGFDW_fill { background-color: var(--color-white-a95); }`
- `.OcGFDW_primary:hover { background-color: var(--color-ink-hover); }`
- `.OcGFDW_secondary.OcGFDW_md:hover, .OcGFDW_secondary.OcGFDW_lg:hover, .OcGFDW_se { background: var(--gradient-border-control-hover); }`
- `.OcGFDW_secondary.OcGFDW_md:hover { background: var(--gradient-border-control-hover); }`
- `.OcGFDW_secondary.OcGFDW_sm:hover { background: var(--gradient-border-control-strong); }`
- `.OcGFDW_secondary.OcGFDW_sm:hover .OcGFDW_fill { background-color: var(--color-white); }`
- `.OcGFDW_secondary:hover .OcGFDW_label, .OcGFDW_pill:hover .OcGFDW_label { opacity: 1; }`
- `.OcGFDW_secondary:hover .OcGFDW_lineArrow { opacity: var(--opacity-label-hover); }`
- `.OcGFDW_secondary:hover .OcGFDW_markerSquare, .OcGFDW_hollow:hover .OcGFDW_marke { background: var(--gradient-marker-active); opacity: 1; }`
- `.OcGFDW_secondary:hover .OcGFDW_markerSquareFill, .OcGFDW_hollow:hover .OcGFDW_m { background-color: var(--color-green-500); }`
- `.OcGFDW_hollow:hover { background-color: var(--color-white-a8); background-image: var(--gradient-border-hollow-hover); }`

## Sticky / fixed elements

| Element | Position | top | Size | Background | Backdrop filter |
|---|---|---|---|---|---|
| header | sticky | 0px | 1440×96 | #f7f7f7 | none |
| h2 | sticky | 120px | 592×110 | #000000 @0 | none |
| nav | sticky | auto | 1440×72 | #000000 @0 | none |

## Transitions (property | duration | easing)

| Transition | Count |
|---|---|
| `opacity \| 0.2s \| cubic-bezier(0.22, 1, 0.36, 1)` | 50 |
| `color \| 0.16s \| cubic-bezier(0.22, 1, 0.36, 1)` | 30 |
| `rotate \| 0.7s \| cubic-bezier(0.22, 1, 0.36, 1)` | 20 |
| `background-color \| 0.3s \| cubic-bezier(0.22, 1, 0.36, 1)` | 17 |
| `transform, opacity, box-shadow \| 0.9s, 0.6s, 0.9s \| cubic-bezier(0.65, 0, 0.35, 1), cubic-bezier(0.22,` | 12 |
| `color \| 0.2s \| cubic-bezier(0.22, 1, 0.36, 1)` | 10 |
| `color \| 0.35s \| cubic-bezier(0.22, 1, 0.36, 1)` | 10 |
| `background-color \| 0.2s \| cubic-bezier(0.22, 1, 0.36, 1)` | 9 |
| `background-color, opacity \| 0.42s \| linear(0 0%, 0.0246 2.5%, 0.0865 5%, 0.1711 7.5%, ` | 8 |
| `opacity \| 0.12s \| cubic-bezier(0, 0, 0.58, 1)` | 8 |
| `translate \| 0.2s \| cubic-bezier(0.22, 1, 0.36, 1)` | 8 |
| `padding-block-end \| 0.32s \| cubic-bezier(0.22, 1, 0.36, 1)` | 8 |
| `opacity \| 0.15s \| cubic-bezier(0.22, 1, 0.36, 1)` | 8 |
| `color \| 0.15s \| cubic-bezier(0.22, 1, 0.36, 1)` | 7 |
| `translate, opacity \| 0.2s, 0.2s \| cubic-bezier(0.22, 1, 0.36, 1), cubic-bezier(0.22,` | 6 |
| `color \| 0.4s \| cubic-bezier(0.22, 1, 0.36, 1)` | 6 |
| `opacity \| 0.6s \| cubic-bezier(0.22, 1, 0.36, 1)` | 6 |
| `background-color, color \| 0.42s \| linear(0 0%, 0.0246 2.5%, 0.0865 5%, 0.1711 7.5%, ` | 5 |

Easing curves:

| Easing | Count |
|---|---|
| `cubic-bezier(0.22, 1, 0.36, 1)` | 299 |
| `cubic-bezier(0.77, 0, 0.175, 1)` | 38 |
| `cubic-bezier(0.65, 0, 0.35, 1)` | 24 |
| `cubic-bezier(0, 0, 0.58, 1)` | 16 |
| `linear(0 0%, 0.0246 2.5%, 0.0865 5%, 0.1711 7.5%, 0.2674 10%, 0.3673 12.5%, 0.465 15%, 0.5567 17.5%, 0.64 20%, 0.7137 22.5%, 0.7775 25%, 0.8315 27.5%, 0.8763 30%, 0.9127 32.5%, 0.9417 35%, 0.9643 37.5%, 0.9814 40%, 0.994 42.5%, 1.0029 45%, 1.0089 47.5%, 1.0125 50%, 1.0145 52.5%, 1.0152 55%, 1.0149 57.5%, 1.0141 60%, 1.0128 62.5%, 1.0114 65%, 1.0099 67.5%, 1.0084 70%, 1.007 72.5%, 1.0057 75%, 1.0045 77.5%, 1.0035 80%, 1.0027 82.5%, 1.002 85%, 1.0014 87.5%, 1.001 90%, 1.0006 92.5%, 1.0003 95%, 1.0001 97.5%, 1 100%)` | 14 |
| `cubic-bezier(0.4, 0, 0.2, 1)` | 12 |
| `ease` | 10 |
| `cubic-bezier(0.33, 1, 0.68, 1)` | 9 |

Durations:

| Duration | Count |
|---|---|
| `0.2s` | 118 |
| `0.3s` | 55 |
| `0.16s` | 34 |
| `0.6s` | 25 |
| `0.15s` | 24 |
| `0.9s` | 24 |
| `0.7s` | 22 |
| `0.12s` | 19 |
| `0.24s` | 17 |
| `0.42s` | 14 |

## CSS animations (name | duration | easing | iterations)

| Animation | Count |
|---|---|
| `hx-rise \| 0.9s \| cubic-bezier(0.22, 1, 0.36, 1) \| 1` | 19 |
| `_8syHjq_card-in \| 0.71s \| cubic-bezier(0.22, 1, 0.36, 1) \| 1` | 6 |
| `_8syHjq_card-in \| 0.52s \| cubic-bezier(0.22, 1, 0.36, 1) \| 1` | 5 |
| `evK5qa_papers-in \| 0.71s \| cubic-bezier(0.22, 1, 0.36, 1) \| 1` | 5 |
| `stage-trace \| 2s \| cubic-bezier(0.65, 0, 0.35, 1) \| 1` | 4 |
| `hx-shade-in \| 1.6s \| cubic-bezier(0.33, 1, 0.68, 1) \| 1` | 1 |
| `hx-rise-sharp \| 1.2s \| cubic-bezier(0.22, 1, 0.36, 1) \| 1` | 1 |
| `fadeIn \| 0.24s \| cubic-bezier(0.22, 1, 0.36, 1) \| 1` | 1 |
| `_8syHjq_panel-tint \| 0.52s \| cubic-bezier(0.22, 1, 0.36, 1) \| 1` | 1 |
| `_8syHjq_piece-in \| 0.52s \| cubic-bezier(0.22, 1, 0.36, 1) \| 1` | 1 |
| `_8syHjq_curve-in \| 0.71s \| cubic-bezier(0.33, 1, 0.68, 1) \| 1` | 1 |

Keyframes defined:

- `EKo7za_name-glide: 0%{translate: calc(-50% - 40px);}`
- `EKo7za_name-show: 0%{opacity: 0;}`
- `_8syHjq_logo-in: 0%{opacity: 0; transform: scale(0.6);}`
- `_8syHjq_sweep: 0%{mask-position: 100% 0px;} 100%{mask-position: 0px 0px;}`
- `_8syHjq_pulse: 0%{opacity: 0.35; transform: scale(1);} 70%, 100%{opacity: 0; transform: scale(3);}`
- `_8syHjq_card-in: 0%{opacity: 0; translate: 0 var(--card-rise,var(--space-8));}`
- `_8syHjq_curve-in: 0%{clip-path: inset(-10% 100% -10% -10%); opacity: 0;} 100%{clip-path: inset(-10%);}`
- `_8syHjq_panel-tint: 0%{background-color: rgba(0, 0, 0, 0);}`
- `_8syHjq_piece-in: 0%{opacity: 0;}`
- `evK5qa_pen-write: 100%{stroke-dashoffset: 0;}`
- `evK5qa_papers-in: 0%{opacity: 0; translate: 0 var(--space-24);}`
- `vt0jea_ticker-left: 0%{transform: translate(0px);} 100%{transform: translate(-100%);}`
- `vt0jea_ticker-right: 0%{transform: translate(-100%);} 100%{transform: translate(0px);}`
- `wipe: 0%{background-position: 130% 0px;} 100%{background-position: -30% 0px;}`
- `shimmer: 0%{background-position: 100% 0px;} 100%{background-position: -120% 0px;}`
- `blink: 50%{opacity: 0;}`
- `launch: 100%{opacity: 0; transform: translateY(-10px);}`
- `fadeIn: 0%{opacity: 0;} 100%{opacity: 1;}`
- `press: 45%{transform: scale(0.94);} 100%{transform: scale(1);}`
- `land: 0%{opacity: 0; transform: translateY(40px) scale(0.96);} 100%{opacity: 1; transform: none;}`
- `menu-in: 0%{opacity: 0; transform: scale(0.95);} 100%{opacity: 1; transform: none;}`
- `rise: 0%{opacity: 0; transform: translateY(6px);} 100%{opacity: 1; transform: none;}`
- `mpulse: 0%{stroke-dashoffset: 0.045px;} 100%{stroke-dashoffset: -1.08px;}`
- `mfloat: 0%{translate: -2px -3px;} 50%{translate: 2px 1px;} 100%{translate: -1px 3px;}`
- `wfsweep: 0%{mask-position: 100% 0px;} 100%{mask-position: 0px 0px;}`

## Recordings
- `raw/home-scroll-1440.webm`: scroll-through recording of the first page (local only, git-ignored)

## Other page: ai-visibility
Reveals: 0 · libs: next, svgs · top transitions: `opacity | 0.2s | cubic-bezier(0.22, 1, 0.36, 1)`; `color | 0.16s | cubic-bezier(0.22, 1, 0.36, 1)`; `background-color, opacity | 0.42s | linear(0 0%, 0.0246 2.5%, 0.0865 5%, 0.1711 7.5%, `

## Other page: pricing
Reveals: 0 · libs: next, svgs · top transitions: `color | 0.16s | cubic-bezier(0.22, 1, 0.36, 1)`; `opacity, transform | 0.2s | ease`; `background-color, opacity | 0.42s | linear(0 0%, 0.0246 2.5%, 0.0865 5%, 0.1711 7.5%, `
