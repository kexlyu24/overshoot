# Project Handoff — Overshoot (Web Motion)

Dokumen ini adalah ringkasan serah terima (*technical handoff*) lengkap bagi engineer maupun AI coding agent berikutnya agar dapat langsung memahami status terkini **Overshoot**, aturan kerja, lokasi file kritis, invarian teknis yang tidak boleh rusak, kondisi infrastruktur produksi, serta prioritas pengembangan berikutnya.

---

## 1. Snapshot Status Proyek (Per 2026-12-15)

| Item | Nilai / Status |
| --- | --- |
| **Nama Produk / Repo** | **Overshoot** (`https://github.com/kexlyu24/overshoot.git`) |
| **Live Production App** | `https://kexlyu24.github.io/overshoot/` (GitHub Pages via `.github/workflows/pages.yml`) |
| **Live Link Proxy Worker** | `https://overshoot-link-proxy.kexlyvu.workers.dev` (Cloudflare Workers, source di `workers/link-proxy/worker.js`) |
| **GitHub Repo Variable** | `VITE_LINK_PROXY_URL` = `https://overshoot-link-proxy.kexlyvu.workers.dev` (sudah aktif di GitHub Actions) |
| **Status `master`** | Commit `27983c0` (seluruh Fase 0–8 selesai, build + typecheck + test hijau) |
| **Branch Dokumentasi Aktif** | `docs/comprehensive-documentation` (berisi pembaruan dokumentasi menyeluruh, `CHANGELOG.md`, dan `HANDOFF.md`) |
| **Baseline Verifikasi** | `npm run build` ✅ · `npm run typecheck` ✅ · `npm test` ✅ (**12 suite / 163 tests PASS**) |
| **Prasyarat Runtime** | Node.js **22.12+**, `npm`, browser WebGL 2 (Chrome/Edge disarankan untuk WebCodecs H.264 + AAC) |

---

## 2. Urutan Baca Cepat (Fast Onboarding)

Mulai dari dokumen yang paling relevan dengan tugas yang akan dikerjakan:

1. **Gambaran umum & aturan wajib**: [AGENTS.md](AGENTS.md) → [README.md](README.md) → [CHANGELOG.md](CHANGELOG.md)
2. **Peta arsitektur & struktur kode**: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
3. **Roadmap fase selesai & backlog**: [docs/PLAN.md](docs/PLAN.md)
4. **Tugas WebGL 2 / efek / shader / blend / FBO**: [docs/RENDER_ENGINE.md](docs/RENDER_ENGINE.md) dan catatan RE di [re/notes/00-ledger.md](re/notes/00-ledger.md)
5. **Tugas UI / UX After Effects & produk**: [apps/web/DESIGN.md](apps/web/DESIGN.md), [apps/web/PRODUCT.md](apps/web/PRODUCT.md), dan [docs/USER_GUIDE.md](docs/USER_GUIDE.md)
6. **Tugas deploy GitHub Pages / Cloudflare Worker Proxy**: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) dan [workers/link-proxy/README.md](workers/link-proxy/README.md)
7. **Standar branch, build & test suite**: [CONTRIBUTING.md](CONTRIBUTING.md)

---

## 3. Peta File Kritis (*Hotspots*)

Gunakan peta ini agar langsung menemukan modul utama tanpa pencarian panjang:

### Core Engine (`packages/am-core`)
- `packages/am-core/src/xml/parseProject.ts` & `packages/am-core/src/xml/serializeProject.ts` — Parser & serializer lossless XML Alight Motion.
- `packages/am-core/src/eval/keyable.ts`, `easing.ts`, `camera.ts`, `repeat.ts`, `retime.ts` — Evaluator keyframe, cubic-bezier overshoot, elastic/bounce, `hz`/`rpm`, parenting, kamera 2.5D, repeat expansion, dan retime.
- `packages/am-core/src/editor/projectMutations.ts` & `packages/am-core/src/editor/history.ts` — Semua mutasi proyek immutable & stack Undo/Redo (termasuk `updateSceneSettings` dengan sinkronisasi `exportWidth`/`exportHeight` dan `importProjectAsEmbedScene` untuk import proyek ke workspace aktif).

