---
name: Overshoot
description: Matte neutral desktop compositing workspace and project hub modeled after Adobe After Effects for WebGL 2 Alight Motion XML editing.
colors:
  spectrum-blue: "#1473e6"
  spectrum-blue-hover: "#0f62c7"
  spectrum-blue-bright: "#4b9cf5"
  selection-navy: "#1d324d"
  app-badge-indigo: "#151b38"
  app-badge-border: "#4c6ef5"
  linked-seafoam: "#4e9a7b"
  warning-amber: "#e6a23c"
  danger-rose: "#e34850"
  label-precomp: "#9c78c8"
  label-text: "#c85a53"
  label-audio: "#3c948b"
  label-camera: "#b86d8a"
  label-null: "#b88642"
  label-media: "#4c82b8"
  label-drawing: "#c46c9c"
  panel-seam: "#0a0a0a"
  root-obsidian: "#111111"
  input-well: "#141414"
  canvas-well: "#161616"
  chrome-bar: "#1b1b1b"
  panel-body: "#1d1d1d"
  surface-dialog: "#1f1f1f"
  toolbar-slate: "#232323"
  control-fill: "#262626"
  hairline-border: "#2d2d2d"
  control-hover: "#2f2f2f"
  border-strong: "#434343"
  ink-primary: "#e3e3e3"
  ink-secondary: "#b0b0b0"
  ink-muted: "#8f8f8f"
typography:
  headline:
    fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', Roboto, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.015em"
  title:
    fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', Roboto, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "0em"
  body:
    fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', Roboto, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.35
    letterSpacing: "0em"
  control:
    fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', Roboto, sans-serif"
    fontSize: "11.5px"
    fontWeight: 500
    lineHeight: 1.35
    letterSpacing: "0em"
  label:
    fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', Roboto, sans-serif"
    fontSize: "10.5px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "0.03em"
  mono:
    fontFamily: "'Cascadia Code', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.35
    letterSpacing: "0em"
    fontFeature: "\"tnum\" 1"
rounded:
  none: "0px"
  xs: "1px"
  sm: "2px"
  md: "3px"
  lg: "4px"
spacing:
  gutter: "2px"
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  2xl: "24px"
  3xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.spectrum-blue}"
    textColor: "#ffffff"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "0 9px"
    height: "24px"
  button-primary-hover:
    backgroundColor: "{colors.spectrum-blue-hover}"
    textColor: "#ffffff"
  button-default:
    backgroundColor: "{colors.control-fill}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "0 9px"
    height: "24px"
  button-default-hover:
    backgroundColor: "#343434"
    textColor: "{colors.ink-primary}"
  button-danger:
    backgroundColor: "rgba(227, 72, 80, 0.18)"
    textColor: "#ffb3b8"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "0 9px"
    height: "24px"
  button-tool:
    backgroundColor: "transparent"
    textColor: "#c8c8c8"
    rounded: "{rounded.sm}"
    width: "26px"
    height: "24px"
  button-tool-active:
    backgroundColor: "{colors.spectrum-blue}"
    textColor: "#ffffff"
  input-search:
    backgroundColor: "{colors.input-well}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0 7px 0 24px"
    height: "22px"
  status-pill:
    backgroundColor: "#242424"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.mono}"
    rounded: "{rounded.md}"
    padding: "0 8px"
    height: "22px"
  panel-tab:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.control}"
    rounded: "{rounded.none}"
    padding: "0 10px"
    height: "26px"
  panel-tab-active:
    backgroundColor: "{colors.panel-body}"
    textColor: "#ffffff"
  workspace-tab:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0 9px"
    height: "26px"
  workspace-tab-active:
    backgroundColor: "transparent"
    textColor: "#ffffff"
  preset-card:
    backgroundColor: "{colors.panel-body}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "11px 12px"
  preset-card-hover:
    backgroundColor: "#252525"
    textColor: "{colors.ink-primary}"
  timeline-track-row:
    backgroundColor: "{colors.canvas-well}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.control}"
    height: "24px"
  timeline-track-row-selected:
    backgroundColor: "{colors.selection-navy}"
    textColor: "#ffffff"
