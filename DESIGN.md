# Motion Arcade Design System (`DESIGN.md`)

Adapted from [`VoltAgent/awesome-design-md` — PlayStation `DESIGN.md`](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/playstation/DESIGN.md) for the Motion Arcade console-style motion game hall.

## 1. Visual Theme & Atmosphere

Next-generation console storefront aesthetic built for both mobile touch and living-room AirPlay TV projection. Full-bleed high-contrast chapters alternate cleanly between **pure black dark showcase bands** (`#000000` / `#121314`), **crisp white editorial catalog bands** (`#ffffff` with `#f5f7fa` cool-blue-tinted flat product cards), and a single **PlayStation Blue footer anchor** (`#0070d1`).

## 2. Color Palette & Roles

| Token | Value | Role |
|---|---|---|
| `--ps-primary` | `#0070d1` | PlayStation Blue — primary pill CTAs, active controls, info badges, and footer surface |
| `--ps-primary-pressed` | `#0064b7` | Pressed/hover primary CTA & light-canvas inline links |
| `--ps-primary-active` | `#004d8d` | Deep active state |
| `--ps-link-dark` | `#53b1ff` | Dark-canvas links & luminous accents |
| `--ps-on-primary` | `#ffffff` | Text on PlayStation Blue surfaces |
| `--ps-canvas-dark` | `#000000` | Primary nav, hero canvas, gameplay stage |
| `--ps-surface-dark-elevated` | `#121314` | Hero vignette floor, stage bar, dark controls |
| `--ps-surface-dark-card` | `#181818` | Dark-surface cards & hero switcher tiles |
| `--ps-on-dark` | `#ffffff` | Primary copy on dark surfaces |
| `--ps-body-dark` | `rgba(255,255,255,0.72)` | Secondary body copy on dark surfaces |
| `--ps-hairline-dark` | `rgba(229,229,229,0.2)` | Subtle borders on dark surfaces |
| `--ps-canvas-light` | `#ffffff` | Game catalog band, setup/guide dialogs, finish overlays |
| `--ps-surface-card` | `#f5f7fa` | Cool-blue-tinted flat game cards & grouped setting surfaces |
| `--ps-surface-soft` | `#f3f3f3` | Soft neutral chips & disabled states |
| `--ps-ink` | `#000000` | Primary headings & ink on light surfaces |
| `--ps-body-light` | `rgba(0,0,0,0.6)` | Secondary body copy on light surfaces |
| `--ps-mute-light` | `#6b6b6b` | Metadata, captions, secondary labels |
| `--ps-ash-light` | `#cccccc` | Outline borders & input frames |
| `--ps-warning` | `#c81b3a` | Destructive actions (delete song confirmation) |
| `--ps-gold-start / end` | `#ffce21` → `#ee8e00` | Celebratory finish badge & winning highlight |

## 3. Typography Rules

- **Font Stack**: `'SST', 'SF Pro Display', 'PingFang SC', 'Helvetica Neue', 'Microsoft YaHei', system-ui, sans-serif`
- **Display Voice**: Weight `300` (Light) for hero `<h1>` (`clamp(34px, 4.4vw, 54px)`) and band `<h2>` (`clamp(26px, 2.6vw, 35px)`) — crisp, architectural console polish.
- **Body**: `16px–18px`, weight `400`, line-height `1.5`.
- **Buttons**: `14px–16px`, weight `700`, tracking `0.32px–0.45px`.

## 4. Shape & Component Vocabulary

- **Two-Radius System**:
  - `9999px` (`--rounded-full`): Every primary CTA, secondary outline button, filter/segment pill, carousel paddle (`48×48px`), and status badge.
  - `8px` (`--rounded-md`): Every game card, hero thumbnail tile, modal surface, and song-library row.
  - `4px` (`--rounded-sm`): Text inputs (`1px solid #cccccc`, focusing to `2px solid #0070d1` with no blurry halo).
  - `0px`: Full-bleed structural bands (top nav, hero band, catalog band, PlayStation Blue footer).
- **Elevation**: Flat-on-canvas at rest (no muddy drop shadows on resting game tiles); crisp `#0070d1` focus/hover ring and subtle cover-art zoom (`scale(1.04)`) on interaction.
