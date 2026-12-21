# Overshoot — Panduan Pengguna (User Guide)

Panduan lengkap untuk membuka, mengedit, mengelola aset, dan mengekspor proyek Alight Motion di **Overshoot** langsung melalui browser desktop.

---

## 1. Memulai dari Home Screen

Saat pertama kali membuka Overshoot, kamu akan masuk ke **Home Screen** yang menyediakan akses cepat tanpa perlu membongkar menu:

- **New Composition**: buat proyek baru dari preset rasio populer (`9:16` Portrait 1080×1920, `16:9` Landscape 1920×1080, `1:1` Square 1080×1080).
- **Open File**: buka file proyek lokal (`.xml`, `.amproj`, `.absproj`, atau `.zip`).
- **Open Link / QR**: impor langsung dari share link Alight Motion (`alightcreative.com/am/share/...`, `alight.link/...`), direct HTTPS URL, atau scan/paste gambar QR Code.
- **Recent Projects**: daftar proyek yang tersimpan otomatis di **IndexedDB** browser (bisa dibuka ulang, diduplikasi, diimpor ke workspace, atau dihapus).
- **Library & Fonts**: kelola proyek tersimpan dan unggah font kustom (`.ttf`, `.otf`, `.woff`, `.woff2`).
- **Tombol Home (ikon rumah di pojok kiri atas toolbar)**: beralih bolak-balik antara Home Screen dan komposisi yang sedang terbuka tanpa menghilangkan state WebGL 2 atau media yang sudah ter-load.

---

## 2. Mengenal Workspace Bergaya After Effects

Overshoot menggunakan tata letak multi-panel desktop dengan 3 preset workspace di pojok kanan atas (**Standard**, **Effects**, **Compact**):

| Panel | Fungsi Utama |
| --- | --- |
| **Top Menu & Tool Strip** | Menu `File`, `Edit`, `Composition`, `Layer`, `Effect`, `Animation`, `View`, `Window`, `Help`, tombol Home, tool pembuatan layer (`Rect`, `Circle`, `Text`, `Null`, `Camera`, `Media`), Undo/Redo, **Open File**, **Open Link**, status Media Relink, dan tombol **Export**. |
| **Left Dock (`Project` & `Effect Controls`)** | Tab **Project** menampilkan komposisi aktif, pre-comp (`<embedScene>`), dan daftar footage media beserta tombol `+` untuk langsung menambahkannya ke timeline. Tab **Effect Controls** menampilkan tumpukan efek layer terpilih dengan kontrol parameter & keyframe. |
| **Composition Viewport** | Preview WebGL 2 real-time dengan gizmo interaktif (drag posisi, handle skala, handle rotasi), tombol zoom (`Fit`, `50%`, `100%`), toggle **Gizmo**, toggle **Transparency Grid** (checkerboard), breadcrumb navigasi pre-comp, dan HUD telemetry (Frame, Layers, Draws, FX, render time ms). |
| **Right Dock (`Preview`, `Info`, `Properties`, `Effects & Presets`, `Layers`)** | Kontrol playback, info frame/resolusi, editor properti transform/fill/stroke/text/timing, katalog pencarian **315 efek**, dan daftar layer. |
| **Bottom Timeline** | Track layer dengan timing bar yang bisa digeser/trim, tombol visibility (mata) & lock, beat bookmarks (diamond kuning), waveform audio, dan expandable **Keyframe Lanes** untuk mengedit keyframe serta kurva easing. |

### Mengubah Ukuran Panel (Resizable Splitters)
- Arahkan kursor ke garis pemisah antar panel (kiri–tengah, tengah–kanan, atas–timeline, maupun antar sub-panel vertikal di dock kanan) lalu **drag** untuk menyesuaikan lebar/tinggi sesuai layar.
- **Double-click** pada garis pemisah mana saja untuk mengembalikan ukuran default.
- Tata letak ukuran panel tersimpan otomatis di `localStorage` browser.

---

