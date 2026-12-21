# Changelog

Seluruh perubahan penting pada **Overshoot** (Web Motion) dicatat di dokumen ini.
Format mengikuti prinsip [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) dan diurutkan dari pembaruan terbaru ke awal proyek berdasarkan riwayat commit & pull request repository.

---

## [Unreleased]

### Added
- **Timeline keyframe ala After Effects (twirl-down per properti)**: diamond tidak lagi digambar di dalam clip bar. Tombol ▸ di tiap layer (atau `U` / `P` `S` `R` `T` `A`, `Shift` menambah) membuka satu baris per properti dengan navigator `‹ ◆ ›` (key sebelumnya / tambah-hapus di playhead / key berikutnya); diamond diletakkan tepat di waktunya pada sumbu komposisi (clamp ke tepi lane yang membuat key di ujung clip bergeser sudah dihapus). Drag, `←/→` (Shift: 10 frame) dan `Delete` tetap; double-click diamond membuka Curve Editor. Tombol Keyframes = `U` untuk layer terpilih. Komponen: `TimelinePropertyRow.tsx` (pengganti `TimelineKeyframeLane.tsx`), helper `twirlChannels()` / `nextTwirlView()` / `adjacentKeyTime()` di `timelineKeyframes.ts`.
- **Edit keyframe ala After Effects** di baris properti: klik / `Shift`/`Ctrl`+klik / drag kotak seleksi (marquee) lintas properti dan layer, klik nama properti = pilih semua key-nya. Key terpilih (biru) di-drag bersama per frame, `Alt+←/→` (+`Shift`: 10 frame), `Delete` menghapus key (bukan layer), `Ctrl+C` / `Ctrl+V` paste di playhead ke layer terpilih. Klik kanan key: *Keyframe Interpolation* — Linear, Easy Ease (`F9`), Easy Ease In (`Shift+F9`), Easy Ease Out (`Ctrl+Shift+F9`), Toggle Hold (`Ctrl+Alt+H`). Semua satu langkah undo. Ikon key mengikuti interpolasi tiap sisi seperti AE: ◆ linear, ⧗ easy ease, kotak hold, setengah lingkaran bezier/custom. Interpolasi in/out dipetakan ke setengah kurva `cubicBezier` pada interval (pengaruh 33,33%, Hold = `step 0 0`), jadi tetap kompatibel dengan XML Alight Motion. Key boleh digeser keluar in/out layer (ditampilkan redup). Modul: `editKeyframes()` / `copyKeyframes()` / `keyInterpolation()` di `timelineKeyframes.ts`, hook `useKeyframeSelection.tsx`.
- **Panel Graph easing ala Wavy/Flow** (tab *Graph* di sebelah Effect Controls, `Shift+F3`): satu kurva easing ternormalisasi dengan dua handle, preview bola, dan grid preset (Linear, Easy Ease, Sine, Cubic, Quint, Expo, Back…). Pilih key di timeline (2 key berurutan, atau 1 key untuk interval setelahnya), lalu klik preset atau *Apply* untuk menerapkan kurva ke semua interval terpilih sekaligus (satu langkah undo). memilih key langsung menampilkan kurvanya (bila beda-beda, kurva interval pertama), *Get* membacanya ulang, *Flip* menukar ease in ↔ out, *Save* menyimpan preset sendiri (localStorage; klik kanan untuk hapus). Komponen: `GraphEditorPanel.tsx`; interval target: `curveTargets()`.
- **Menu klik kanan layer** (timeline dan viewport — di viewport memilih layer di bawah kursor): Reveal Animated Properties, Effect Controls, Add/Paste Effect, Duplicate, Split, Delete, Pre-compose / Open / Ungroup pre-comp, Arrange, In/Out point ke playhead, Visible, Lock. Komponen generik `ContextMenu.tsx`.
- **Shortcut After Effects**: `Ctrl+D` duplicate, `Ctrl+Shift+D` split, `Delete` hapus layer, `Ctrl+Shift+C` pre-compose, `Ctrl+L` lock, `Ctrl+]`/`Ctrl+[` (+`Shift`) urutan layer, `[`/`]` geser In/Out ke playhead, `Alt+[`/`Alt+]` trim, `J`/`K` key sebelum/sesudah, `I`/`O` ke In/Out layer, `PageUp`/`PageDown` (+`Shift`) step frame, `Ctrl+↑/↓` pilih layer, `F3` Effect Controls. Tercantum di modal Help dan `docs/USER_GUIDE.md`.
- **Thumbnail di Media Relinker**: tiap baris menampilkan pratinjau gambar/frame video yang sedang ter-link, jadi terlihat media mana yang akan di-replace. Media *missing*/synthetic/audio tampil sebagai placeholder.
- **Media Crop Mode di Media Relinker**: atur Fill / Fit / Stretch untuk semua layer media sekaligus (termasuk di dalam group), atau per media lewat dropdown di tiap baris (mengubah semua layer yang memakai media itu). Label `mixed` muncul bila mode berbeda-beda. Satu langkah undo. Mutasi: `setMediaFillMode()` / `mediaFillUri()` di `projectMutations.ts`.
- **Drag & drop import**: file gambar/video/audio yang di-drop ke viewport, timeline, atau panel Project langsung menjadi layer baru (di posisi playhead; di timeline, di waktu tempat file dilepas dengan garis penanda). File yang namanya cocok dengan media yang masih *missing* tetap di-relink; file bernama sama dengan aset yang sudah ter-link menjadi layer kedua (bukan relink). `.xml`/`.amproj`/`.absproj`/`.zip` dibuka sebagai proyek; file lain ditolak dengan pesan. Drop di area editor mana pun tidak lagi membuat browser membuka file di tab. Modul: `apps/web/src/import/dropFiles.ts`.
- **Drag aset Project ke komposisi**: aset di panel Project bisa di-drag ke timeline (mulai di waktu drop) atau viewport (di playhead) untuk menambah layer, seperti After Effects.
- **RAM Preview on/off** dengan cache sambil play: tombol RAM Preview di panel Preview kini sebuah toggle (default **On**, juga di menu Composition). Saat On, Play/Space langsung memutar dari playhead sambil meng-cache setiap frame ke RAM (seek video tepat per frame, seperti build RAM Preview); bila frame berikutnya belum siap, playhead menunggu dan audio dibisukan selama playback lebih lambat dari real-time, seperti After Effects. Frame yang sudah ter-cache diputar real-time, jadi loop berikutnya mulus. Bila RAM penuh, sisa frame diputar live. Saat Off, Play merender live seperti biasa. `Numpad 0` tetap = RAM Preview dari awal (cache dulu, lalu putar). Frame hasil Play hanya masuk RAM; cache idle menyalinnya ke disk kemudian. Setting tersimpan sebagai `cacheOnPlay` (nilai lama `cacheBeforePlayback` tetap terbaca).
- **Disk Cache** untuk preview (fase 2 RAM Preview): frame dikompres (WebP) dan disimpan di Origin Private File System browser, dikunci SHA-256 dari isi komposisi + resolusi + checkerboard + visibilitas layer efektif + media yang ter-link, sehingga cache bertahan setelah reload dan langsung dipakai saat proyek yang sama dibuka lagi. Komposisi yang paling lama tidak dipakai dibuang saat melewati batas disk (1–20 GB). Saat play, frame disk di-decode paralel ke RAM sedikit di depan playhead. Garis biru di ruler = frame yang hanya ada di disk. Menu Composition → Purge Disk Cache. Modul: `apps/web/src/preview/diskCache.ts`.
- **Cache RAM per komposisi**: masuk/keluar pre-comp tidak lagi membuang cache komposisi lain; komposisi yang paling lama tidak dipakai melepas memorinya lebih dulu (`RamPreviewStore`).
- **Cache saat idle**: setelah editor diam 2,5 detik, frame di-cache di latar belakang mulai dari playhead (RAM + disk) tanpa mengubah tampilan viewport; seek/edit/Play menghentikannya dan cache dilanjutkan saat idle lagi. Bisa dimatikan di panel Preview.
- Orkestrasi cache dipindah ke hook `usePreviewCache` (`apps/web/src/preview/usePreviewCache.ts`).
- **RAM Preview** ala After Effects: tombol `RAM Preview` di panel Preview (shortcut `Numpad 0` / `0`, menu Composition) merender semua frame komposisi aktif ke memori (`ImageBitmap`) dengan seek video tepat per frame, lalu memutarnya real-time tanpa render ulang. Pilihan resolusi cache (Full / Half / Quarter) dan batas memori (512 MB–4 GB) tersimpan di `localStorage`; garis hijau di ruler timeline menandai frame yang ter-cache. Cache otomatis dibuang saat ada edit, perubahan visibilitas/checkerboard, relink media, font baru, atau masuk/keluar pre-comp (`WebGL2SceneRenderer.getContentRevision()`), dan build dibatalkan oleh `Esc`, seek, Play, export, atau perekaman. Saat di-pause, frame kembali dirender penuh. Modul: `apps/web/src/preview/ramPreview.ts`, `presentImage()` di renderer.