---

# Design System: Overshoot

## Overview

**Creative North Star: "The Matte Compositing Bay"**

Overshoot treats the browser viewport as a calibrated desktop motion-graphics workstation modeled directly on Adobe After Effects. Every panel, menu strip, inspector section, and timeline lane recedes into glare-free neutral charcoal so that the live WebGL 2 composition canvas, color grading, and frame-accurate keyframe timing hold uninterrupted visual priority during dim-room editing sessions.

The system pairs two tightly linked surfaces within a single 100vw by 100vh shell that keeps the WebGL 2 `<canvas>` mounted underneath: a structured **Home Screen** (`236px` navigation rail + composition preset strip + sortable IndexedDB Recent Projects table/grid) and a 4-band docked **After Effects Workspace** (Menu Bar, Tools & Workspace Switcher strip, 3-column docked middle stage, and full-width bottom Timeline). Surfaces separate through razor-sharp 1px seams and subtle luminance steps rather than soft cards, glass blur, or decorative gradients.

**Key Characteristics:**
- Glare-free neutral matte charcoal strata (`#0a0a0a` seams through `#2f2f2f` hover states) with zero colored chrome tinting at rest.
- Single Spectrum Blue interactive focus language (`#1473e6` solid fills, `#0f62c7` hover, `#4b9cf5` active edges, timecodes, playhead, and gizmo geometry).
- Compact desktop density (`10.5px–13px` UI type, `22px–26px` control heights, `24px` timeline rows) engineered for 1280px–2560px desktop viewports.
- Crisp 16×16 stroke SVG iconography (`1.35px` round strokes) across every toolbar, switch, and navigation affordance—zero emoji or unicode glyph substitutes.
- Tabular monospace alignment strictly for SMPTE timecodes, frame indices, pixel dimensions, and transform telemetry.

## Colors

An achromatic dark-room charcoal ladder holds the chrome silent while a single WCAG-AA Spectrum Blue marks focus and a muted After Effects label palette identifies layer categories inside the timeline and inspector.

### Primary
- **Spectrum Blue** (`#1473e6`): Solid primary CTAs (`New Composition`, `Export`, `Create Composition`), active toolbar toggles, active segmented-control tabs, menu item hover fills, Play transport button, and active docked-panel focus border. Calibrated darker than legacy `#2680eb` to maintain WCAG AA (`>= 4.5:1`) contrast against `#ffffff` labels.
- **Deep Spectrum Blue** (`#0f62c7`): Hover state for solid primary buttons and the Timeline Play button.
- **Focus Electric Blue** (`#4b9cf5`): Keyboard `:focus-visible` outline (`1.5px`), active panel top-bar indicator (`2px`), active workspace-tab underline (`2px`), live SMPTE timecode readout, timeline playhead line and head, on-canvas transform gizmo outline, and active keyframe highlight.
- **Selection Slate Navy** (`#1d324d`): Quiet tinted selection surface for active rows in the Project bin, selected layer rows in Inspector and Timeline, and hovered effect rows in `Effects & Presets`.

### Secondary
- **Compositor Badge Indigo** (`#151b38`) & **Compositor Cobalt Rim** (`#4c6ef5`): Reserved exclusively for the `Os` application mark in the Menu Bar (`18px`), the Home Screen brand square (`32px`), and the proportional aspect preview rectangle in Recent Projects grid cards.
- **Linked Seafoam** (`#4e9a7b`): Positive asset-link confirmation pills, auto-save confirmation tint (`#84c5a7` text), and Shape layer chips.
- **Cue Amber** (`#e6a23c`): Missing-media warning pills, locked-layer timeline switches, and beat bookmark diamonds on the timeline ruler.
- **Alert Rose** (`#e34850`): Destructive confirmation buttons (`Delete`, `Del`, `Remove`) and error toast borders.

