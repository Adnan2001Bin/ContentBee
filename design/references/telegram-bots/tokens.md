# Telegram bot features (functional reference) · tokens

Computed styles captured 2026-12-07 at 1440 px from `https://core.telegram.org/bots/features`. **Internal analysis only. Never copy these values into ContentBee.**

## What stands out
Not a visual reference. ContentBee's simulator uses its own styling; only behaviour is taken from Telegram's documentation.

## Colour (home/main page)
Background colours, weighted by painted area:

| Background | Area weight |
|---|---|
| `#1c93e3 @0.08` | 2950 |
| `#ffffff` | 1728 |
| `#ffffff @0.84` | 75 |
| `#0088cc` | 30 |
| `#6d7782 @0.22` | 1 |

Text colours:

| Text colour | Count |
|---|---|
| `#333333` | 783 |
| `#0088cc` | 341 |
| `#c61717` | 62 |
| `#737c86` | 23 |
| `#546172` | 7 |

Borders:

| Border | Count |
|---|---|
| `60px #000000 @0` | 83 |
| `1px #000000 @0.06` | 12 |
| `1px #e8e8e8` | 1 |

Gradients:

| Gradient | Count |
|---|---|
| `radial-gradient(circle, #0088cc 0px, #0088cc 1.7px, #000000 @0 1.9px)` | 186 |

## Typography
Fonts loaded: _n/a_

| Font stack (text nodes) | Count |
|---|---|
| `-apple-system, BlinkMacSystemFont` | 1147 |
| `ui-monospace, SFMono-Regular` | 69 |

Type scale (first visible element of each kind):

| Element | Font | Size | Weight | Line height | Letter spacing | Colour | Case |
|---|---|---|---|---|---|---|---|
| h1 | -apple-system | 20px | 600 | 22px | normal | #333333 |  |
| h3 | -apple-system | 20px | 600 | 22px | normal | #333333 |  |
| h4 | -apple-system | 16px | 600 | 17.6px | normal | #333333 |  |
| p | -apple-system | 12px | 400 | 18px | normal | #333333 |  |
| button | -apple-system | 12px | 400 | 18px | normal | #8a939d |  |
| li | -apple-system | 15px | 500 | 18px | normal | #a2a2a2 |  |

Most used font sizes:

| Size | Count |
|---|---|
| `15px` | 1019 |
| `13.5px` | 62 |
| `16px` | 59 |
| `13px` | 33 |
| `20px` | 25 |
| `14px` | 17 |
| `12px` | 1 |

Weights:

| Weight | Count |
|---|---|
| `400` | 814 |
| `600` | 394 |
| `500` | 8 |

## Spacing, grid, containers
Max widths:

| max-width | Count |
|---|---|
| `800px` | 3 |
| `600px` | 2 |
| `100%` | 1 |
| `925px` | 1 |

Section padding (top / bottom) of full-width blocks:

| Padding | Count |
|---|---|
| `0px / 0px` | 2 |

Flex/grid gaps:

| Gap | Count |
|---|---|
| `20px` | 1 |

Grids:

| Grid | Count |
|---|---|
| `2 cols (800px wide)` | 1 |

## Radius

| border-radius | Count |
|---|---|
| `5px 8px 8px 5px` | 64 |
| `6px` | 24 |
| `8px` | 7 |

## Shadows

_none captured_

## Breakpoints (media queries in readable stylesheets)

| Media query | Rules |
|---|---|
| `(min-width: 1px)` | 15 |
| `(min-width: 768px)` | 13 |
| `(max-width: 767px)` | 6 |
| `(min-width: 1200px)` | 6 |
| `(min-width: 768px) and (max-width: 991px)` | 5 |
| `(min-width: 992px) and (max-width: 1199px)` | 5 |
| `print` | 5 |
| `(max-width: 0)` | 4 |
| `(max-width: 640px)` | 3 |
| `(min-width: 992px)` | 2 |
| `screen and (max-width: 767px)` | 1 |
| `(max-width: 480px) and (orientation: landscape)` | 1 |
| `(max-width: 720px)` | 1 |
| `(min-width: 801px)` | 1 |
| `(min-width: 670px)` | 1 |
| `(min-width: 800px)` | 1 |
| `(max-width: 595px)` | 1 |
| `only screen and (-webkit-min-device-pixel-ratio: 1.5), only screen and (-o-min-device-pixel-ratio: 3/2), only screen and (min--moz-device-pixel-ratio: 1.5), only screen and (min-device-pixel-ratio: 1.5)` | 1 |
| `only screen and (-webkit-min-device-pixel-ratio: 2.5), only screen and (-o-min-device-pixel-ratio: 3/2), only screen and (min--moz-device-pixel-ratio: 2.5), only screen and (min-device-pixel-ratio: 2.5)` | 1 |
| `(max-width: 1200px)` | 1 |
| `(max-width: 1000px)` | 1 |
| `(max-width: 480px)` | 1 |
| `(max-width: 340px)` | 1 |
| `(max-width: 320px)` | 1 |
| `(min-width: 1201px)` | 1 |

## CSS custom properties (selection)

| Variable | Value |
|---|---|
| `--text-color` | `var(--d-text)` |
| `--second-text-color` | `#7d7f81` |
| `--accent-btn-color` | `#1c93e3` |
| `--accent-color-hover` | `#1a8ad5` |
| `--body-bg` | `#000` |
| `--box-bg` | `#1e1e1e` |
| `--box-bg-blured` | `rgba(34, 34, 34, .84)` |
| `--tme-logo-color` | `#fff` |
| `--tme-desc-color` | `#84888C` |
| `--tme-table-bg-color` | `#212429` |
| `--tme-table-border-color` | `#33373d` |
| `--tme-table-head-color` | `#262a2e` |
| `--tme-table-accent-color` | `#30aafd` |
| `--tme-table-accent-bg-color` | `#23313e` |
| `--accent-link-color` | `#3ca1eb` |
| `--native-font` | `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, ` |
| `--native-mono-font` | `ui-monospace, "SFMono-Regular", "SF Mono", Consolas, "Liberation Mono", Menlo, m` |
| `--doc-font-size` | `15px` |
| `--doc-space` | `16px` |
| `--side-nav-font-size` | `13px` |
| `--bullet-color` | `var(--d-accent-bright)` |
| `--d-bg` | `#17212b` |
| `--d-text` | `#e9edf1` |
| `--d-text-muted` | `#828d99` |
| `--d-accent` | `#3390ec` |
| `--d-accent-bright` | `#5eb0f3` |
| `--d-accent-soft` | `color-mix(in srgb, var(--d-accent) 16%, transparent)` |
| `--bg-color` | `var(--d-surface)` |