## 3. Membuka Proyek vs. Import ke Workspace

Overshoot membedakan dengan tegas dua cara memuat proyek:

### A. Open Project (Proyek Mandiri / Terisolasi)
Gunakan **Open File**, **Open Link**, atau **Library → Open** jika kamu ingin **berpindah ke proyek baru**:
- Seluruh GPU texture, elemen video, object URL, dan buffer audio dari proyek sebelumnya dibersihkan secara total.
- Aset proyek lama tidak akan bocor atau bercampur ke proyek baru.

### B. Import Project into Workspace (Gabung sebagai Pre-Comp)
Gunakan alur ini jika kamu ingin **menggabungkan preset/proyek lain ke komposisi yang sedang dibuka** (misalnya menggabungkan preset CC, intro, atau transisi):
- Pilih **File → Import Project File into Workspace…**, **File → Import Project from Link / QR…**, atau klik **+ Import** pada kartu proyek di **Library**.
- Proyek yang diimpor masuk sebagai layer **`<embedScene>` (pre-comp)** baru di timeline aktif dengan ID layer dan URI media yang otomatis diberi namespace aman agar tidak bentrok.
- Seluruh media milik proyek yang diimpor juga muncul di bin **Project** — klik tombol **`+`** di samping baris footage mana saja untuk memakainya ulang langsung ke timeline aktif.
- Klik ganda pre-comp di daftar **Project** atau klik breadcrumb di atas viewport untuk masuk (*drill-down*) dan mengedit layer di dalam pre-comp tersebut.

---

## 4. Membuka Proyek lewat Share Link & QR Code

Klik **Open Link** (di Home Screen atau toolbar atas) untuk membuka modal **Open Project from Link / QR**:

1. **Format yang didukung**:
   - Alight Motion share link: `https://alightcreative.com/am/share/u/<uid>/p/<pid>` atau short link `https://alight.link/...`
   - Direct HTTPS link ke file `.xml`, `.amproj`, `.absproj`, atau `.zip`
   - **QR Code Alight Motion**: klik **Scan QR Image**, drag-and-drop gambar QR, atau langsung tekan **`Ctrl+V`** setelah screenshot QR.
2. **Live Preview & Progress**:
   - Untuk share link Alight Motion, Overshoot menampilkan kartu preview (judul proyek, deskripsi ukuran, thumbnail, dan versi AM) sebelum mengunduh.
   - Paket `.amproj`/`.zip` otomatis diekstrak di browser; jika ada lebih dari satu `.xml` di dalam paket, kamu bisa memilih scene mana yang ingin dibuka.
   - Seluruh gambar, video, dan audio yang ikut terbawa di dalam `.amproj`/`.zip` **otomatis ter-relink** tanpa perlu pilih file satu per satu.
3. **Proxy Settings**:
   - Di lokal (`localhost:5173`), proxy sudah aktif otomatis.
   - Di GitHub Pages yang sudah diset `VITE_LINK_PROXY_URL`, proxy juga aktif otomatis.
   - Jika kamu memakai Worker pribadi sendiri, klik **Proxy Settings** di dalam modal, tempel URL Worker Cloudflare kamu, lalu klik **Save**.

---

## 5. Mengedit Layer, Keyframe, & Kurva Easing

### Membuat & Mengatur Layer
- Tambah layer dari toolbar atas atau tombol **+ Layer** di timeline: **Rect**, **Circle**, **Text**, **Null Object**, **Camera**, atau **Media** (gambar/video/audio).
- Di **Properties** (panel kanan): atur `Location`, `Pivot`, `Rotation`, `Scale`, `Opacity`, `Blend Mode` (5 native + 24 shader blend modes), `Parent Layer`, `Clipping Mask`, `Fill` (Color / Gradient / Media), `Stroke`, dan `Border / Shadow`.
- Di timeline: pilih layer lalu gunakan **Split** (memotong layer tepat di playhead sambil membagi keyframe dengan akurat), **Dup** (duplikasi), **Del** (hapus), atau **Pre-comp** (membungkus layer menjadi `<embedScene>`).