### Tertiary
Restrained After Effects categorical layer-label swatches (paired with darkened clip-bar fills in the Timeline and 22%-opacity tint tags in the Inspector):
- **Precomp Lavender** (`#9c78c8`, clip bar `#775ba1`): `<embedScene>` nested compositions.
- **Text Terracotta** (`#c85a53`, clip bar `#9e4b45`): Text layers.
- **Audio Teal** (`#3c948b`, clip bar `#31746d`): Audio tracks.
- **Camera Mauve** (`#b86d8a`, clip bar `#8e526b`): 2.5D Camera layers.
- **Null Ochre** (`#b88642`, clip bar `#8a6534`): Null object layers.
- **Footage Steel Blue** (`#4c82b8`, clip bar `#3d6996`): Image and video media layers.
- **Drawing Orchid** (`#c46c9c`, clip bar `#945276`): Freehand drawing layers.

### Neutral
- **Panel Seam Black** (`#0a0a0a`): `2px` outer gutter between docked panels and hairline underside of Menu Bar and Toolbar.
- **Root Obsidian** (`#111111`): Document root background and browser `theme-color`.
- **Sunken Input Well** (`#141414`): Home Screen backdrop, recessed search inputs, numeric scrub fields, transport tray, and empty-state tile interiors.
- **Canvas Well Charcoal** (`#161616`): Central Composition stage background behind the WebGL 2 canvas and alternating odd Timeline track lanes.
- **Menu & Transport Charcoal** (`#1b1b1b`): Top Menu Bar, Viewport bottom status bar, and Timeline transport header.
- **Docked Panel Matte** (`#1d1d1d`): Primary surface for all docked AE panels, Timeline container, Home preset cards, and layer gutter labels.
- **Dialog Surface Matte** (`#1f1f1f`): Modal dialog body surface.
- **Toolbar & Header Slate** (`#232323`): Tools & Workspace strip and toast notifications.
- **Raised Control Charcoal** (`#262626`): Neutral buttons, modal headers, inspector section headers, and timeline edit buttons.
- **Hairline Seam Gray** (`#2d2d2d`): Internal 1px dividers, panel header borders, and resting input strokes.
- **Hover Charcoal** (`#2f2f2f`): Resting-to-hover fill for menu triggers, icon buttons, and utility controls.
- **Strong Control Rim** (`#434343`): Resting border on neutral buttons and status pills.
- **Primary Ink** (`#e3e3e3`): Standard control text, panel content, and primary labels (pure `#ffffff` reserved for active tabs, hovered menu items, and primary blue buttons).
- **Secondary Ink** (`#b0b0b0`): Inactive tab labels, column headers, hints, and secondary metadata.
- **Muted Metadata Ink** (`#8f8f8f`): Placeholders, search icons, layer row indices, and footer metadata.

### Named Rules
**The Neutral Surround Rule.** Docked panels and chrome bars stay strictly achromatic (`#0a0a0a`–`#2f2f2f`). Never introduce tinted slate-blue panels or ambient glow backdrops that skew color perception around the WebGL 2 composition canvas.

**The Single Focus Voice Rule.** Spectrum Blue (`#1473e6` / `#4b9cf5`) is the sole interactive focus and selection accent across both Home and Editor. Categorical layer hues are strictly confined to layer swatches, timeline clip bars, and inspector type badges.

## Typography

**Display Font:** None (dense desktop workstation; highest level is `20px` Home Headline)
**Body Font:** `'Segoe UI'`, `-apple-system`, `BlinkMacSystemFont`, `'Inter'`, `Roboto`, `sans-serif`
**Label/Mono Font:** `'Cascadia Code'`, `'JetBrains Mono'`, `ui-monospace`, `SFMono-Regular`, `Menlo`, `Consolas`, `monospace`

