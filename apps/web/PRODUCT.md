# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Motion graphics, AMV, and short-form video editors working on desktop browsers who author, edit, or adapt Alight Motion `.xml` / `.amproj` projects, share links, and QR presets, relink local media assets, tweak layer transforms/keyframes/easing curves/effects, compose multi-project pre-comps, and export high-resolution MP4/WebM/PNG/XML outputs.

## Product Purpose

Overshoot is a browser-based motion graphics and compositing editor for Alight Motion projects. It lets editors open real `.xml` / `.amproj` / `.absproj` / `.zip` packages, import directly from Alight Motion share links or QR codes, or build new compositions from scratch on a WebGL 2 canvas, edit layer stacks, effects, keyframes, and cubic-bezier curves with frame precision, manage isolated local projects and custom fonts in IndexedDB, and render frame-accurate H.264 MP4, WebM, PNG, or XML exports directly in the browser with no server upload.

## Positioning

True Alight Motion XML engine (315+ transpiled effects, full Overdraw FBO pipeline for `Tiles`/`Wave Warp`/`RGB Split`/`Copy Background`, nested `<embedScene>` pre-comps, exact keyframe/curve evaluator, native WebGL 2 compositing, deterministic WebCodecs MP4 export) wrapped in a familiar desktop motion-graphics workspace modeled after Adobe After Effects rather than a cramped phone layout.

## Operating Context

Desktop browser editing sessions (typically 1280px–2560px viewports, often in dim/studio lighting while scrutinizing color, motion blur, chromatic fringe, and fine keyframe timing). Editors frequently move between a project Home Screen (recent projects, quick composition presets, opening `.xml`/`.amproj` files, importing Alight Motion share links or QR codes, trying local samples) and a dense multi-panel resizable workspace with keyboard shortcuts (`Space`, `ArrowLeft`/`ArrowRight`, `Shift+Arrow`, `Ctrl+Z`/`Ctrl+Shift+Z`/`Ctrl+Y`, `M`, `Home`/`End`, `Escape`), drag-and-drop media relinking, and long playback/scrubbing loops.

## Capabilities and Constraints

- Confirmed working engine and UI capabilities to preserve:
  - WebGL 2 scene renderer (`@web-motion/am-render`) with Overdraw FBO pipeline (`acTransform` / `acVtoRSpace` / `contentUv`), accurate `layerBounds`, live canvas gizmo (move/scale/rotate), checkerboard toggle, zoom, HUD telemetry, and nested `<embedScene>` breadcrumb drill-down.
  - Project management & strict isolation: IndexedDB project library with auto-save, duplicate/delete, custom font upload, local `.xml`/`.amproj`/`.absproj`/`.zip` import/export, **Open from Link / QR Code** (via built-in Vite dev proxy or configurable Cloudflare Worker proxy), **Import Project into Workspace** (collision-free `<embedScene>` pre-comp merge + shared footage reuse via Project bin `+`), strict GPU/audio resource cleanup when switching standalone projects, and drag-and-drop / modal media relinking with synthetic fallback generation.
  - Resizable After Effects workspace: `Standard`, `Effects`, and `Compact` layout presets with horizontal and vertical `PanelSplitter` handles (persisted in `localStorage`, double-click to reset).
  - Full layer editing: create Rect, Circle, Text, Null, Camera, and Media layers; visibility/lock/parenting/blending/fill/stroke/text editing; split, duplicate, delete, group/ungroup `<embedScene>`; beat bookmarks; undo/redo history; interactive keyframe lanes and cubic-bezier Curve Editor modal.
  - 315-effect catalog (`AddEffectModal` + inline `Effects & Presets` browser), copy/paste effects, enable/disable/reorder effects, and live parameter/keyframe controls.
  - Offline WebCodecs MP4 exporter (up to 4K, VBR/CBR, hardware/software encoder, AAC audio mix, optional TikTok compression bypass, aspect-ratio protection against stale XML `exportWidth`/`exportHeight`), real-time WebM recorder, native-aspect PNG snapshot, and serialized XML export.
- Constraints:
  - Keep WebGL 2 `<canvas>` mounted/intact across Home Screen ↔ Editor switches so GPU context, loaded textures, and audio buffers never reset unnecessarily (while always clearing textures/audio on explicit project switch via `setProject()`).
  - All existing Vitest suites (`163` tests across 12 files) and workspace TypeScript builds must stay green.
  - UI copy and branding use **Overshoot** in English (replacing legacy "Web Motion" labels).

## Brand Commitments

- Brand name: **Overshoot** (English UI).
- Binding visual reference explicitly requested by the user: **Adobe After Effects** desktop compositing interface (darkest matte neutral panels, razor-thin hairlines, crisp blue active-panel/selection focus `#2680eb` / Spectrum blue, compact dense chrome: Menu bar + Tool strip with Home button, docked `Project` / `Effect Controls` left panel, central `Composition` viewport with bottom status bar, docked `Info` / `Preview` + searchable `Effects & Presets` / `Properties` right panels, full-width bottom Timeline with layer switches and keyframe lanes) paired with a dedicated **Home Screen** as the entry view (Recent Projects from IndexedDB, New Composition presets, Open File, Open Link / QR, Load Sample, Fonts/Library shortcuts, and quick return to the open composition).

## Evidence on Hand

- Local project codebase (`packages/am-core`, `packages/am-render`, `apps/web`, `workers/link-proxy`) with 315 bundled effects & 20 live shapes in `apps/web/src/effects-catalog.json` and IndexedDB library in `apps/web/src/storage/projectLibraryDb.ts`.
- Local sample XML (`samples/prstdap-1182.xml`) served via Vite dev middleware when present.
- User-provided Adobe After Effects 2027 reference screenshot defining the workspace topology and visual density.

## Product Principles

1. **Canvas and timing come first:** Chrome recedes into low-glare matte charcoal so the WebGL 2 composition, color grading, and keyframe timing hold visual priority.
2. **Earned After Effects familiarity:** Panel names, docked topology, blue active focus rings, resizable splitters, tabular timecode, and layer switches match desktop compositing muscle memory without faking non-working buttons.
3. **Zero-friction project entry:** Home Screen gives immediate one-click paths to recent IndexedDB projects, standard aspect-ratio composition presets (9:16, 16:9, 1:1), local `.xml`/`.amproj` import, Alight Motion share links / QR codes, and instant toggling back to the active comp via the top-left Home button.
4. **Every visible control works:** No dead decorative After Effects toolbar buttons or fake menu items — every menu command, tool button, workspace preset, panel tab, and Effects & Presets entry triggers a real Overshoot action.
