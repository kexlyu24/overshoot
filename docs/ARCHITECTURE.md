# Overshoot — Arsitektur Sistem

Dokumen ini menjelaskan arsitektur menyeluruh **Overshoot** (sebelumnya Web Motion), aplikasi web motion graphics dan compositing berbasis **WebGL 2 + TypeScript + React 19** yang kompatibel dengan format proyek **Alight Motion** (`.xml`, `.amproj`, `.absproj`, `.zip`, serta share link & QR code Alight Motion).

---

## 1. Struktur Monorepo (npm workspaces)

```text
overshoot/
├── .github/workflows/
│   └── pages.yml                 # CI/CD build & deploy GitHub Pages (+ VITE_LINK_PROXY_URL)
├── packages/
│   ├── am-core/                  # Engine data & evaluasi murni (tanpa DOM/WebGL)
│   │   └── src/
│   │       ├── xml/              # parseProject.ts, serializeProject.ts (fast-xml-parser)
│   │       ├── eval/             # keyable.ts, easing.ts, camera.ts, repeat.ts, retime.ts
│   │       ├── math/             # matrix2d.ts, quaternion.ts, simplexNoise.ts
│   │       ├── editor/           # projectMutations.ts, history.ts (undo/redo)
│   │       ├── color.ts          # konversi hex/RGBA/premultiply/atop
│   │       ├── time.ts           # konversi frame <-> ms & fphs (frames per 100s)
│   │       └── types.ts          # skema penuh AmProject, AmLayer, AmEffect, AmProperty
│   └── am-render/                # Renderer WebGL 2, shader runtime, rasterizer & audio
│       └── src/
│           ├── renderer.ts       # WebGL2SceneRenderer (compositor, overdraw FBO, nested scene)
│           ├── catalog.ts        # EffectCatalogRegistry (315 efek, 20 live shape, 29 blend mode)
│           ├── gl/
│           │   ├── fboPool.ts    # Pool FBO/texture WebGL2 (CLAMP_TO_EDGE, reuse, clamp maxTex)
│           │   ├── quad.ts       # QuadRenderer (textured/crop/gradient/fullscreen/uvRect/origin)
│           │   ├── shaderCompiler.ts # Transpiler GLSL ES 1.00 AM -> WebGL2 ES 3.00
│           │   └── effectRunner.ts   # Multi-pass effect execution, ac* uniform & matrix binding
│           ├── script/
│           │   └── jsSandbox.ts  # Sandbox JS untuk efek auto-transform & live shapes
│           ├── raster/
│           │   ├── shapeRasterizer.ts # Bezier vector, stroke, taper, drawing & mask rasterizer
│           │   ├── textRasterizer.ts  # Google Fonts / custom font loader, wrap, text transform
│           │   └── mediaManager.ts    # Video/image/audio texture lifecycle + strict clear()
│           └── audio/
│               └── audioEngine.ts     # Web Audio playback, waveform peaks & offline mixdown
├── apps/
│   └── web/                      # Aplikasi React 19 + Vite (UI After Effects + Home Screen)
│       ├── vite.config.ts        # Dev server + built-in proxy (/__local/link-preview & download)
│       └── src/
│           ├── App.tsx           # Orkestrasi state proyek, playback, undo/redo, isolasi & import
│           ├── effects-catalog.json # Katalog runtime 315 efek & 20 live shapes
│           ├── components/       # HomeScreen, AeTopChrome, AeLeftDock, AeRightDock, ViewportStage,
│           │                     # PanelSplitter, TimelineBar, TimelineKeyframeLane, LayerInspector,
│           │                     # AddEffectModal, CurveEditorModal, ExportPanel, ProjectLinkModal,
│           │                     # ProjectLibraryModal, MediaRelinkModal, SceneSettingsModal
│           ├── import/           # projectLink.ts, projectPackage.ts (fflate), qrScanner.ts (jsqr)
│           ├── export/           # mp4Exporter.ts (WebCodecs + mp4-muxer), mp4QualityBypass.ts
│           └── storage/          # projectLibraryDb.ts (IndexedDB proyek, media blobs, custom fonts)
├── workers/
│   └── link-proxy/               # Cloudflare Worker stateless (CORS relay + anti-SSRF)
│       ├── worker.js
│       ├── wrangler.toml
│       └── README.md
├── docs/                         # Dokumentasi arsitektur, render engine, panduan user & deploy
└── re/
    ├── notes/                    # Catatan bukti reverse engineering APK Alight Motion (00–12)
    └── scripts/                  # Skrip ekstraksi lokal (aset proprietary di-.gitignore)
```

