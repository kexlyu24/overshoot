# Overshoot — Roadmap & Execution Plan

Dokumen ini mencatat status pengerjaan seluruh fase pengembangan **Overshoot** (browser-based Alight Motion XML/package compositor, editor, dan exporter) serta rencana pengembangan lanjutan.

---

## Ringkasan Status Fase

| Fase | Cakupan | Status |
| --- | --- | --- |
| **Fase 0** | Setup Monorepo & Reverse Engineering APK Alight Motion (Q1–Q11) | ✅ Selesai |
| **Fase 1** | Core Model, Parser/Serializer XML, & Keyframe/Easing Evaluator (`am-core`) | ✅ Selesai |
| **Fase 2** | WebGL 2 Compositor, Transform 2D/3D, Masking, & 29 Blend Modes (`am-render`) | ✅ Selesai |
| **Fase 3** | Effect Runtime (315 GLSL Shaders + JS Sandbox + 20 Live Shapes) | ✅ Selesai |
| **Fase 4** | Text, Nested `<embedScene>`, Web Audio Sync, & 2.5D Camera | ✅ Selesai |
| **Fase 5** | Export Pipeline (WebCodecs MP4 s.d. 4K, AAC, WebM, PNG, XML) & Relink Media | ✅ Selesai |
| **Fase 6** | Full Desktop Editor (After Effects UI, Home Screen, Resizable Panels, Timeline, Curve Editor, IndexedDB Library) | ✅ Selesai |
| **Fase 7** | Share Link / QR Code Importer, `.amproj`/`.zip` Auto-Relink, Cloudflare Worker Proxy, & Workspace Import + Project Isolation | ✅ Selesai |
| **Fase 8** | Render Fidelity Parity (Overdraw FBO Pipeline, Accurate `layerBounds` untuk `RGB Split`/`Tiles`/`Wave Warp`, Aspect-Ratio Safe Export) | ✅ Selesai |
| **Fase 9** | Visual Regression Suite & Advanced Authoring (Next) | 🚧 Direncanakan |

---

## Rincian Fase yang Telah Diselesaikan

### Fase 0 — Setup Workspace & Reverse Engineering (RE) ✅
- Inisialisasi monorepo npm workspaces (`packages/am-core`, `packages/am-render`, `apps/web`).
- Inventarisasi dan analisis artefak Alight Motion 5.0.273 dengan REA + JADX, didokumentasikan lengkap di `re/notes/00-ledger.md` hingga `12-unknowns.md` (Q1–Q11).

### Fase 1 — Core Model & Evaluator (`packages/am-core`) ✅
- Parser & serializer XML round-trip (`parseProject`, `serializeProject`) menjaga z-order, nested scene, media, bookmark, keyframe, easing, path, stroke, edge decoration, dan atribut ekstensi.
- Evaluator keyframe, easing (`cubicBezier` overshoot, elastic, bounce, dll.), akumulasi `hz`/`rpm`, parenting, kamera 2.5D, repeat effects, dan retiming nested scene.
- Suite unit test penuh (`parseProject.test.ts`, `evaluator.test.ts`, `projectMutations.test.ts`).

### Fase 2 & 3 — WebGL 2 Compositor & Effect Runtime (`packages/am-render`) ✅
- Compositor WebGL 2 (`WebGL2SceneRenderer`) dengan `FboPool`, `QuadRenderer`, 5 native GL blend modes + 24 shader blend modes (`blend-*.xml`), clipping mask (`GL_DST_ALPHA`), dan edge decorations (`border-inside`, `border-two`, `border-three`, `border`, `shadow`).
- Transpiler GLSL ES 1.00 → ES 3.00 (`shaderCompiler.ts`) terverifikasi sukses mentranspilasi seluruh **315 efek katalog** tanpa syntax error, dilengkapi `ac_safe_pow`/`ac_safe_smoothstep` dan struktur texture rata untuk kompatibilitas ANGLE/D3D11.
- `JsEffectSandbox` menjalankan seluruh efek skrip inline (38+ efek auto-transform seperti `oscillate3`, `swing2`, `shake2`, `randomdisplace`) dan seluruh **20 live shapes**.

### Fase 4 — Text, EmbedScene, Audio, & Kamera 2.5D ✅
- Rendering teks dengan Google Fonts & custom font upload IndexedDB, line/letter spacing, stroke, dan `texttransform`.
- Precompose / nested `<embedScene>` dengan `dynamicResolution`, retiming, breadcrumb drill-down, dan flattening audio lintas kedalaman.
- Engine Web Audio (`AmAudioEngine`) dengan sinkronisasi playback, peak waveform timeline, dan offline mixdown ke `AudioBuffer`.

