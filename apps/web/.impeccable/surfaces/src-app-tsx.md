---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: []
---

# Surface Brief — Overshoot Home Screen & After Effects Workspace

- **Scope:** Full web application shell (`apps/web/src/App.tsx`, `HomeScreen.tsx`, `AeMenuBar.tsx`, `AeLeftDock.tsx`, `AeRightDock.tsx`, `ViewportStage.tsx`, `LayerInspector.tsx`, `TimelineBar.tsx`, `TimelineKeyframeLane.tsx`, and stylesheets).
- **Visitor Mode:** Operate (pro desktop motion-graphics & compositing workspace).
- **Audience & Job:** AMV, TikTok, and motion-graphics editors opening Alight Motion `.xml` projects or creating new compositions, editing layers/keyframes/315 effects, relinking local media, and exporting H.264 MP4/WebM/PNG/XML.
- **Memorable Moment:** Opening Overshoot feels immediately like sitting down at After Effects — an instant dark matte Home Screen with Recent Projects and composition presets that snaps with zero WebGL reload straight into a razor-sharp multi-panel AE workspace where all 315 Alight Motion effects live inside a live searchable `Effects & Presets` tree.

## Direction contract

**THESIS:** Overshoot owns a genuine desktop After Effects compositing workbench in the browser — neutral low-glare matte panels that disappear behind the live WebGL 2 composition, anchored by a dedicated Home Screen for rapid project launch and switching — refusing the generic neon-teal SaaS dark dashboard with glowing pills and oversized rounded cards.

**OWN-WORLD:** Pure neutral charcoal strata (`#111111` outer gutter/canvas well, `#1d1d1d` docked panel bodies, `#232323` panel tab headers and tool strips, `#2a2a2a` controls, `#333333` hover, `#0d0d0d` sunken inputs and timeline track well, `#2e2e2e` / `#3b3b3b` 1px crisp panel seams), a single disciplined Spectrum Blue focus/selection accent (`#2680eb` primary buttons and active selection, `#378ef0` hover, `#4b9cf5` active panel border indicator, playhead, and active keyframe accent), restrained AE-style categorical layer color labels (lavender, seafoam, sky, amber, rose, slate) confined strictly to layer chips and timeline clip bars, 2px–3px sharp desktop radii, zero glass blur or neon glow halos, crisp 1.5px stroke SVG icons everywhere (zero unicode emoji/glyph substitutes), desktop UI sans (`Segoe UI`, system-ui, Inter) at tight 11px–13px scale, and tabular monospace (`JetBrains Mono`, `Cascadia Code`, `Consolas`) strictly for SMPTE timecodes, frame counters, coordinates, and dimensions.

**STORY:** An editor arrives on the Overshoot Home Screen, reviews recent IndexedDB projects or clicks a quick composition preset (`9:16 Reels/TikTok`, `16:9 YouTube`, `1:1 Square`), `Open XML`, or `Load Local Sample`, and immediately lands inside the docked After Effects workspace with their live WebGL 2 composition ready. From there they navigate real top menus, switch workspace layouts (`Standard`, `Effects`, `Compact`), browse project media in `Project`, double-click any of 315 categorized effects in `Effects & Presets` to apply to the selected layer, tune transforms/effects in `Effect Controls` / `Properties`, scrub and edit layers/switches/keyframes in the bottom Timeline, export MP4/WebM/PNG/XML, and return to Home at any time via the top-left Home button without losing GPU state.

**FIRST VIEWPORT:** On initial launch (`Home`), a 100vw × 100vh dark matte Home Screen splits into a `224px` left sidebar (`Overshoot` mark, primary `New Project` and `Open XML` buttons, nav items: `Home`, `Presets`, `Fonts & Library`, plus `Return to Composition` when active) and a main workspace area showing compact New Composition preset strips at top and a dense sortable/filterable Recent Projects table below with instant Open, Duplicate, and Delete actions. Switching to `Editor` reveals the 100vw × 100vh 4-band After Effects shell: `26px` Menu Bar (`File`, `Edit`, `Composition`, `Layer`, `Effect`, `Animation`, `View`, `Window`, `Help`) + `34px` Tools & Workspace bar (Home button, Selection/Gizmo, Shape/Text/Null/Camera/Media tools, Undo/Redo, Media status badge, `Standard` / `Effects` / `Compact` workspace tabs, Export button) → 3-column docked middle (`276px` Left `Project` & `Effect Controls` tabs | `1fr` Center `Composition` panel with AE empty-state tiles when no project is open and bottom zoom/checkerboard/HUD/timecode bar | `308px` Right top `Info / Preview` + bottom `Properties / Effects & Presets` dock) → `264px` full-width Bottom Timeline with AE layer switches (Eye, Lock, Label swatch, Layer name, FX count, Parent) and keyframe ruler/bars.

**FORM:** Adobe After Effects desktop compositing shell + dedicated Home Screen, `seed: none (pinned)` — `"ayo kita refine ui nya, aku pengen ui nya seperti after effect dan buatkan juga home screennya"` plus uploaded Adobe After Effects 2027 workspace reference screenshot and confirmed answers (Overshoot brand, English UI, launch on Home Screen, full AE docked panels).

**FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