### WebGL 2 Render & Audio Engine (`packages/am-render`)
- `packages/am-render/src/renderer.ts` — `WebGL2SceneRenderer`, `computeLayerBounds`, **Overdraw FBO Pipeline** (`OverdrawViewport`, `acTransform`, `acVtoRSpace`, `contentUv`), blend modes, clipping mask, edge decorations, dan `prepareFrame()` untuk seek video deterministik.
- `packages/am-render/src/gl/shaderCompiler.ts` & `packages/am-render/src/gl/effectRunner.ts` — Transpiler GLSL ES 1.00 → WebGL 2 ES 3.00 (`#version 300 es`), flatten uniform `AC_ImageInfo`, `ac_safe_pow`, `ac_safe_smoothstep`, `texture2DCv`, `getTexSize`, dan eksekusi shader effect/blend.
- `packages/am-render/src/script/jsSandbox.ts` — Eksekutor aman untuk 38+ script efek JS inline & 20 procedural live shapes.
- `packages/am-render/src/raster/mediaManager.ts` & `packages/am-render/src/audio/audioEngine.ts` — Manajemen tekstur/video/audio dan pembersihan isolasi (`clear()`).

### Web Editor App (`apps/web`)
- `apps/web/src/App.tsx` — Root state editor, lifecycle load/isolate/import proyek, keyboard shortcuts, undo/redo, integrasi renderer, dan panel layout (`localStorage`).
- `apps/web/src/components/HomeScreen.tsx` — Halaman masuk (Recent Projects IndexedDB, preset komposisi, Open File, Open Link/QR, Local Sample, Custom Fonts).
- `apps/web/src/components/AeTopChrome.tsx`, `AeLeftDock.tsx`, `AeRightDock.tsx`, `PanelSplitter.tsx` — Chrome & dock multi-panel ala After Effects beserta splitter resizable.
- `apps/web/src/components/ViewportStage.tsx` — Kanvas WebGL 2, overlay gizmo transform interaktif, dan breadcrumb drill-down `<embedScene>`.
- `apps/web/src/components/TimelineBar.tsx`, `TimelineKeyframeLane.tsx`, `CurveEditorModal.tsx` — Timeline track, beat bookmarks, keyframe lanes, waveform audio, dan curve editor.
- `apps/web/src/export/mp4Exporter.ts` & `mp4QualityBypass.ts` & `apps/web/src/components/ExportPanel.tsx` — Offline WebCodecs MP4 (hingga 4K, VBR/CBR, AAC, TikTok bypass, aspect-ratio guard), WebM, PNG, dan XML export.
- `apps/web/src/import/projectLink.ts`, `projectPackage.ts`, `qrScanner.ts`, `apps/web/src/components/ProjectLinkModal.tsx` — Resolusi share link Alight Motion, QR scan (`jsqr`), ekstraksi `.amproj`/`.zip` (`fflate`), dan auto-relink media.
- `apps/web/src/storage/projectLibraryDb.ts` — Persistensi proyek, media blob, dan custom fonts di IndexedDB.
- `apps/web/vite.config.ts` — Konfigurasi Vite + built-in local dev proxy (`/__local/link-preview`, `/__local/link-download`, `/__local/status`).

### Proxy & CI/CD
- `workers/link-proxy/worker.js` & `workers/link-proxy/wrangler.toml` — Cloudflare Worker CORS proxy untuk host statis (anti-SSRF, redirect cap `6`, limit `128 KiB` HTML / `256 MiB` download).
- `.github/workflows/pages.yml` — Workflow build & deploy otomatis ke GitHub Pages setiap push ke `master` (membaca `vars.VITE_LINK_PROXY_URL`).

---

## 4. Invarian Teknis & Gotchas (WAJIB DIPERHATIKAN)

Bagian ini merangkum jebakan yang sudah pernah diperbaiki; **jangan sampai mengalami regresi**:

1. **Selalu Branch dari `master` Terbaru (`AGENTS.md`)**
   - Sebelum memulai fitur, perbaikan bug, atau refactoring baru, buat branch baru dari `master` terbaru (`git checkout -b feat/... master`).
2. **Build Monorepo Sebelum Verifikasi Browser**
   - `apps/web` mengimpor output terkompilasi (`dist/`) dari `@web-motion/am-core` dan `@web-motion/am-render`.
   - Setelah mengedit file di `packages/*`, WAJIB jalankan `npm run build` lalu restart Vite dengan `--force` (`npm run dev --workspace=@web-motion/web -- --force`) agar browser tidak memuat bundle lama dari cache pre-bundling Vite.
3. **Kompatibilitas WebGL 2 / Chrome ANGLE (`shaderCompiler.ts`)**
   - Sampler di dalam struct `AC_ImageInfo` harus tetap di-flatten menjadi uniform top-level WebGL 2, dan fungsi `pow()` / `smoothstep()` harus tetap dilindungi (`ac_safe_pow`, `ac_safe_smoothstep`). Jika diubah sembarangan, efek seperti `Exposure/Gamma`, `Offset`, dan `Luma Key` akan rusak atau blank di Chrome/ANGLE.
4. **`layerBounds` Default `200×200` & Overdraw FBO Pipeline (`renderer.ts`)**
   - Layer `shape` (tanpa `<property name="size">`), `nullobj`, dan `embedScene` **harus** memakai ukuran bounds default `200×200` seperti Alight Motion (bukan diperlebar ke ukuran komposisi). Mengubahnya akan merusak `acLayerToScreen` / `acScreenToLayer` dan memunculkan bar warna cyan/kuning lebar pada `RGB Split`.
   - Stack efek yang melibatkan `overdraw="true"` / `max-overdraw` (contoh: `Copy Background` → `Tiles` → `Wave Warp`) bergantung pada margin piksel integer simetris, `acTransform`, `acVtoRSpace`, `getTexSize`, dan `contentUv` crop 1:1. Jalankan test di `packages/am-render/src/shaderCompiler.test.ts` setiap kali menyentuh pipeline ini.
5. **Perlindungan Rasio Aspek Export (`mp4Exporter.ts` & `projectMutations.ts`)**
   - Banyak file XML Alight Motion menyimpan metadata basi `exportWidth="1080" exportHeight="1920"` meskipun komposisinya `1080×1080` (1:1) atau `1920×1080` (16:9).
   - `resolveProjectBaseDimensions()` sengaja mengabaikan `exportWidth`/`exportHeight` yang berbeda rasio aspek dari kanvas scene (`width × height`), dan `updateSceneSettings()` menjaga keduanya sinkron saat resolusi diubah. Pertahankan regression tests di `mp4Exporter.test.ts` dan `projectMutations.test.ts`.
6. **Isolasi Proyek Ketat vs Workspace Import**
   - Membuka proyek baru (*Open File*, *Open Link*, *Load from Library*, *New Composition*) wajib membersihkan seluruh tekstur GPU, `<video>`, object URL, dan buffer audio (`MediaManager.clear()`, `AmAudioEngine.clear()`) agar proyek yang berbeda tidak saling mencemari.
   - Penggabungan proyek/aset lintas proyek hanya dilakukan lewat alur eksplisit *Import Project into Workspace* (`importProjectAsEmbedScene()`).
7. **Kebersihan Hak Cipta & Folder Lokal Non-Git**
   - Direktori lokal seperti `apk/`, `tools/`, dan sampel media berhak cipta berada di luar pelacakan Git (`.gitignore`). Jangan pernah men-commit APK mentah, aset hasil dekompilasi, atau media pribadi ke repository.

---

## 5. Status Infrastruktur & Operasional