### Fase 5 — Export Pipeline & Media Relink ✅
- Offline WebCodecs MP4 exporter (`mp4Exporter.ts` + `mp4-muxer`): resolusi `Original` hingga **4K (2160p)**, FPS proyek/60/30/24, VBR/CBR hingga 150 Mbps, Hardware/Software encoder preference, AAC audio muxing, dan opsional TikTok quality compression bypass (`mp4QualityBypass.ts`).
- Fallback real-time WebM (`MediaRecorder`), PNG Snapshot resolusi native, dan Save Project XML.
- Media Relink Modal + drag-and-drop + synthetic placeholder generator.

### Fase 6 — After Effects Workspace Redesign & Home Screen ✅
- Redesign penuh antarmuka bertema **Adobe After Effects** (`AeTopChrome`, `AeLeftDock`, `AeRightDock`, `ViewportStage`, `TimelineBar`, `TimelineKeyframeLane`, `CurveEditorModal`, `AddEffectModal`, `SceneSettingsModal`).
- **Home Screen** khusus sebagai halaman masuk dengan Recent Projects (IndexedDB), preset komposisi cepat (9:16, 16:9, 1:1), Open File, Open Link/QR, dan pengelola font.
- Workspace presets (`Standard`, `Effects`, `Compact`) dan **PanelSplitter** horizontal/vertikal interaktif dengan persistensi `localStorage` dan reset klik-ganda.

### Fase 7 — Open from Link / QR, `.amproj` Auto-Relink, Cloudflare Proxy, & Workspace Isolation ✅
- Dukungan buka proyek dari share link Alight Motion (`alightcreative.com/am/share/...`, `alight.link/...`), direct HTTPS URL, serta pemindaian/paste gambar QR Code (`jsqr`).
- Ekstraksi paket `.amproj` / `.absproj` / `.zip` di browser (`fflate`), pemilih multi-scene, dan auto-relink media bundel.
- Cloudflare Worker proxy (`workers/link-proxy`) + integrasi GitHub Actions (`VITE_LINK_PROXY_URL` di `.github/workflows/pages.yml`) + dev proxy bawaan di `vite.config.ts`.
- **Strict Project Isolation** (`MediaManager.clear`, `AmAudioEngine.clear`) saat membuka proyek baru, serta **Import Project into Workspace** (`importProjectAsEmbedScene`) untuk menggabungkan proyek sebagai pre-comp dan memakai ulang footage lintas proyek.

### Fase 8 — Render Fidelity Parity & Aspect-Ratio Export Guard ✅
- Perbaikan `layerBounds` akurat (termasuk default `200×200` untuk shape tanpa `<property name="size">`, kontur, teks, drawing, dan nested scene) yang memperbaiki skala `acLayerToScreen` / `acScreenToLayer` pada `RGB Split`, `Tiles`, dan `Wave Warp`.
- Implementasi penuh **Overdraw FBO Pipeline** (`OverdrawViewport`, `acTransform`, `acVtoRSpace`, `contentUv` 1:1 crop, serta `texture2DCv` sesuai `F/gy.java`) sehingga stack `Copy Background` → `Tiles` → `Wave Warp` / `RGB Split` bebas kebocoran tepi maupun bar cyan/kuning.
- Perlindungan rasio aspek ekspor (`resolveProjectBaseDimensions` & sinkronisasi `updateSceneSettings`) agar proyek 1:1 / 16:9 dengan sisa `exportWidth`/`exportHeight` 9:16 tidak melar saat diekspor ke MP4/PNG.
- Seluruh 12 file test (**163 unit tests**), `npm run typecheck`, dan `npm run build` lulus penuh.

---

## Fase 9 — Rencana Pengembangan Lanjutan (Backlog)

1. **Automated Visual Regression Harness**:
   - Membandingkan frame render WebGL 2 terhadap golden screenshots (SSIM/pixel diff) di headless Chromium untuk preset-preset kompleks (`Copy Background` + `Tiles` + `Wave Warp`, `RGB Split`, `Motion Blur`, `Gaussian Blur`, kamera 3D, dan masking).
2. **Multi-Select Timeline & Batch Keyframe Editing**:
   - Seleksi banyak layer/keyframe sekaligus, geser batch di timeline, dan copy/paste keyframe antar layer.
3. **Graph Editor Interaktif (Value & Speed Graph)**:
   - Meningkatkan Curve Editor saat ini menjadi grafik kurva multi-segmen langsung di panel timeline.
4. **Audio Trimming & Envelope Keyframes di Timeline**:
   - Handle visual untuk `inTime`, `speed`, dan kurva volume (`gain`) pada track audio.
5. **Cloud Sync / Project Package Export (`.amproj` / `.zip`)**:
   - Selain ekspor `.xml`, mendukung bundel `.zip`/`.amproj` yang menyertakan seluruh media ter-relink dalam satu arsip siap pindah perangkat.