**Character:** Native desktop-application clarity paired with strict tabular numerals so dense timelines, menus, and timecodes read at a glance without layout jitter during 60 fps scrubbing.

### Hierarchy
- **Headline** (`600`, `20px`, `1.35` line-height, `-0.015em` tracking): Home Screen view headings (`Welcome to Overshoot`, `Composition Settings`, `Custom Fonts`).
- **Title** (`600`, `13px`, `1.35` line-height): Home Screen section titles (`New Composition Presets`, `Recent Projects`) and modal headers; brand wordmark uses `15px` bold (`700`, `-0.01em`).
- **Body** (`400`, `12px`, `1.35` line-height): Base document font size, Home Screen descriptions, Home navigation items, and empty-state guidance (`max-width: 420px` for empty-state paragraphs).
- **Control** (`500`, `11.5px`, `1.35` line-height): Dense desktop buttons, menu items, workspace switcher tabs, Project bin rows, and effect category rows (`11px` for panel tabs and compact timeline buttons).
- **Label** (`600`, `10.5px`, `1.35` line-height, `0.03em`–`0.04em` tracking, uppercase): Recent Projects table headers, Project bin column headers (`Name` / `Status`), Inspector section headers, and dropdown menu section dividers (`10px`).
- **Mono** (`500`, `11px`, `1.35` line-height, `font-variant-numeric: tabular-nums`): SMPTE timecodes (`0:00:00:00`), frame counters, resolution/fps readouts, live gizmo coordinates, layer indices (`10px`), and counts.

### Named Rules
**The Zero-Jitter Telemetry Rule.** Every live timecode, frame counter, coordinate, duration, and resolution readout uses `.wm-mono` (`--font-mono` with `tabular-nums`) so scrubbing at 60 fps never shifts horizontal layout.

**The Compact Chrome Cap Rule.** Editor chrome typography never exceeds `12px`. Reserve `13px–20px` headings strictly for the Home Screen and modal dialog titles.

## Layout

Overshoot occupies a locked `100vw × 100vh` viewport (`overflow: hidden`) inside `.ae-app-root`. When the Home Screen is open (`position: fixed; inset: 0; z-index: 60`), the Editor shell stays mounted behind it (`visibility: hidden; pointer-events: none`) so the WebGL 2 context, GPU textures, and audio buffers never reset on Home ↔ Editor switches.

- **Home Screen Grid:** Two-column desktop layout (`236px` left rail + `minmax(0, 1fr)` scrollable main stage with `24px 32px 32px` padding and `24px` vertical section gaps). Quick composition presets flow in a responsive grid (`repeat(auto-fit, minmax(185px, 1fr))`, `10px` gap); Recent Projects supports a 5-column sortable table (`minmax(0, 1.8fr) 172px 72px 118px 146px`) and a thumbnail card grid (`repeat(auto-fill, minmax(230px, 1fr))`, `10px` gap).
- **After Effects 4-Band Editor Shell:** Vertical grid `26px` Menu Bar → `34px` Tools & Workspace strip → `minmax(0, 1fr)` 3-column docked Workspace (`2px` gap and `2px` outer padding over `#0a0a0a`) → `254px` full-width Bottom Timeline (with `288px` sticky layer-switch gutter).
- **Workspace Presets:**
  - `Standard`: `274px` Left Dock (`Project` / `Effect Controls`) | `1fr` Center `Composition` | `312px` Right Column (stacked `auto` top `Preview / Info` + `1fr` bottom `Properties / Effects & Presets / Layers`).
  - `Effects`: `316px` Left Dock | `1fr` Center | `320px` Right Column.
  - `Compact`: Left Dock hidden (`minmax(0, 1fr) 316px`), merging effects controls into Right Properties.