### Fixed
- **GPU spike saat membuka project**: cache preview saat editor idle sekarang nonaktif secara default, setting lama yang masih memakai cache idle otomatis dimigrasikan ke mode aman, dan render frame pertama mengikuti ukuran viewport editor agar komposisi besar tidak dirender penuh dua kali.
- **Preview video berat / lambat**: (1) viewport kini merender di ukuran tampilnya (resolusi *Auto* seperti After Effects; label viewport `Auto`), bukan selalu ukuran komposisi — comp 2160×3840 yang tampil 8% turun dari 21,7 ms ke 0,3 ms per frame. Export MP4, snapshot PNG dan rekam WebM tetap memakai ukuran komposisi penuh. API: `setViewportSize()` di renderer. (2) Dengan RAM Preview On, komposisi berisi video ter-link kini diputar live real-time alih-alih menahan playhead tiap frame untuk seek video exact (100–300 ms per seek untuk H.264 HD/2K; sebelumnya play hanya ~16% real-time). Cache untuk komposisi video tetap diisi saat idle dan lewat `Numpad 0`. Helper: `usesLinkedVideo()` di `usePreviewCache.ts`.
- Lebar `<path-stroke>` dan centered border pada shape kini dalam piksel komposisi seperti Alight Motion, tidak ikut membesar dengan scale layer/kamera. Sebelumnya lingkaran ber-stroke yang di-scale besar (mis. ring "shockwave" scale −0.05 → −7.6 di z −600) menjadi pita putih ratusan piksel yang menutupi frame. Helper `compPxToLayerUnits()` di `renderer.ts`.
- Media yang dipakai layer di dalam group tapi tidak tercantum di daftar `<media>` proyek (mis. gambar `sample:` bawaan Alight Motion di preset) kini muncul di Media Relinker dan panel Project sebagai *Missing*, sehingga bisa di-link. Renderer kini ikut mendaftarkan URI media yang dipakai layer (`collectReferencedMediaUris`, kini diekspor dari am-core).
- Media yang baru di-link bisa tetap tampil sebagai placeholder: render yang berjalan saat gambar/video masih dimuat (mis. cache idle) mengunggah placeholder ke texture-nya, dan texture itu tidak ditandai untuk diunggah ulang setelah file selesai dimuat.
- Playback lebih ringan: `ProjectLibraryModal` menjalankan ulang efek buka/tutupnya (3 setState) di setiap frame playback karena App memberinya `onClose` inline baru tiap render; kini stabil. Kolom angka di Properties tidak lagi menyalin nilai lewat `useEffect` (render ulang tambahan per frame untuk properti beranimasi). Keduanya memicu peringatan React "Maximum update depth exceeded" saat play.
- `setLayerVisibilityOverride` di renderer tidak lagi menaikkan revisi konten bila override tidak berubah (navigasi scene me-reset override secara massal dan dulu membuang semua cache).
- Kebocoran memori GPU saat preview: `FboPool` menyimpan buffer idle untuk setiap ukuran FBO selamanya, sehingga pre-comp yang skalanya beranimasi (atau margin overdraw yang berubah) membuat buffer baru tiap frame tanpa pernah dibebaskan (≈4,5 GB setelah 3 detik animasi pada proyek uji). Buffer idle yang tidak dipakai ulang dalam 2 frame kini dibebaskan (`FboPool.endFrame()` dipanggil di akhir `renderFrame`), dan cache tekstur shape/teks kini juga dibatasi total byte (256 MB / 128 MB), bukan hanya jumlah entri. Proyek uji yang sama kini tertahan di ≈160 MB.
- Playback video di editor tidak lagi patah-patah: saat Play, elemen `<video>` kini diputar sungguhan (mengikuti Speed timeline × speed layer) dan hanya di-seek bila meleset > 0,25 detik, alih-alih di-seek setiap frame. Video di-pause otomatis saat Pause atau saat layernya tidak aktif; scrub dan export MP4 tetap seek tepat per frame (`MediaManager.setPlayback/beginFrame/endFrame`, `WebGL2SceneRenderer.syncAudio/prepareFrame`).

