# Overshoot — Deployment, Proxy, & Operations Guide

Panduan rinci untuk menjalankan Overshoot secara lokal, men-deploy **Cloudflare Worker Link Proxy**, mengaktifkan **GitHub Pages CI/CD**, serta mengatasi masalah operasional umum.

---

## 1. Pengembangan Lokal (Local Development)

### Prasyarat
- **Node.js 22.12+** dan `npm`
- Browser dengan dukungan **WebGL 2** (Chrome / Edge terbaru direkomendasikan untuk WebCodecs H.264 + AAC)

### Langkah Instalasi & Menjalankan
```sh
git clone https://github.com/kexlyu24/overshoot.git
cd overshoot
npm ci
npm run build
npm run dev
```

Vite berjalan di `http://localhost:5173` dan sudah menyertakan dev middleware bawaan di `apps/web/vite.config.ts`:
- `/__local/link-preview?url=...` — preview OpenGraph share link Alight Motion (zero-setup lokal)
- `/__local/link-download?url=...` — download stream paket `.zip`/`.amproj`/`.xml` dengan validasi anti-SSRF
- `/__local/status`, `/__local/sample.xml`, `/__local/effects-catalog.json` — penyedia sampel lokal (`samples/prstdap-1182.xml` jika tersedia)

> **Catatan penting saat mengubah `packages/am-core` atau `packages/am-render`**: selalu jalankan `npm run build` dan restart Vite dengan `--force` (`npm run dev --workspace=@web-motion/web -- --force`) agar `apps/web` memuat bundle `dist/` terbaru.

---

## 2. Deploy Cloudflare Worker Link Proxy (`workers/link-proxy`)

Karena browser memblokir pengambilan langsung dari `alightcreative.com/am/share/...` dan banyak host tanpa header CORS saat aplikasi berjalan di hosting statis (seperti GitHub Pages), Overshoot menyediakan Cloudflare Worker stateless di `workers/link-proxy/`.

- **Biaya**: Cloudflare Workers Free Tier mencakup **100.000 request/hari gratis**.
- **Tanpa server pribadi / PC mati aman**: setelah deploy, Worker berjalan 24/7 di edge network Cloudflare.

### 2.1 Deploy Awal
```sh
cd workers/link-proxy
npx wrangler login
npx wrangler deploy
```

Wrangler akan mencetak URL Worker kamu, misalnya:
`https://overshoot-link-proxy.<subdomain>.workers.dev`

### 2.2 Verifikasi Endpoint Worker
Uji `/health` dan `/api/link-preview` untuk memastikan Worker hidup dan header CORS aktif:

```powershell
# PowerShell
Invoke-RestMethod "https://overshoot-link-proxy.<subdomain>.workers.dev/health"
# Output: @{ ok = True; service = overshoot-link-proxy }
```

```sh
# curl (macOS / Linux / Git Bash)
curl -i "https://overshoot-link-proxy.<subdomain>.workers.dev/health"
```

### 2.3 Hardening Keamanan (`ALLOWED_ORIGINS`)
Default di `workers/link-proxy/wrangler.toml` adalah `ALLOWED_ORIGINS = "*"` untuk kemudahan pengujian awal. Untuk produksi, batasi hanya ke domain hosting kamu agar situs lain tidak bisa memakai kuota Worker-mu:

```toml
# workers/link-proxy/wrangler.toml
name = "overshoot-link-proxy"
main = "worker.js"
compatibility_date = "2025-01-01"

[vars]
ALLOWED_ORIGINS = "https://<username>.github.io,http://localhost:5173"
```

Jalankan ulang `npx wrangler deploy` setelah mengubah `wrangler.toml`.

### 2.4 Spesifikasi Endpoint & Guard Keamanan
- `GET /health` → `200 { "ok": true, "service": "overshoot-link-proxy" }`
- `GET /api/link-preview?url=<encoded>` → mengembalikan `{ title, description, thumbnailUrl, resolvedUrl, amVersion, maxFFVer }` (HTML dibatasi 128 KiB, thumbnail hanya diteruskan jika cocok dengan prefix Firebase Storage paket yang tepat).
- `GET /api/link-download?url=<encoded>` → mengalirkan payload `.zip`/`.amproj`/`.xml` (dibatasi 256 MiB, mengekspos `Content-Length`, `Content-Disposition`, dan `X-Resolved-Url`).
- **Guard keamanan**: hanya HTTPS standar port 443, menolak kredensial URL, memblokir alamat loopback/privat/link-local (IPv4 & IPv6), dan mengikuti redirect secara manual maksimal **6 hop** dengan validasi ulang di setiap hop.