- **Responsive Collapse:**
  - `<= 1180px`: Hides secondary frame counter in Timeline transport and tightens tool button padding (`0 6px`).
  - `<= 1120px`: Narrows docks (`236px` / `276px`) and hides the `Modified` column in the Home Recent Projects table.
  - `<= 1024px`: Enables horizontal scrolling on the Timeline transport strip and hides non-live keyframe hints.
  - `<= 860px`: Stacks the Home rail vertically as a compact header strip, hides the Home rail footer and secondary table columns, hides the Editor Left Dock (`minmax(0, 1fr) 268px`), and hides the right-side Menu Bar document title.

### Named Rules
**The Persistent Canvas Rule.** Never unmount the Editor shell when displaying the Home Screen; overlay Home at `z-index: 60` and hide the workspace with `visibility: hidden` so WebGL 2 state survives every navigation round-trip.

## Elevation & Depth

Overshoot is **flat and seam-delimited** across its docked workspace. Hierarchy inside the workspace comes from neutral luminance stepping (`#0a0a0a` gutter → `#161616` well → `#1d1d1d` panel → `#232323` toolbar → `#262626` control) and 1px borders—never raised cards or ambient colored glow. Drop shadows are strictly functional dark separation shadows reserved for detached floating overlays and the recessed WebGL 2 canvas frame.

### Shadow Vocabulary
- **Canvas Stage Frame** (`box-shadow: 0 10px 30px rgba(0, 0, 0, 0.55)`): Grounds the active WebGL 2 canvas rectangle inside the `#161616` composition well.
- **Gizmo Readout** (`box-shadow: 0 6px 18px rgba(0, 0, 0, 0.7)`): Separates live on-canvas `POS` / `SCALE` / `ROT` coordinate readouts above bright footage.
- **Toast Notification** (`box-shadow: 0 8px 24px rgba(0, 0, 0, 0.65)`): Lifts transient status and error banners over Home and Editor surfaces.
- **Menu Dropdown** (`box-shadow: 0 10px 28px rgba(0, 0, 0, 0.72)`): Detaches fixed desktop application menus (`z-index: 120`) from the workspace underneath.
- **Modal Dialog** (`box-shadow: 0 18px 50px rgba(0, 0, 0, 0.78)`): Elevates Export, Media Relinker, Curve Editor, Add Effect, Scene Settings, Library, and Help dialogs over an opaque-dark `rgba(0, 0, 0, 0.68)` backdrop (`backdrop-filter: none`).

### Named Rules
**The Flat-Dock, Opaque-Overlay Rule.** Docked panels, tabs, toolbars, and buttons are flat (`box-shadow: none`). Floating menus, toasts, readouts, and modals use solid dark matte fills with neutral black drop shadows and zero glassmorphism (`backdrop-filter: none`).

## Shapes

Overshoot uses sharp, architectural desktop geometry tuned for dense multi-panel alignment:
- **Square Structural Frames (`0px` radius):** Docked panel shells (`.ae-panel`), active WebGL 2 canvas frame (`.wm-canvas-shell`), panel tabs, and scrollbar thumbs stay razor-square so adjacent docked regions lock cleanly along `2px` gutters.
- **Micro-Chamfered Controls (`2px` radius):** Menu triggers, toolbar icon buttons, segmented-control segments, sunken search inputs, inspector cards, timeline clip bars, and status tags carry a `2px` micro-radius to soften raw pixels without looking bubbly.
- **Standard Interactive Surfaces (`3px` radius, `--ae-radius`):** Buttons, status pills, dropdown menus, Home CTA buttons, preset cards, Recent Projects containers, empty-state composition tiles, and toasts share a crisp `3px` corner.
- **Dialog & Brand Marks (`4px` radius):** Reserved exclusively for the `32px` Home Screen `Os` brand badge, modal dialogs, and full-window drag-and-drop banners.
- **Geometric Markers:** Playhead cap uses a downward-pointing pentagon (`clip-path: polygon(0 0, 100% 0, 100% 52%, 50% 100%, 0 52%)`), keyframes and beat bookmarks use rotated `45deg` diamonds, and timeline layer swatches use crisp `8px × 12px` vertical chips (`1px` radius).