### Documentation
- Menambahkan [HANDOFF.md](HANDOFF.md) sebagai dokumen serah terima teknis lengkap bagi developer maupun AI agent (snapshot status, peta file kritis, invarian/gotchas, infrastruktur produksi, dan backlog Fase 9).
- Menambahkan [CHANGELOG.md](CHANGELOG.md) untuk mencatat kronologi lengkap fitur, perbaikan bug, peningkatan render engine, dan kontribusi sejak awal proyek.
- Memperbarui [README.md](README.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/PLAN.md](docs/PLAN.md), [apps/web/PRODUCT.md](apps/web/PRODUCT.md), dan [workers/link-proxy/README.md](workers/link-proxy/README.md) agar selaras dengan kondisi arsitektur dan fitur terkini.
- Menambahkan 4 panduan rinci baru:
  - [docs/USER_GUIDE.md](docs/USER_GUIDE.md) — panduan kreator end-to-end (Home Screen, workspace AE, splitter, Open vs Import, Link/QR/Proxy, editing, relink, export, dan shortcut keyboard).
  - [docs/RENDER_ENGINE.md](docs/RENDER_ENGINE.md) — referensi teknis WebGL 2, ruang koordinat, `layerBounds`, Overdraw FBO pipeline, transpilasi GLSL ES 1.00 → ES 3.00, blend modes, dan pembersihan resource.
  - [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — panduan local dev, deploy Cloudflare Worker + hardening `ALLOWED_ORIGINS`, CI/CD GitHub Pages (`VITE_LINK_PROXY_URL`), dan troubleshooting.
  - [CONTRIBUTING.md](CONTRIBUTING.md) — aturan branch, perintah build/typecheck/test, cakupan 12 suite / 163 unit test, dan konvensi kode. (`e02fc2b`)

---

## [2026-12-15] — AE Workspace, Link/QR Import, Project Isolation, Overdraw FBO & Export Aspect-Ratio Fix

### Added
- **After Effects–Inspired Workspace & Home Screen** (`327f175`, merged in `6426b67`)
  - Membangun ulang antarmuka editor dengan tata letak docked multi-panel ala Adobe After Effects (`Project` / `Effect Controls`, `Composition` viewport, `Info` / `Preview` / `Properties` / `Effects & Presets`, dan `Timeline` full-width) mengikuti spesifikasi visual [apps/web/DESIGN.md](apps/web/DESIGN.md).
  - Menambahkan **Home Screen** khusus dengan daftar Recent Projects dari IndexedDB, preset komposisi cepat (`9:16`, `16:9`, `1:1`), tombol Open File, Open Link / QR, Local Sample, dan pengelola Custom Font.
  - Menambahkan **Workspace Presets** (`Standard`, `Effects`, `Compact`) dan **resizable panel splitters** yang bisa digeser secara vertikal maupun horizontal (mendukung double-click reset dan persistensi ke `localStorage`).
- **Open via Alight Motion Share Link, QR Code & `.amproj` Auto-Relink** (`28dddc7`, merged in `9501b41`)
  - Mendukung pembukaan proyek langsung dari share link Alight Motion (`alightcreative.com/am/share/u/<uid>/p/<pid>`, `alight.link/...`), tautan HTTPS langsung (`.xml`, `.amproj`, `.absproj`, `.zip`), dan pemindaian gambar **QR Code** (upload file atau paste clipboard melalui `jsqr`).
  - Menambahkan ekstraksi arsip `.amproj`/`.zip` via `fflate`, dialog pemilihan scene untuk paket multi-scene, serta **auto-relink** otomatis untuk seluruh media (gambar, video, audio) yang terpaket di dalamnya.
  - Menambahkan dev proxy bawaan di `apps/web/vite.config.ts` (`/__local/link-preview`, `/__local/link-download`, `/__local/status`) dan **Cloudflare Worker CORS Link Proxy** (`workers/link-proxy/worker.js`) lengkap dengan proteksi SSRF, batas redirect (`6`), batas ukuran response (`128 KiB` share HTML / `256 MiB` download), dan whitelist `ALLOWED_ORIGINS`.
- **Workspace Project Import & Strict Project Isolation** (`8e71c65`, merged in `bb03346`)
  - Mengisolasi state media, tekstur WebGL 2, elemen `<video>`, object URL, dan buffer Web Audio (`MediaManager.clear()`, `AmAudioEngine.clear()`) saat membuka proyek baru sehingga tidak pernah terjadi kebocoran aset antar proyek.
  - Menambahkan aksi eksplisit **File → Import Project File into Workspace…**, **File → Import Project from Link / QR…**, dan tombol **Library → + Import** untuk menggabungkan proyek lain ke workspace aktif sebagai `<embedScene>` pre-comp bebas bentrok ID (melalui `importProjectAsEmbedScene()`), lengkap dengan tombol `+` di Project bin untuk menyisipkan footage lintas-proyek.

### Fixed
- **Aspect Ratio Export 1:1 / 16:9 Ter-stretch Jadi 9:16** (`a51416d`, merged in `27983c0`)
  - Memperbaiki `resolveProjectBaseDimensions()` di `apps/web/src/export/mp4Exporter.ts` agar mengabaikan metadata XML `exportWidth`/`exportHeight` yang basi bila rasio aspeknya berbeda dari dimensi kanvas scene aktif (`width × height`), berlaku untuk MP4 export maupun PNG Snapshot.
  - Memperbaiki `updateSceneSettings()` di `packages/am-core/src/editor/projectMutations.ts` agar selalu menyinkronkan `exportWidth` dan `exportHeight` saat pengguna mengubah resolusi komposisi.
  - Menambahkan regression unit test di `apps/web/src/export/mp4Exporter.test.ts` dan `packages/am-core/src/editor/projectMutations.test.ts`.
- **RGB Split Layer Bounds & Overdraw FBO Pipeline untuk `Tiles` + `Wave Warp`** (`3fadb0b`, merged in `bb03346`)
  - Memperbaiki `computeLayerBounds()` di `packages/am-render/src/renderer.ts` sehingga layer `shape` / `nullobj` / `embedScene` memakai fallback bounds eksplisit `200×200` (identik dengan Alight Motion) alih-alih melebar ke ukuran seluruh komposisi; menghilangkan bar tepi cyan/kuning berlebih pada efek `RGB Split` (`rgbSplit`).
  - Mengimplementasikan **Overdraw FBO Pipeline** sesuai spesifikasi Alight Motion (`overdraw="true"`, `max-overdraw`, margin piksel integer simetris, `acTransform`, `acVtoRSpace`, `getTexSize`, dan `contentUv` crop) sehingga stack efek seperti `Copy Background` → `Tiles` → `Wave Warp` merender mulus tanpa kebocoran tepi (*tile edge leaks*).

### CI / Infrastructure
- Meneruskan GitHub Repository Variable `VITE_LINK_PROXY_URL` ke workflow `.github/workflows/pages.yml` sehingga build produksi di GitHub Pages otomatis terhubung ke Cloudflare Worker Link Proxy tanpa konfigurasi manual di browser (`134f5c6`, merged in `fe22027`).

---

## [2026-12-12] (Part 2) — High-Res MP4 Export, TikTok Quality Bypass, Keyframe Lanes & GitHub Pages

### Added
- **Upgrade Kualitas Export MP4 Native High-Res** (`34eaed0`, PR #2 oleh `@1levia`, merged in `a5e108d`)
  - Merender komposisi WebGL 2 secara native pada resolusi target export hingga **2K (1440p)** dan **4K (2160p)** sambil menjaga ruang koordinat logis untuk transform, shader, dan efek.
  - Menskalakan tekstur teks, shape, centered border, clipping mask, drawing, dan `dynamicResolution` embedScene FBO mengikuti faktor skala export.
  - Menambahkan sinkronisasi seek video offline yang deterministik (`renderer.prepareFrame()` / `MediaManager.seekVideoAndWait()`).
  - Mengaktifkan trilinear mipmap (`LINEAR_MIPMAP_LINEAR`) untuk media statis, teks, dan shape, serta menyembunyikan checkerboard transparansi saat export MP4, WebM, dan PNG.
  - Menambahkan konfigurasi H.264 Level 5.2 (>1080p), GOP 2 detik, `latencyMode: 'quality'`, mode bitrate **VBR/CBR**, pilihan encoder **Hardware/Software**, dan preset bitrate tinggi hingga **50 Mbps + custom**.
- **TikTok Quality Compression Bypass pada Export MP4** (`2410a94`, PR #1 oleh `@1levia`, merged in `6d522fd`)
  - Menambahkan opsi post-processing bypass kompresi TikTok pada hasil mux MP4 beserta cakupan unit test (`apps/web/src/export/mp4QualityBypass.test.ts`).
- **Timeline Keyframe Lanes** (`a06d2f2`)
  - Menambahkan tampilan jalur keyframe (*keyframe lanes*) langsung di bawah layer pada timeline editor untuk inspeksi dan penyuntingan timing properti secara cepat.
- **GitHub Pages Auto-Deploy & Bundled Effect Catalog** (`cc25f5b`, `3970e2b`, `03d78cd`)
  - Mengemas katalog 315 efek langsung ke dalam bundle produksi aplikasi web (menghapus ketergantungan tombol load katalog manual di toolbar).
  - Menambahkan workflow GitHub Actions `.github/workflows/pages.yml` untuk deploy otomatis dari `master` ke GitHub Pages.

### Fixed
- **Durasi Penuh Audio saat Import & Relink Lagu** (`c72bf65`)
  - Menjaga durasi asli track audio penuh saat mengimpor atau melakukan relink file musik agar tidak terpotong ke durasi default.

### Documentation
- Menambahkan panduan awal proyek berbahasa Inggris beserta tangkapan layar editor (`docs/editor-preview.png`), panduan berbahasa Indonesia, dan kredit kontributor `@1levia` (`3926718`, `e86f734`, `0d0e559`).

---

## [2026-12-12] (Part 1) — `v0.1.0` Foundation: Reverse Engineering, Core Engine, WebGL 2 Runtime & Interactive Editor

### Added
- **Scaffolding Monorepo & Fase 0 Reverse Engineering** (`8231d6c`, `ed048a9`, `f517de1`)
  - Menyiapkan struktur monorepo npm workspaces (`packages/am-core`, `packages/am-render`, `apps/web`).
  - Menyelesaikan riset reverse engineering runtime Alight Motion Android (`re/notes/00-ledger.md`, Q1–Q11) mencakup skema XML, interpolasi keyframe & easing, arsitektur efek GLSL/JS, blending, kamera 2.5D, masking, dan animasi teks.
- **Fase 1–5: Core Engine (`@web-motion/am-core`) & WebGL 2 Render Runtime (`@web-motion/am-render`)** (`66a3090`)
  - Parser & serializer XML lossless untuk semua tipe layer (`shape`, `text`, `image`, `video`, `audio`, `nullobj`, `camera`, `embedScene`, `bookmark`).
  - Evaluator keyframe presisi tinggi (sorting, clamping, cubic-bezier overshoot, elastic/bounce, `hz`/`rpm`, parenting, kamera 2.5D, repeat expansion, retime/Posterize Time).
  - Kompositor WebGL 2 dengan FBO pool, transpiler GLSL ES 1.00 → ES 3.00 untuk seluruh **315 efek**, **24 shader blend modes** + 5 native blend modes, sandbox JS untuk script efek & **20 live shapes**, rasterizer teks/shape/stroke, dan player studio dasar.
- **Fase 6: Full Interactive Web Motion Editor** (`c629e15`)
  - Menambahkan viewport gizmo interaktif (drag move/scale/rotate), timeline interaktif (split, trim, duplicate, reorder, beat bookmarks), visual Curve Editor (cubic-bezier), 315-FX Effect Stack editor, serta Undo/Redo history berbasis mutasi immutable.
- **Fase 7: WebCodecs MP4 Export, Editor Pro & IndexedDB Library** (`2f42a2f`)
  - Menambahkan offline **MP4 Exporter** (WebCodecs H.264 + AAC + `mp4-muxer`), WebM recording, PNG Snapshot, dan XML export.
  - Menambahkan fitur **Editor Pro**: drill-down breadcrumb `<embedScene>`, copy/paste efek & kurva, import layer media, ekstraksi waveform audio, dan Web Audio playback engine.
  - Menambahkan persistensi **IndexedDB Project Library** beserta dukungan upload & cache **Custom Fonts** (`.ttf`, `.otf`, `.woff`, `.woff2`).

### Fixed
- **WebGL 2 Uniform Flattening & Guard Fungsi GLSL** (`745bfa0`)
  - Mem-flatten field sampler di dalam struct `AC_ImageInfo` menjadi uniform top-level WebGL 2 serta menambahkan proteksi nilai negatif/edge-case pada `pow()` dan `smoothstep()` sehingga efek seperti `Exposure/Gamma`, `Offset`, dan `Luma Key` berjalan konsisten di Chrome/ANGLE.
- **Perbaikan Penyebab Kanvas Hitam (Black Canvas)** (`acaa0fc`)
  - Memperbaiki reset kanvas React saat re-render, kebersihan state tekstur & konteks WebGL 2, redraw setelah seek video, serta perhitungan velocity `Motion Blur`.

---

## Cara Memperbarui Log Ini

Saat membuka Pull Request atau merge branch baru ke `master`:
1. Tambahkan ringkasan perubahan di bawah bagian `## [Unreleased]` sesuai kategori (`Added`, `Changed`, `Fixed`, `Security`, `CI / Infrastructure`, atau `Documentation`).
2. Sertakan konteks teknis singkat (modul/file terdampak atau perilaku yang berubah) agar riwayat tetap mudah ditelusuri oleh kontributor lain.
3. Saat merilis milestone/tanggal baru, pindahkan entri dari `[Unreleased]` ke bagian bertanggal baru di bawahnya.