---

## 3. Deploy ke GitHub Pages (CI/CD Otomatis)

Workflow CI/CD sudah tersedia di `.github/workflows/pages.yml` dan berjalan otomatis setiap ada push ke branch `master` (serta bisa dipicu manual lewat `workflow_dispatch`).

### 3.1 Mengaktifkan GitHub Pages
1. Buka repository GitHub → **Settings → Pages**.
2. Pada bagian **Build and deployment → Source**, pilih **GitHub Actions**.

### 3.2 Menghubungkan Cloudflare Worker ke Build GitHub Pages
1. Buka **Settings → Secrets and variables → Actions → tab Variables**.
2. Klik **New repository variable**:
   - **Name**: `VITE_LINK_PROXY_URL`
   - **Value**: `https://overshoot-link-proxy.<subdomain>.workers.dev` (tanpa trailing slash)
3. Buka tab **Actions → Deploy Overshoot to Pages → Run workflow** (`master`).

Workflow `.github/workflows/pages.yml` otomatis meneruskan variabel tersebut saat build:
```yaml
- run: npm run build --workspace=@web-motion/web -- --base="$PAGES_BASE/"
  env:
    PAGES_BASE: ${{ steps.pages.outputs.base_path }}
    VITE_LINK_PROXY_URL: ${{ vars.VITE_LINK_PROXY_URL }}
```

### 3.3 Override Proxy per Browser (Opsional)
Pengguna tetap bisa menimpa URL proxy dari dalam aplikasi lewat **Open Link → Proxy Settings**. Urutan prioritas resolusi proxy di `apps/web/src/import/projectLink.ts`:
1. Custom Proxy URL di `localStorage` (`overshoot:link-proxy-url:v1`)
2. `import.meta.env.VITE_LINK_PROXY_URL` (dari build GitHub Pages)
3. Vite dev proxy `/__local/*` (saat menjalankan `npm run dev`)
4. Direct HTTPS fetch (hanya bekerja untuk host yang mengizinkan CORS, seperti GitHub Raw atau R2)

---

## 4. Troubleshooting

| Gejala | Penyebab Umum | Solusi |
| --- | --- | --- |
| **Share link Alight Motion gagal di GitHub Pages (`PROXY_REQUIRED`)** | `VITE_LINK_PROXY_URL` belum diset di GitHub Repository Variables atau Pages belum di-rebuild setelah menambah variable. | Tambahkan `VITE_LINK_PROXY_URL` di **Settings → Variables → Actions**, lalu jalankan ulang workflow **Deploy Overshoot to Pages** dan hard refresh (`Ctrl+Shift+R`). |
| **Error CORS dari Worker** | `ALLOWED_ORIGINS` di `wrangler.toml` tidak menyertakan origin domain GitHub Pages (mis. memakai trailing slash atau custom domain baru). | Pastikan `ALLOWED_ORIGINS` memakai format origin persis tanpa trailing slash (contoh: `https://kexlyu24.github.io`), lalu `npx wrangler deploy`. |
| **WebCodecs MP4 export tidak tersedia** | Browser belum mendukung WebCodecs `VideoEncoder` / H.264 (mis. Firefox versi lama atau mode tanpa hardware codec). | Gunakan Chrome/Edge desktop terbaru, coba ubah **Encoder** ke `Software`, atau gunakan fallback **Record WebM Video**. |
| **Export 4K / 2K gagal pada beberapa GPU** | Driver GPU tertentu menolak profile H.264 Level 5.2 pada hardware encoder. | Ganti dropdown **Encoder** di panel Export ke `Software` atau turunkan resolusi ke `1080p`. |
| **WebGL 2 Context Lost** | Terlalu banyak tab GPU berat terbuka bersamaan atau driver GPU reset. | Tutup tab berat lain; Overshoot akan otomatis memulihkan FBO/shader cache saat event `webglcontextrestored` diterima, atau reload halaman. |
| **Perubahan di `am-core` / `am-render` tidak muncul di `localhost:5173`** | Cache pre-bundle Vite masih memegang file `dist/` lama. | Jalankan `npm run build` lalu restart Vite dengan flag `--force`. |
| **Proyek 1:1 / 16:9 diekspor masih terlihat 9:16 di GitHub Pages** | Browser masih memuat bundle JS lama dari cache. | Pastikan workflow Pages terbaru sudah hijau, lalu lakukan hard refresh (`Ctrl+Shift+R`). |