### Keyframe & Curve Editor
1. Klik tombol **Keyframes** di timeline (atau ikon diamond `◆` di samping properti pada Inspector/Effect Controls) untuk mencatat keyframe pada posisi playhead saat ini.
2. Geser playhead ke timestamp berikutnya, ubah nilai properti (atau drag gizmo langsung di viewport), lalu tambah keyframe kedua.
3. Klik segmen/keyframe di lane lalu buka **Curve…** untuk mengatur **Cubic Bezier** (termasuk kurva overshoot di atas 1.0 atau di bawah 0.0) maupun preset easing standar.

### Efek (315+ Efek Alight Motion)
- Buka **Effects & Presets** di panel kanan (ketik nama efek untuk mencari) atau klik **+ Add Effect** di **Effect Controls** / **Inspector**.
- Setiap efek mendukung:
  - Toggle aktif/nonaktif (ikon mata), ubah urutan atas/bawah (`↑` / `↓`), hapus (`×`), serta **Copy FX / Paste FX** antar layer.
  - Keyframe pada parameter efek (termasuk parameter `hz`/`rpm`, sudut, warna, dan switch).
- **Tips Adjustment Layer (`Copy Background`)**:
  - Buat layer `<shape s=".rect">`, lalu susun efek misalnya: `Copy Background` → `Tiles` (`Mirror = ON`) → `Wave Warp` atau `Saturation / Vibrance` → `RGB Split`.
  - Overshoot otomatis mengaktifkan **Overdraw FBO** saat `Tiles` aktif agar pantulan tepi `Wave Warp` dan fringe `RGB Split` tetap mulus tanpa kebocoran tepi.

---

## 6. Relink Media & Custom Fonts

- Jika kamu membuka file `.xml` mentah (bukan `.amproj`) yang merujuk media lokal dari perangkat lain (`content://...` atau `am:...`), indikator media di toolbar atas menunjukkan jumlah aset yang belum terhubung (mis. `0/6 Linked`).
- Klik indikator media (atau **File → Relink Media…**) untuk membuka **Media Relink Modal**:
  - Pilih atau drag-and-drop file gambar/video/audio lokal ke slot media yang cocok.
  - Media yang sudah ter-relink otomatis disimpan ke IndexedDB bersama proyek sehingga tidak perlu relink ulang saat proyek dibuka lagi di browser yang sama.
- Untuk font khusus yang tidak tersedia di Google Fonts, buka **Library → Fonts** lalu unggah file `.ttf` / `.otf` / `.woff` / `.woff2`.

---

## 7. Export (MP4, PNG, WebM, & XML)

Klik tombol **Export** di pojok kanan atas untuk membuka panel Export:

1. **Export MP4 Video (WebCodecs — Disarankan)**
   - Render offline frame-demi-frame (tidak terpengaruh lag playback real-time).
   - **Resolution**: `Original`, `4K (2160p)`, `2K (1440p)`, `1080p`, `720p`, `540p` — selalu menjaga **rasio aspek asli komposisi** (`1:1`, `9:16`, `16:9`, dll.), termasuk jika file XML lama memiliki atribut `exportWidth`/`exportHeight` yang tidak sesuai rasio.
   - **FPS**: `Project` (ikut FPS proyek), `60`, `30`, atau `24`.
   - **Quality / Bitrate**: `Master (50 Mbps)`, `Ultra (35 Mbps)`, `High (20 Mbps)`, `Standard (12 Mbps)`, `Compact (6 Mbps)`, atau `Custom` (1–150 Mbps) dengan pilihan **VBR** / **CBR**.
   - **Encoder**: `Hardware (Fast)` atau `Software`.
   - **Audio**: menyertakan hasil mixdown AAC dari semua track audio & nested `<embedScene>`.
   - **TikTok Quality Bypass**: opsi post-processing metadata MP4 (`mp4QualityBypass.ts`) untuk mengurangi agresivitas rekompresi.
