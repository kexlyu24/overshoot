# Overshoot

Overshoot is a browser-based motion graphics and compositing editor for Alight Motion projects (`.xml`, `.amproj`, `.absproj`, `.zip`, and Alight Motion share links / QR codes). It runs an Alight Motion–compatible WebGL 2 compositor, 315-effect shader/JS runtime, keyframe & curve evaluator, and frame-accurate WebCodecs MP4 exporter directly in the browser inside an Adobe After Effects–inspired desktop workspace.

![Overshoot editing an arc study. Five position keyframes on the timeline trace the path of the selected orange disc.](docs/editor-preview.png)

## Key Features

- **Alight Motion–Compatible Engine (`@web-motion/am-core` & `@web-motion/am-render`)**
  - Lossless `.xml` parser and serializer preserving z-order, nested `<embedScene>` pre-comps, parenting, 2.5D camera projection, clipping masks, native & shader blend modes (5 native + 24 shader blend modes), edge decorations (border/shadow/glow), beat bookmarks, and repeat effects.
  - **315 bundled effects** transpiled from GLSL ES 1.00 to WebGL 2 ES 3.00 (`#version 300 es`) plus sandboxed JS effect scripts and **20 procedural live shapes**.
  - **Overdraw FBO Pipeline** matching Alight Motion's `overdraw="true"` / `max-overdraw` architecture (`acTransform`, `acVtoRSpace`, symmetric integer margins, exact `contentUv` crop) so stacks like `Copy Background` → `Tiles` → `Wave Warp` or `RGB Split` render seamlessly without edge leaks or cyan/yellow border clipping.
  - Exact keyframe evaluator supporting sorted keyframes, out-of-range clamping, cubic-bezier overshoot curves, elastic/bounce easings, `hz`/`rpm` accumulation, and Posterize Time (`timequant`).
  - Web Audio engine with synchronized scrubbing/playback, nested `<embedScene>` audio flattening, waveform peak extraction, and offline mixdown.
- **After Effects–Inspired Desktop Workspace & Home Screen (`@web-motion/web`)**
  - Dedicated **Home Screen** with IndexedDB Recent Projects, quick composition presets (9:16, 16:9, 1:1), Open File, Open Link / QR, Local Sample, and Custom Font management.
  - Multi-panel docked layout (`Project` / `Effect Controls`, `Composition` viewport with interactive move/scale/rotate gizmo & breadcrumb pre-comp drill-down, `Info` / `Preview` / `Properties` / `Effects & Presets`, and full-width `Timeline` with keyframe lanes & Curve Editor).
  - **Workspace Presets** (`Standard`, `Effects`, `Compact`) and **draggable resizable panel splitters** (with double-click reset and `localStorage` persistence).
- **Open from Share Link, QR Code & Package Auto-Relink**
  - Open Alight Motion share links (`alightcreative.com/am/share/u/<uid>/p/<pid>`, `alight.link/...`) and direct HTTPS `.xml` / `.amproj` / `.absproj` / `.zip` URLs, or scan/paste QR code images directly via `jsqr`.
  - Automatically unpacks `.amproj` / `.zip` archives with `fflate`, lets you pick a scene in multi-scene packages, and **auto-relinks bundled images, videos, and audio**.
  - Includes a zero-config local proxy in Vite dev (`/__local/link-preview`, `/__local/link-download`) and a ready-to-deploy **Cloudflare Worker proxy** (`workers/link-proxy`) for static hosting (GitHub Pages).
- **Strict Project Isolation + Workspace Project Import**
  - Opening a new project cleanly clears GPU textures, video elements, object URLs, and Web Audio buffers so unrelated projects never leak assets into each other.
  - Use **File → Import Project File into Workspace…**, **Import Project from Link / QR…**, or **Library → + Import** to merge another project into the active workspace as a collision-free `<embedScene>` pre-comp and reuse its shared footage in the Project bin via the inline `+` button.
- **Browser-Native Export (No Server Upload)**
  - Frame-accurate offline **MP4 (H.264 + AAC)** via WebCodecs + `mp4-muxer` up to **4K (2160p)**, configurable FPS, VBR/CBR bitrate up to 150 Mbps, Hardware/Software encoder preference, optional TikTok quality compression bypass, and automatic aspect-ratio preservation (protects 1:1 / 16:9 / 9:16 compositions against stale XML `exportWidth`/`exportHeight`).
  - Real-time **WebM** recording, native-resolution **PNG Snapshot**, and serialized **Project XML** export.

## Quick Start (Local Development)

Requires **Node.js 22.12+**, `npm`, and a WebGL 2–capable browser (Chrome/Edge recommended for full WebCodecs H.264 + AAC MP4 export).

```sh
git clone https://github.com/kexlyu24/overshoot.git
cd overshoot
npm ci
npm run build
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`).

- The initial `npm run build` compiles `@web-motion/am-core` and `@web-motion/am-render` into `dist/` before the web app loads them.
- Local development automatically includes the link preview/download proxy inside `apps/web/vite.config.ts` — no Cloudflare Worker setup is needed locally.

## Documentation Index