## Components

Every component feels taut, matte, and tactile on hover without spring bounce or decorative lift (`active` state never shifts layout).

### Buttons
- **Shape:** Crisp desktop chamfer (`3px` radius for standard/Home buttons; `2px` radius for `26px × 24px` toolbar icon triggers and `22px`-tall timeline edit tools).
- **Primary:** Solid Spectrum Blue (`#1473e6`) with `#ffffff` `600`-weight label; `24px` height (`0 9px` padding) in Editor chrome and `32px` height (`0 12px` padding) in the Home Screen rail.
- **Default / Matte Secondary:** Raised Control Charcoal (`#262626`) with `1px solid #434343` border and `#e3e3e3` text (`#272727` / `#3c3c3c` in Home rail secondary CTA).
- **Hover / Focus / Active:** Primary darkens to `#0f62c7`; Default steps to `#343434` with `#545454` border; Active depresses cleanly via fill (`#202020`, `transform: none`); Keyboard focus shows `1.5px solid #4b9cf5` inset outline (`outline-offset: -1px`). Transitions run `90ms–110ms ease`.
- **Ghost / Accent Outline / Danger:** Ghost stays transparent until `#2c2c2c` hover; Accent Outline uses `rgba(20, 115, 230, 0.22)` fill with `#a9d1ff` ink; Danger uses `rgba(227, 72, 80, 0.18)` fill with `#ffb3b8` ink and `#e34850` border on hover.

### Chips
- **Style:** Compact rectangular desktop badges (`3px` radius, `22px` height, `0 8px` padding, `#242424` fill, `1px solid #434343` border, `11px` tabular mono) for media link status in the toolbar, plus `15px`-tall micro-pills (`2px` radius, `9.5px` mono) for `Nfx` effect counts and parent links in timeline rows.
- **State:** Semantic status variants shift fill and ink to Seafoam (`is-ok`, `#9ad8bc`), Spectrum Blue tint (`is-cyan`, `#a9d1ff`), or Cue Amber (`is-warn`, `#f4cb7c`).

### Cards / Containers
- **Corner Style:** `0px` for docked AE panels; `3px` for Home Screen preset buttons, Recent Projects cards/table, custom composition form, and empty-state composition tiles (`168px × 158px`).
- **Background:** `#1d1d1d` docked panel body and preset cards, `#1c1c1c` Recent grid cards and form container, `#121212` empty-state tiles.
- **Shadow Strategy:** Flat (`box-shadow: none`) at rest and hover; hover communicates interactivity strictly through `#252525`/`#1b1b1b` fill shift and `1px` border brightening to `#4b9cf5`.
- **Border:** `1px solid #2a2a2a`–`#2e2e2e` at rest; focused docked panel switches its entire 1px perimeter border to `#1473e6`.
- **Internal Padding:** `6px` inspector scroll body, `8px 10px` Preview/Info dock bodies, `11px 12px` Home preset cards, `16px` custom comp form.

### Inputs / Fields
- **Style:** Sunken Input Well (`#141414`), `1px solid #2d2d2d`–`#333333` stroke, `2px–3px` radius, `22px` height for search boxes (`0 7px 0 24px` padding with leading `12px` SVG search icon), `#e3e3e3` value ink, `#8f8f8f` placeholders, `#4b9cf5` caret.
- **Focus:** Border shifts to `#4b9cf5` (`--accent-bright`) with `1.5px` `:focus-visible` ring.
- **Disabled:** Reduced opacity (`0.35–0.42`) and `not-allowed` cursor.