---

## 2. Alur Data End-to-End

```mermaid
flowchart TD
    A["Input Sumber Proyek<br/>(.xml / .amproj / .absproj / .zip / Share Link / QR)"] --> B["Import & Unpack Layer<br/>(projectLink.ts · qrScanner.ts · projectPackage.ts)"]
    B -->|Share Link / Non-CORS HTTPS| P["CORS Link Proxy<br/>(Vite /__local/* atau Cloudflare Worker)"]
    P --> B
    B -->|Open Standalone| ISO["Strict Project Isolation<br/>(mediaManager.clear + audioEngine.clear)"]
    B -->|Import into Workspace| MRG["importProjectAsEmbedScene()<br/>(Namespace URI & Remap Layer ID)"]
    ISO --> C["@web-motion/am-core<br/>(parseProject · evaluator · parenting · camera · mutations)"]
    MRG --> C
    C --> D["@web-motion/am-render<br/>(WebGL2SceneRenderer · Overdraw FBO · EffectRunner · JsSandbox · AmAudioEngine)"]
    D --> E["Viewport Canvas WebGL2<br/>(Interactive Gizmo · Breadcrumb Pre-comp · Live Playback)"]
    D --> F["Offline & Real-Time Export<br/>(WebCodecs MP4 · PNG Snapshot · WebM · Serialized XML)"]
    C <--> G["IndexedDB Library<br/>(projectLibraryDb.ts: Proyek · Media Blobs · Custom Fonts)"]
```

---

## 3. Tanggung Jawab per Package

### 3.1 `@web-motion/am-core` (Model, XML, Evaluator, & Mutasi)
Dirancang bebas dari ketergantungan DOM/WebGL sehingga bisa diuji penuh di Node/Vitest dan dipakai ulang oleh renderer maupun exporter:

- **XML Parser & Serializer** (`src/xml/parseProject.ts`, `src/xml/serializeProject.ts`):
  - Mengurai `<scene>`, `<media>`, `<bookmark>`, serta semua tipe layer (`shape`, `image`, `video`, `text`, `audio`, `embedScene`, `camera`, `nullobj`, `drawing`) secara rekursif dengan menjaga urutan z-order dan atribut tambahan (`extraAttrs`).
  - Menyimpan kembali proyek hasil edit menjadi XML Alight Motion yang kompatibel (round-trip lossless).
- **Evaluator Waktu, Keyframe, & Transform** (`src/eval/*`, `src/time.ts`, `src/math/*`):
  - Menghitung waktu fraksional layer $t \in [0, 1]$, frame quantization berbasis `fphs` (frames per 100 seconds, mis. `6000` untuk 60 fps), dan efek `timequant` (Posterize Time).
  - Evaluasi keyframe terurut dengan penanganan out-of-range, `cubicBezier` termasuk overshoot (`y < 0` atau `y > 1`), easing bawaan, serta mode akumulasi `hz` dan `rpm`.
  - Resolusi hierarchy parenting (`applyLayerParenting`), baking kamera 2.5D perspektif (`bakeCamera`), ekspansi repeat (`repeat`, `line`, `grid`, `radial`, `scatter`, `path`, `echokf`), dan retiming nested scene (`retimeNestedScene`).
- **Editor Mutations & History** (`src/editor/projectMutations.ts`, `src/editor/history.ts`):
  - Seluruh operasi edit bersifat immutable agar kompatibel dengan stack Undo/Redo (`createHistory`, `pushHistory`, `undoHistory`, `redoHistory`).
  - `updateSceneSettings` menjaga sinkronisasi `fphs`, `bgcolorRgba`, serta `exportWidth`/`exportHeight` ketika resolusi komposisi diubah.
  - `importProjectAsEmbedScene` menggabungkan proyek eksternal sebagai layer `<embedScene>` ke workspace aktif dengan **collision-free URI namespacing** (mengamankan URI media yang bentrok) dan **layer ID remapping** yang tetap mempertahankan seluruh relasi `parent`.