| Document | Audience | Description |
| --- | --- | --- |
| [User Guide (`docs/USER_GUIDE.md`)](docs/USER_GUIDE.md) | Editors & Creators | Panduan lengkap penggunaan Overshoot (Home Screen, Workspace, Open File vs Import Project, Link/QR, Keyframe & Curve, Effects, Media Relink, Export, & Keyboard Shortcuts) |
| [System Architecture (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md) | Developers | Arsitektur monorepo, alur data end-to-end, struktur modul per workspace, isolasi proyek, dan integrasi proxy |
| [Render Engine Reference (`docs/RENDER_ENGINE.md`)](docs/RENDER_ENGINE.md) | Graphics Engineers | Spesifikasi teknis ruang koordinat WebGL 2, Overdraw FBO pipeline, `layerBounds`, transpiler GLSL ES 1.00 → ES 3.00, JS sandbox, blending, dan audio |
| [Deployment & Proxy Guide (`docs/DEPLOYMENT.md`)](docs/DEPLOYMENT.md) | Operators & Self-Hosters | Panduan deploy GitHub Pages, Cloudflare Worker Link Proxy (`workers/link-proxy`), `VITE_LINK_PROXY_URL`, hardening `ALLOWED_ORIGINS`, dan troubleshooting |
| [Project Roadmap (`docs/PLAN.md`)](docs/PLAN.md) | Maintainers | Status implementasi Fase 0–8 (selesai) dan rencana pengembangan selanjutnya |
| [Link Proxy README (`workers/link-proxy/README.md`)](workers/link-proxy/README.md) | Operators | Referensi endpoint, keamanan SSRF/redirect/limit, dan CLI Wrangler untuk Cloudflare Worker |
| [Contributing Guide (`CONTRIBUTING.md`)](CONTRIBUTING.md) | Contributors | Alur branch, perintah build/test, struktur test suite (163 tests), dan aturan kontribusi |
| [Changelog (`CHANGELOG.md`)](CHANGELOG.md) | Everyone | Riwayat perubahan proyek secara kronologis (fitur baru, perbaikan bug, upgrade render/export, dan kontribusi) |
| [Project Handoff (`HANDOFF.md`)](HANDOFF.md) | Engineers & AI Agents | Dokumen serah terima lengkap: snapshot status, peta file kritis, invarian teknis/gotchas, status produksi, dan prioritas lanjut |
| [Product & Design Specs (`apps/web/PRODUCT.md` · `apps/web/DESIGN.md`)](apps/web/PRODUCT.md) | UI/UX Designers | Spesifikasi produk, tipografi, token desain After Effects, dan standar antarmuka |
| [Reverse Engineering Notes (`re/notes/00-ledger.md`)](re/notes/00-ledger.md) | Engine Researchers | Catatan bukti reverse engineering runtime Alight Motion Android (Q1–Q11) |

## Export Matrix

| Output | Contents | Browser Support |
| --- | --- | --- |
| **MP4 (WebCodecs)** | Frame-accurate offline H.264 render with selectable resolution (`Original`, `4K`, `2K`, `1080p`, `720p`, `540p`), FPS, VBR/CBR bitrate, AAC audio mix, and optional TikTok quality bypass | Chromium/WebCodecs with H.264 encoder (and AAC encoder for audio) |
| **PNG Snapshot** | Still frame at the playhead rendered at native composition aspect ratio & resolution | Any WebGL 2 browser |
| **WebM** | Real-time canvas recording during playback | `canvas.captureStream()` + WebM `MediaRecorder` |
| **Project XML** | Editable Alight Motion–compatible `.xml` preserving scene metadata, layers, effects, keyframes, and bookmarks | Standard file download |

## Workspace Layout

| Workspace / Directory | Responsibility |
| --- | --- |
| [`packages/am-core`](packages/am-core) | Alight Motion XML parser/serializer, typed scene model, keyframe/easing evaluator, parenting, 2.5D camera baking, repeat expansion, undo/redo history, and immutable editor mutations |
| [`packages/am-render`](packages/am-render) | WebGL 2 compositor, FBO pool, Overdraw FBO pipeline, GLSL ES 1.00 → ES 3.00 transpiler, JS effect & live-shape sandbox, vector/text/media rasterizers, and Web Audio engine |
| [`apps/web`](apps/web) | React 19 + Vite editor UI, Home Screen, After Effects multi-panel workspace, Share Link / QR / `.amproj` importer, IndexedDB library & font manager, and WebCodecs MP4 exporter |
| [`workers/link-proxy`](workers/link-proxy) | Cloudflare Worker CORS relay for Alight Motion share links & non-CORS package downloads on static hosts |
| [`docs`](docs) & [`re/notes`](re/notes) | Technical documentation, deployment guides, and reverse-engineering reference notes |

## Scripts

```sh
npm run build      # Build am-core -> am-render -> web (dist/)
npm run typecheck  # TypeScript strict check across all workspaces
npm test           # Run full Vitest suite (12 test files, 163 tests)
npm run dev        # Start Vite dev server with built-in local link proxy
```

## Contributors

- [@kexlyu24](https://github.com/kexlyu24)
- [@1levia](https://github.com/1levia)
