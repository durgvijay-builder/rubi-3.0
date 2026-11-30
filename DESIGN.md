# Design System — R.U.B.I.

Visual tokens only. How speech, tasks, and reminders behave is in [README.md](README.md).

Mood: calm, clean, soft, editorial. Paper, one teal, one primary typeface.

## Colour Tokens

All colours are declared as CSS custom properties on `:root` (`html[data-theme="light"]`) and `html[data-theme="dark"]`. Themes support `Light`, `Dark`, and `System` via the `data-theme` attribute on `<html>`. No literal colour values appear outside the token definitions.

| Token | Light | Dark | Role |
| :--- | :--- | :--- | :--- |
| `--canvas` | `#f3f6f6` | `#121a1c` | Floating content pane background |
| `--canvas-soft` | `#eaeff0` | `#0c1315` | Shell backdrop, sidebar, top bar |
| `--surface` | `#ffffff` | `#1a2326` | Cards, inputs, dialogs, elevated sheets |
| `--surface-strong` | `#ebf0f1` | `#263134` | Hover surfaces, segmented track, secondary controls |
| `--surface-muted` | `#f5f8f8` | `#1e282b` | Subtle table/list fills, skeleton base, quiet wells |
| `--ink` | `#1b292e` | `#e4ebeb` | Headings, primary button fill, high-emphasis icons |
| `--body` | `#3d494d` | `#bfcacb` | Primary body copy |
| `--muted` | `#616d70` | `#94a1a4` | Secondary labels, captions, timestamps |
| `--hairline` | `#e3e8e8` | `#273133` | Default 1px borders and dividers |
| `--hairline-strong` | `#d1d8da` | `#354144` | Input borders, interactive focus and hover borders |
| `--accent` | `#007e70` | `#5cd6be` | State only: active nav item, selected option, links |
| `--accent-strong` | `#00675e` | `#90e8d4` | Hover state for accent text/links |
| `--accent-fill` | `#009684` | `#1ea28f` | Active switch track, active selection fill |
| `--on-primary` | `#ffffff` | `#04241f` | Text/icon on `--ink` primary buttons and `--accent-fill` controls |
| `--success` | `#15803d` | `#4ade80` | Connected status, New tag, confirmation |
| `--error` | `#c9372c` | `#f06a5f` | Removed tag, missing-key alert, validation errors |
| `--warning` | `#b45309` | `#f5a14a` | Moved tag, caution states |

### Colour Roles
- **Primary action**: `--ink` background with `--on-primary` text (`#ffffff` in light, `#04241f` in dark).
- **State indicator**: `--accent` / `--accent-fill` marks state only (active navigation item, switch on, selected option, links). Never used as a generic decorative fill.

## Typography
- **Interface face**: `Inter Variable`, `Inter`, system-ui, sans-serif.
  - Headings: weight `620` in light, `560` in dark (eased down a notch), `letter-spacing: -0.021em`, `line-height: 1.15`, `text-wrap: balance`, `overflow-wrap: break-word; min-width: 0`.
  - Body: `15px–16px`, weight `400` in light, `380` in dark.
  - Scale ratio: `1.125` to `1.2`.
  - Labels, nav items, tags, captions: body face, one step smaller, sentence case, untracked (no uppercase tracked eyebrows or small caps).
- **Editorial banner face**: `Instrument Serif`, Georgia, serif.
  - Reserved strictly for one headline on a feature banner; never used on labels, buttons, or data.

## Layout & Elevation
- Left sidebar (`240px` desktop) sits on `--canvas-soft`.
- Content pane floats as a sheet (`border-radius: 16px`, `1px solid var(--hairline)`) on `--canvas`, capped and centred inside wide viewports.
- Depth is hairlines first, shadow second:
  - Card border: `1px solid var(--hairline)`
  - Card shadow: `0 1px 2px rgba(13, 24, 28, 0.035)`
  - Hover lift: `0 8px 24px -14px rgba(13, 24, 28, 0.18)`
- No nested cards (no card inside a card), no decorative status dots, no middle-dot-joined meta strings, no emoji as icons.
- `overflow-x: clip` on `html` and `body`.

## Motion & Accessibility
- Calm motion using `transform` and `opacity` only (never `transition: all`, never animating `width`, `height`, `top`, or `left`).
- Easings:
  - `--ease-quart`: `cubic-bezier(0.22, 1, 0.36, 1)`
  - `--ease-expo`: `cubic-bezier(0.16, 1, 0.3, 1)`
  - `--ease-cubic`: `cubic-bezier(0.25, 1, 0.5, 1)`
- Durations:
  - Menus: `140ms`
  - Pages: `180ms`
  - Dialogs & sheets: `220ms`
  - Review card entrance: rise-fade (`translateY(6px)` to `0` + opacity `0` to `1`), at most `400ms`
  - Mic listening state: `2s` `ease-in-out` breathing scale/opacity loop
- Every interactive control provides an immediate `:focus-visible` ring.
- All motion is disabled under `@media (prefers-reduced-motion: reduce)`.
- Every data-loading region renders four explicit states: `loading` (matching skeleton), `empty` (clear statement and one primary action), `error` (what broke and what to do), and `full`.