### 3.2 `@web-motion/am-render` (WebGL 2 Compositor & Runtime Efek)
Detail matematis penuh tersedia di [Render Engine Reference](RENDER_ENGINE.md). Ringkasan subsistem utamanya:

- **`WebGL2SceneRenderer`** (`src/renderer.ts`):
  - Merender scene ke `compFbo` dengan z-sort stabil (`-z`, menyematkan layer `mask`/`exclude` terakhir) dan grouping `clippingMask`.
  - Mendukung **Overdraw FBO Pipeline** otomatis untuk efek `overdraw="true"` (seperti `Tiles`, `Gaussian Blur`, `Directional Blur`, 3D shapes) agar efek lanjutan (`Wave Warp`, `RGB Split`, `Motion Blur`) tidak bocor di tepi frame.
  - Menyediakan `setProject()` yang membersihkan seluruh cache raster, GPU texture/video (`mediaManager.clear(gl)`), dan buffer audio (`audioEngine.clear()`), serta `updateProject()` yang mempertahankan aset linked selama live editing.
- **`EffectRunner` & `shaderCompiler`** (`src/gl/effectRunner.ts`, `src/gl/shaderCompiler.ts`):
  - Mentranspilasi shader GLSL ES 1.00 Alight Motion ke GLSL ES 3.00 (`#version 300 es`), meratakan struct texture (`AC_ImageInfo`), menjaga operasi `pow`/`smoothstep` agar aman di ANGLE/D3D11, dan menyediakan helper `texture2DCv` & `getTexSize`.
  - Mengikat seluruh uniform built-in `ac*` (`acTransform`, `acVtoRSpace`, `acLayerToScreen`, `acScreenToLayer`, `acLayerSize`, `acVelocity`, dll.) dengan `layerBounds` akurat per tipe layer.
- **`JsEffectSandbox`** (`src/script/jsSandbox.ts`):
  - Menjalankan skrip JS efek `auto-transform` (`oscillate3`, `swing2`, `shake2`, `randomdisplace`, dll.) dan 20 generator kontur *live shape* (`.rect`, `.circle`, `.star`, `.poly`, `.roundrect`, dll.).
- **Rasterizer & Audio** (`src/raster/*`, `src/audio/audioEngine.ts`):
  - `ShapeRasterizer`: Bezier cubic path, supersampling berbasis skala, fill solid/gradient, stroke, taper, progress trim, dan drawing brush.
  - `TextRasterizer`: pemuatan Google Fonts & custom font IndexedDB, wrapping, align, stroke, dan `texttransform`.
  - `MediaManager`: mengelola texture gambar, elemen `<video>` tersinkronisasi, dan synthetic placeholder untuk media yang belum ter-relink.
  - `AmAudioEngine`: playback real-time via `AudioContext`, flattening audio dari nested `<embedScene>`, peak waveform untuk timeline, dan `OfflineAudioContext` mixdown untuk export MP4.

### 3.3 `apps/web` (Workspace After Effects, Importer, & Exporter)
- **Workspace & Layout (`App.tsx`, `HomeScreen.tsx`, `AeTopChrome.tsx`, `AeLeftDock.tsx`, `AeRightDock.tsx`, `PanelSplitter.tsx`, `ViewportStage.tsx`, `TimelineBar.tsx`)**:
  - Elemen `<canvas>` WebGL 2 dipertahankan tetap ter-mount saat berpindah antara **Home Screen** dan **Editor** agar konteks GPU tidak hilang.
  - Preset workspace (`Standard`, `Effects`, `Compact`) dan ukuran splitter horizontal/vertikal disimpan otomatis ke `localStorage`.
  - Mendukung pre-comp drill-down dengan breadcrumb trail (`Composition > Group 1 > ...`).