2. **Snapshot PNG**
   - Mengekspor frame aktif pada posisi playhead sebagai file `.png` resolusi native (tanpa checkerboard).
3. **Record WebM Video**
   - Fallback perekaman real-time memakai `MediaRecorder` jika browser tidak mendukung WebCodecs H.264.
4. **Save Project XML**
   - Menyimpan proyek hasil edit kembali ke format `.xml` Alight Motion standar.

---

## 8. Keyboard Shortcuts

| Tombol | Aksi |
| --- | --- |
| `Space` | Play / Pause preview (dengan RAM Preview **On**: langsung diputar sambil meng-cache tiap frame ke RAM; playhead menunggu frame yang belum siap, loop berikutnya real-time) |
| `Numpad 0` / `0` | RAM Preview dari awal: render semua frame ke memori, lalu putar real-time (`Esc` membatalkan) |
| `ArrowLeft` / `ArrowRight` | Mundur / maju 1 frame |
| `Shift + ArrowLeft` / `Shift + ArrowRight` | Mundur / maju 10 frame |
| `Home` / `End` | Lompat ke awal (`00:00.00`) / akhir komposisi |
| `M` | Mute / Unmute audio preview |
| `Ctrl + Z` / `Cmd + Z` | Undo |
| `Ctrl + Shift + Z` atau `Ctrl + Y` | Redo |
| `Escape` | Tutup modal aktif (Curve Editor, Add Effect, Scene Settings, Export, Link Modal, Relink, Library) |
| `PageUp` / `PageDown` (+`Shift`) | Mundur / maju 1 (10) frame, seperti After Effects |
| `J` / `K` | Keyframe sebelum / sesudah (layer terpilih; tanpa seleksi: semua layer) |
| `I` / `O` | Ke titik In / Out layer terpilih |
| `U` | Tampilkan properti yang dianimasikan (tanpa seleksi: semua layer); tekan lagi untuk menutup |
| `P` / `S` / `R` / `T` / `A` | Tampilkan hanya Position / Scale / Rotation / Opacity / Anchor (Pivot); `Shift` menambah |
| `Ctrl + D` / `Ctrl + Shift + D` | Duplicate / Split layer di playhead |
| `Delete` / `Backspace` | Hapus layer terpilih (di keyframe yang fokus: hapus keyframe) |
| `Ctrl + Shift + C` | Pre-compose |
| `Ctrl + L` | Lock / unlock layer |
| `Ctrl + ]` / `Ctrl + [` (+`Shift`) | Layer maju / mundur satu (ke paling depan / belakang) |
| `[` / `]` | Geser layer sehingga titik In / Out ada di playhead |
| `Alt + [` / `Alt + ]` | Trim titik In / Out ke playhead |
| `Ctrl + ↑` / `Ctrl + ↓` | Pilih layer di atas / bawah |
| `F3` | Effect Controls layer terpilih |
| Klik kanan layer | Menu layer (timeline atau komposisi) |
| Klik / `Shift`+klik / drag kotak di baris properti | Pilih keyframe (klik nama properti: semua key-nya) |
| Drag key terpilih / `Alt + ←/→` (+`Shift`) | Geser semua key terpilih 1 (10) frame |
| `F9` / `Shift + F9` / `Ctrl + Shift + F9` | Easy Ease / Easy Ease In / Easy Ease Out pada key terpilih |
| `Ctrl + Alt + H` | Toggle Hold keyframe |
| `Ctrl + C` / `Ctrl + V` | Salin key terpilih / tempel di playhead (layer terpilih) |
| `Delete` (saat ada key terpilih) | Hapus key terpilih |
| Klik kanan key | Menu Keyframe Interpolation (Linear, Easy Ease, Hold, Copy/Paste, Delete) |
| `Shift + F3` / tab *Graph* (sebelah Effect Controls) | Panel easing: pilih key di timeline, lalu klik preset atau atur 2 handle kurva dan klik *Apply* |
