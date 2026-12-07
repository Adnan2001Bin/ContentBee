# Telegram bot features (functional reference) · motion and interaction

Probed 2026-12-07 at 1440 px: computed transitions/animations, a scroll-reveal probe (style before vs. after scrolling into view), a hover probe on visible controls, and the readable CSS. **Internal analysis only.**

## What stands out
Behaviour that matters: a tap on an inline button sends a callback, and the bot **edits the same message** (buttons can change or disappear) instead of posting a new one; a loading state shows on the tapped button until the bot answers.

## Libraries / platform detected
`videos: 33` · `canvases: 1`

## Scroll reveals (0 elements changed after scrolling into view)

_none captured_

## Hover (probed)

_none captured_

:hover rules in CSS (sample):

- `a:active, a:hover { outline: 0px; }`
- `a:hover, a:focus { color: rgb(46, 135, 202); text-decoration: underline; }`
- `a.text-primary:hover { color: rgb(48, 113, 169); }`
- `a.text-success:hover { color: rgb(43, 84, 44); }`
- `a.text-info:hover { color: rgb(36, 82, 105); }`
- `a.text-warning:hover { color: rgb(102, 81, 44); }`
- `a.text-danger:hover { color: rgb(132, 53, 52); }`
- `a.bg-primary:hover { background-color: rgb(48, 113, 169); }`
- `a.bg-success:hover { background-color: rgb(193, 226, 179); }`
- `a.bg-info:hover { background-color: rgb(175, 217, 238); }`
- `a.bg-warning:hover { background-color: rgb(247, 236, 181); }`
- `a.bg-danger:hover { background-color: rgb(228, 185, 185); }`
- `.table-hover > tbody > tr:hover > td, .table-hover > tbody > tr:hover > th { background-color: rgb(245, 245, 245); }`
- `.table-hover > tbody > tr > td.active:hover, .table-hover > tbody > tr > th.acti { background-color: rgb(232, 232, 232); }`
- `.table-hover > tbody > tr > td.success:hover, .table-hover > tbody > tr > th.suc { background-color: rgb(208, 233, 198); }`

## Sticky / fixed elements

| Element | Position | top | Size | Background | Backdrop filter |
|---|---|---|---|---|---|
| button | fixed | 0px | 54×52 | #000000 @0 | none |
| div | fixed | 0px | 1440×52 | #ffffff @0.84 | blur(25px) |
| div | fixed | 72px | 240×676 | #000000 @0 | none |
| a | fixed | 50px | 320×850 | #000000 @0 | none |

## Transitions (property | duration | easing)

| Transition | Count |
|---|---|
| `opacity \| 0.15s \| ease-in-out` | 83 |
| `color, background-color, font-weight \| 0.18s, 0.18s, 0.18s \| ease, ease, ease` | 24 |
| `opacity \| 0.15s \| ease` | 1 |
| `margin-top, height \| 0.2s, 0.2s \| cubic-bezier(0.4, 0, 0.2, 1), cubic-bezier(0.4, 0,` | 1 |
| `opacity \| 0.2s \| ease-in-out` | 1 |
| `background \| 0.2s \| ease-in-out` | 1 |

Easing curves:

| Easing | Count |
|---|---|
| `ease-in-out` | 85 |
| `ease` | 73 |
| `cubic-bezier(0.4, 0, 0.2, 1)` | 2 |

Durations:

| Duration | Count |
|---|---|
| `0.15s` | 84 |
| `0.18s` | 72 |
| `0.2s` | 4 |

## CSS animations (name | duration | easing | iterations)

_none captured_

Keyframes defined:

- `t-logo-play: 0%{background-position: 0% 0%;} 100%{background-position: 100% 0%;}`
- `t-logo-play: 0%{background-position: 0% 0%;} 100%{background-position: 100% 0%;}`
- `dotty: 0%, 100%{content: "";} 25%{content: ".";} 50%{content: "..";} 75%{content: "...";}`
- `dotty: 0%, 100%{content: "";} 25%{content: ".";} 50%{content: "..";} 75%{content: "...";}`
- `bg-motion: 20%{transform: translateX(0px);} 25%{transform: translateX(-10px);} 35%{transform: translateX(10px);} 40%{transform: translateX(0px);}`
- `bg-motion: 20%{transform: translateX(0px);} 25%{transform: translateX(-10px);} 35%{transform: translateX(10px);} 40%{transform: translateX(0px);}`
- `bg-move: 0%{background-position: -500px 0px;} 100%{background-position: 1000px 0px;}`
- `bg-move: 0%{background-position: -500px 0px;} 100%{background-position: 1000px 0px;}`
- `play18: 0%{transform: translateX(0px);} 100%{transform: translateX(-432px);}`
- `play18: 0%{transform: translateX(0px);} 100%{transform: translateX(-432px);}`
- `play30: 0%{transform: translateX(0px);} 100%{transform: translateX(-720px);}`
- `play30: 0%{transform: translateX(0px);} 100%{transform: translateX(-720px);}`
- `tt-icon-out: 100%{opacity: 0; transform: rotate(-90deg) scale(0.5);}`
- `tt-icon-in: 0%{opacity: 0; transform: rotate(90deg) scale(0.5);}`

## Recordings
- `raw/bot-features-scroll-1440.webm`: scroll-through recording of the first page (local only, git-ignored)