- **Link, QR, & Package Importer (`src/import/*`, `ProjectLinkModal.tsx`)**:
  - `projectLink.ts`: validasi URL Alight Motion (`alightcreative.com/am/share/...`, `alight.link/...`) & HTTPS direct link, resolusi konfigurasi proxy (prioritas: custom URL di `localStorage` → `VITE_LINK_PROXY_URL` → Vite dev `/__local/*` → direct fetch).
  - `qrScanner.ts`: dekode QR dari upload gambar, drag-and-drop, atau paste clipboard memakai `jsqr`.
  - `projectPackage.ts`: ekstraksi arsip `.amproj`/`.absproj`/`.zip` di memori memakai `fflate`, pemilihan multi-scene, dan auto-relink media lokal berdasarkan nama file / URI `amproj:`.
- **Offline MP4 Exporter (`src/export/mp4Exporter.ts`, `mp4QualityBypass.ts`, `ExportPanel.tsx`)**:
  - Stepping deterministik frame-demi-frame via `renderer.prepareFrame(t)` + `renderer.renderFrame(t, { width, height, suppressCheckerboard: true })`.
  - Encoding H.264 (`VideoEncoder`, otomatis naik ke level High 5.2 `avc1.640034` untuk >1080p / 2K / 4K) dan AAC (`AudioEncoder`) lalu di-mux ke MP4 memakai `mp4-muxer`.
  - `resolveProjectBaseDimensions` melindungi rasio aspek asli komposisi (`scene.width / scene.height`) dari atribut `exportWidth`/`exportHeight` XML yang stale atau berbeda rasio aspek.
  - Opsional `patchMp4` (`mp4QualityBypass.ts`) untuk kompatibilitas kompresi platform video pendek.
- **Persistence (`src/storage/projectLibraryDb.ts`)**:
  - Menyimpan proyek, media blobs ter-relink per proyek, dan font kustom ke IndexedDB lokal browser.

### 3.4 `workers/link-proxy` & Vite Dev Middleware
- **Lokal (`apps/web/vite.config.ts`)**:
  - `/__local/link-preview`, `/__local/link-download`: proxy pengembangan dengan aturan anti-SSRF, batas redirect (6 hop), dan batas ukuran (256 MiB).
  - `/__local/status`, `/__local/effects-catalog.json`, `/__local/sample.xml`: penyedia sampel lokal saat tersedia.
- **Produksi (`workers/link-proxy/worker.js`)**:
  - Cloudflare Worker stateless dengan endpoint `/health`, `/api/link-preview`, dan `/api/link-download`, mendukung `ALLOWED_ORIGINS` untuk pembatasan CORS di produksi.

---

## 4. Isolasi Proyek vs. Import ke Workspace

Overshoot memisahkan secara tegas dua alur kerja multi-proyek:

1. **Open Project (Standalone — Terisolasi Penuh)**
   - Dipicu dari Home Screen, **File → Open File / Open Link**, atau **Library → Open**.
   - Memanggil `renderer.setProject(nextProject)` yang memanggil `mediaManager.clear(gl)` (menghapus seluruh GPU texture, elemen `<video>`, dan `URL.createObjectURL`) serta `audioEngine.clear()` (menghentikan source dan mengosongkan `AudioBuffer`), lalu hanya mendaftarkan `<media>` milik proyek baru (termasuk nested scene di dalamnya).
2. **Import Project into Workspace (Kolaboratif / Pre-Comp)**
   - Dipicu dari **File → Import Project File into Workspace…**, **Import Project from Link / QR…**, atau **Library → + Import**.
   - Memanggil `importProjectAsEmbedScene(hostProject, importedProject)` untuk membungkus proyek baru sebagai layer `<embedScene>` berdurasi penuh tanpa menimpa ID layer atau URI media yang sudah ada, sambil menaruh aset medianya ke Project bin agar dapat dipakai ulang ke timeline aktif lewat tombol `+`.

---

## 5. Batasan Hak Cipta & Pemisahan Aset

- Seluruh file APK/APKM mentah, hasil ekstraksi (`re/extracted/`), dekompilasi Java (`re/decompiled/`), evidence mentah, dan katalog hasil generate di `re/generated/` diabaikan oleh `.gitignore`.
- Catatan riset teknis (`re/notes/00-ledger.md` s.d. `12-unknowns.md`) dan skrip utilitas (`re/scripts/`) di-commit sebagai referensi teknis.
- Runtime web memuat katalog efek & shape dari `apps/web/src/effects-catalog.json`.