### Navigation
- **Top Menu Bar:** `26px` strip (`#1b1b1b`) with `18px` `Os` badge, 9 desktop menus (`File` through `Help`), hover-scrub switching when a menu is open, fixed `#242424` dropdown (`1px solid #424242`, `3px` radius) with right-aligned mono shortcuts and `#1473e6` item hover highlight, plus right-aligned active document summary and auto-save status.
- **Docked Panel Tabs:** `26px` header (`#191919`) with square tabs (`11px`, `500`), `#1d1d1d` active tab merging seamlessly into the panel body, and a crisp `2px` top `#4b9cf5` indicator bar.
- **Workspace Switcher:** Right-aligned toolbar tablist (`Standard`, `Effects`, `Compact`) using `#ffffff` active ink and a `2px` bottom `#4b9cf5` underline bar.
- **Home Sidebar Rail:** `236px` vertical rail (`#1c1c1c`) with stacked `New Composition` + `Open XML Project…` CTAs, `30px`-tall nav buttons (`#2b2b2b` active fill), contextual `Return to Workspace` card when a composition is open, and IndexedDB storage footer.

### After Effects Timeline Layer Row
- **Character:** Signature high-density editing row (`24px` height) uniting an After Effects switch gutter (`288px` sticky left column on `#1d1d1d`) with a synchronized horizontal clip lane (`#161616` / `#181818` zebra striping).
- **Controls & States:** Left gutter packs `18px × 18px` SVG Video Eye and Layer Lock switches (Lock turns `#e6a23c` when active), right-aligned `10px` mono index, `8px × 12px` categorical label swatch, truncated layer name, interactive `Nfx` shortcut pill (opens `Effect Controls`), and parent indicator pill. Selecting a row shifts the gutter to `#1e324d` and the lane to `rgba(20, 115, 230, 0.16)`, while the `#4b9cf5` vertical Current Time Indicator (`1.5px`) cuts cleanly across all tracks.

## Do's and Don'ts

### Do:
- **Do** keep every docked panel surface within the neutral matte charcoal ladder (`#111111`–`#262626`) separated by `2px` `#0a0a0a` gutters and `1px` borders, reserving `#1473e6` border highlights for the single currently focused panel.
- **Do** use `--accent` (`#1473e6`) for solid primary button fills with `#ffffff` text and `--accent-bright` (`#4b9cf5`) for thin indicators (`1.5px–2px` lines, focus rings, active tab bars, timecodes, playhead, and gizmo vectors).
- **Do** apply `.wm-mono` (`--font-mono` + `tabular-nums`) to every timecode, frame counter, coordinate, dimension, fps readout, and numerical badge.
- **Do** draw all UI icons through `AeIcons.tsx` on a `16×16` viewBox with `1.35px` rounded strokes so toolbar, switch, and Home icons share uniform visual weight.
- **Do** keep interactive radii within `0px–4px` (`0px` docked panels/canvas, `2px` micro-controls/tracks, `3px` standard buttons/cards, `4px` modals/brand badge).
- **Do** keep the WebGL 2 Editor shell mounted behind the Home Screen so switching between Home and Editor never drops GPU textures or audio buffers.

### Don't:
- **Don't** introduce glassmorphism (`backdrop-filter: blur`), neon green/teal accents, or colored outer glow halos on docked chrome, panels, or controls.
- **Don't** use pill-shaped (`999px`) buttons or oversized rounded cards (`>= 8px` radius) inside the desktop workspace or Home Screen.
- **Don't** substitute unicode emojis or text characters for UI icons (such as eye, lock, play, folder, or keyframe symbols).
- **Don't** apply categorical layer-label colors (lavender, terracotta, ochre, seafoam, mauve, orchid) to general navigation, buttons, or panel chrome outside layer chips, timeline clip bars, and inspector type badges.
- **Don't** ship decorative non-functional After Effects toolbar buttons or dead menu entries; every visible control must trigger a real Overshoot action.