- **GitHub Pages**: Aktif otomatis dari branch `master` melalui `.github/workflows/pages.yml`.
- **Cloudflare Worker Proxy**: Sudah live di `https://overshoot-link-proxy.kexlyvu.workers.dev` (terverifikasi HTTP 200 untuk `/health` dan `/api/link-preview`).
- **Tindak Lanjut Operasional Opsional**:
  - **Hardening CORS Worker**: Di `workers/link-proxy/wrangler.toml`, `ALLOWED_ORIGINS` dapat diperketat dari `*` menjadi daftar domain spesifik (`https://kexlyu24.github.io,http://localhost:5173,http://127.0.0.1:5173`) lalu deploy ulang via `npx wrangler deploy`.
  - **Pembersihan Branch Lokal yang Sudah Di-merge**: Branch lokal lama berikut sudah masuk ke `master` dan aman dihapus bila diinginkan:
    - `feat/ae-workspace-ui-and-home`
    - `feat/open-project-link`
    - `feat/project-isolation-and-workspace-import`
    - `chore/pages-link-proxy-env`
    - `fix/export-aspect-ratio`
  - **Merge Branch Dokumentasi Ini**: Branch `docs/comprehensive-documentation` siap di-merge ke `master` dan di-push setelah ditinjau.

---

## 6. Prioritas Pengembangan Berikutnya (Fase 9 Backlog)

Urutan pekerjaan yang paling berdampak untuk fase selanjutnya (detail lengkap di [docs/PLAN.md](docs/PLAN.md)):

1. **Automated Visual Regression Suite (Prioritas Tinggi)**
   - Bangun harness Playwright/Chromium headless untuk merender frame-frame penting preset kompleks (`Copy Background` + `Tiles` + `Wave Warp`, `RGB Split`, `Motion Blur`, `Gaussian Blur`, kamera 3D, clipping mask) dan membandingkannya dengan golden screenshots (SSIM/pixel diff) agar perubahan shader/FBO ke depan langsung terdeteksi.
2. **Multi-Select Timeline & Batch Keyframe Editing**
   - Mulai dari `apps/web/src/components/TimelineBar.tsx`, `TimelineKeyframeLane.tsx`, dan `packages/am-core/src/editor/projectMutations.ts` untuk mendukung seleksi multi-layer/multi-keyframe, geser massal, serta copy/paste keyframe antar layer.
3. **Inline Graph Editor (Value & Speed Graph)**
   - Perluas `apps/web/src/components/CurveEditorModal.tsx` menjadi grafik kurva multi-segmen yang terintegrasi di panel timeline.
4. **Kontrol Audio Visual di Timeline**
   - Tambahkan handle trimming `inTime`, kontrol `speed`, dan kurva keyframe volume (`gain`) pada track audio (`TimelineBar.tsx` + `AmAudioEngine`).
5. **Export Project Package (`.amproj` / `.zip`)**
   - Gunakan `fflate` (sudah tersedia di `apps/web`) untuk mengekspor proyek lengkap beserta seluruh media ter-relink dalam satu file arsip portabel.

---

## 7. Checklist Verifikasi Wajib Sebelum Merge / PR

Jalankan seluruh perintah berikut dari root repository (`G:\Code\Web Motion` atau root clone lokal):

```sh
npm run build      # Kompilasi am-core -> am-render -> apps/web
npm run typecheck  # Strict TypeScript check di seluruh workspace
npm test           # Pastikan 12/12 suite (163+ tests) PASS
```

Untuk perubahan UI, render engine, atau export, lakukan juga verifikasi langsung di browser (`npm run dev`):
- [ ] Buka proyek sample / XML 9:16 dan 1:1 → preview WebGL 2 tampil benar tanpa kanvas hitam atau error console.
- [ ] Cek efek sensitif (`RGB Split`, `Copy Background` + `Tiles` + `Wave Warp`, `Exposure/Gamma`, `Offset`, `Luma Key`).
- [ ] Uji *Export MP4* & *Save PNG* pada proyek 1:1 dan 9:16 → dimensi output mempertahankan rasio aspek komposisi.
- [ ] Uji *Open Link / QR* & *Open File* → proyek baru terisolasi bersih; *Import Project into Workspace* menambahkan `<embedScene>` tanpa merusak proyek aktif.
- [ ] Perbarui bagian `[Unreleased]` di [CHANGELOG.md](CHANGELOG.md) jika ada fitur/fix penting.
