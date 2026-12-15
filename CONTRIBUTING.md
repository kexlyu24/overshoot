# Contributing to Overshoot

Terima kasih sudah berkontribusi ke **Overshoot**! Panduan ini merangkum alur kerja branch, perintah pengembangan, arsitektur test suite, dan konvensi kode yang berlaku di repository ini.

---

## 1. Alur Branch (Wajib)

Sesuai aturan di `AGENTS.md`:
- **Selalu buat branch baru dari commit `master` terbaru** sebelum memulai fitur, perbaikan bug, atau pembaruan dokumentasi.
- Gunakan nama branch yang deskriptif, misalnya:
  - `feat/<nama-fitur>`
  - `fix/<nama-bug>`
  - `docs/<topik>`
  - `chore/<tugas>`

```sh
git checkout master
git pull --ff-only origin master
git checkout -b fix/my-improvement master
```

---

## 2. Setup & Perintah Pengembangan

Prasyarat: **Node.js 22.12+** dan `npm`.

```sh
npm ci             # Install seluruh dependency workspace
npm run build      # Build berurutan: am-core -> am-render -> apps/web
npm run typecheck  # TypeScript strict check di seluruh workspace
npm test           # Jalankan seluruh suite Vitest
npm run dev        # Jalankan Vite dev server (http://localhost:5173)
```

### Penting soal Monorepo Build
`apps/web` mengimpor `@web-motion/am-core` dan `@web-motion/am-render` dari output `dist/` masing-masing package. Setiap kali kamu mengubah kode di `packages/am-core` atau `packages/am-render`:
1. Jalankan `npm run build` (atau `npm run build --workspace=@web-motion/am-core && npm run build --workspace=@web-motion/am-render`).
2. Restart Vite dengan `--force` (`npm run dev --workspace=@web-motion/web -- --force`) sebelum verifikasi visual di browser.

---

## 3. Cakupan Unit Test (12 Suite · 163 Tests)

Sebelum membuka PR atau merge ke `master`, pastikan `npm run build`, `npm run typecheck`, dan `npm test` semuanya lulus tanpa error.

| File Test | Cakupan |
| --- | --- |
| `packages/am-core/src/xml/parseProject.test.ts` | Parsing & round-trip serialization semua tipe layer, keyframe, path, stroke, nested scene, media, & bookmark |
| `packages/am-core/src/parseProject.test.ts` | Smoke test parser publik `am-core` |
| `packages/am-core/src/eval/evaluator.test.ts` | Evaluasi keyframe, cubic-bezier overshoot, elastic/bounce, `hz`/`rpm`, parenting, kamera 2.5D, repeat, & retime |
| `packages/am-core/src/editor/projectMutations.test.ts` | Semua mutasi immutable editor, undo/redo, `updateSceneSettings` (sync `exportWidth`/`exportHeight`), & `importProjectAsEmbedScene` |
| `packages/am-render/src/shaderCompiler.test.ts` | Transpilasi seluruh **315 efek katalog**, **24 blend shaders**, **38+ JS scripts**, **20 live shapes**, `layerBounds`, & Overdraw FBO matrices |
| `packages/am-render/src/raster/raster.test.ts` | Rasterisasi shape/text, media manager isolation (`clear`), & `AmAudioEngine` |
| `apps/web/src/export/mp4Exporter.test.ts` | WebCodecs MP4 export, H.264/AAC probing, `resolveProjectBaseDimensions` aspect-ratio guard, & scaling |
| `apps/web/src/export/mp4QualityBypass.test.ts` | Post-processing patch MP4 TikTok quality bypass |
| `apps/web/src/import/projectLink.test.ts` | Parsing link Alight Motion / direct HTTPS, resolusi proxy, & ekstraksi teks |
| `apps/web/src/import/projectPackage.test.ts` | Ekstraksi `.amproj`/`.zip`, multi-scene picker, & auto-relink media |
| `apps/web/src/storage/projectLibraryDb.test.ts` | Persistensi IndexedDB proyek, media blob, & custom fonts |
| `apps/web/src/timelineKeyframes.test.ts` | Penyuntingan keyframe timeline |

---

## 4. Konvensi Kode & Pedoman Desain

- **TypeScript ketat**: hindari `any` tanpa alasan kuat; jaga semua public API di `packages/*` tetap memiliki tipe eksplisit dan ter-export dari `src/index.ts`.
- **Immutability di `am-core`**: setiap mutasi proyek di `projectMutations.ts` wajib mengembalikan objek baru agar stack Undo/Redo tetap deterministik.
- **Kesetiaan terhadap Alight Motion (`am-render`)**: saat memperbaiki bug efek, blend mode, atau transform, verifikasi perilaku referensi terhadap catatan teknis di `docs/RENDER_ENGINE.md` dan `re/notes/`.
- **UI & Branding (`apps/web`)**: antarmuka memakai bahasa Inggris dengan merek **Overshoot** dan mengikuti panduan visual After Effects di `apps/web/DESIGN.md` & `apps/web/PRODUCT.md`.
- **Catat perubahan penting**: setiap fitur baru, perbaikan bug besar, atau perubahan arsitektur sebaiknya ditambahkan ringkasannya pada bagian `[Unreleased]` di [CHANGELOG.md](CHANGELOG.md).
- **Komitmen kebersihan aset**: jangan pernah men-commit file APK, hasil ekstraksi mentah, atau media berhak cipta ke repository (pastikan tetap di luar folder ter-track / tercakup `.gitignore`).
