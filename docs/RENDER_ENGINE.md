# Overshoot — Render Engine Technical Reference

Dokumen ini merupakan referensi teknis rinci untuk `@web-motion/am-core` dan `@web-motion/am-render`. Semua konvensi matematika, uniform, dan tahapan pipeline di bawah ini diturunkan langsung dari analisis dekompilasi Alight Motion Android (`OT2.java`, `SceneRenderingKt.java`, `SceneElementRenderingKt.java`, `SceneElementKt.java`, `F/gy.java`, `F/kU0.java`).

---

## 1. Sistem Koordinat & Ruang Transformasi

Overshoot mengelola 4 sistem koordinat utama agar perilaku shader Alight Motion identik hingga tingkat sub-piksel:

| Ruang | Rentang / Satuan | Arah Sumbu Y | Keterangan |
| --- | --- | --- | --- |
| **Layer Local Space** | `bounds.left..right`, `bounds.top..bottom` (px) | Y-down (top negatif, bottom positif) | Koordinat lokal kontur/shape/teks sebelum transform layer. |
| **Scene Space** | `[0..sceneW] × [0..sceneH]` (px) | Y-down | Hasil `transMatrix * localPos` (termasuk parenting & baking kamera 2.5D). |
| **Virtual Screen UV (`acScreenNorm`)** | `[0..1] × [0..1]` untuk area layar terlihat; `[-mx..1+mx] × [-my..1+my]` di margin overdraw | Y-up (GL bottom-up: `(0,0)` kiri-bawah, `(1,1)` kanan-atas) | Ruang UV kanonik yang dibaca sebagian besar shader AM. |
| **Layer UV (`acLayerNorm`)** | `[0..1] × [0..1]` pada bounding box layer | Y-up (GL bottom-up) | Dipakai oleh `Tiles`, `RGB Split`, `Wave Warp (screenSpace=false)`, `Offset`, `Squeeze`, dll. |
| **Physical FBO UV (`rSpace`)** | `[0..1] × [0..1]` pada texture FBO aktual | Y-up (GL bottom-up) | Hasil pemetaan `acVtoRSpace` yang langsung disampling oleh `texture(tex, uv)`. |

---

## 2. Layer Bounds (`SceneElementKt.boundsInScene`) & Matriks Layer

### 2.1 Penentuan `layerBounds` per Tipe Layer
Di `packages/am-render/src/renderer.ts` (`resolveLayerLocalBounds` & return value `renderLayerLeaf`) dan fallback `estimateLayerLocalBounds` di `packages/am-render/src/gl/effectRunner.ts`:

| Tipe Layer (`layer.tag`) | Sumber Local `Rect` |
| --- | --- |
| `shape` (plain `.rect` tanpa `<path>`) | Evaluasi `<property name="size">` pada $t$ → `[-|x|, -|y|, |x|, |y|]`. Jika `size` tidak ditulis di XML, default **Alight Motion adalah `[-100, -100, 100, 100]` (`200×200` px)** — **bukan** ukuran scene. |
| `shape` (`.circle`, `.star`, `.poly`, `.roundrect`, live shape, atau custom `<path>`) | `computeContoursBounds(contours)` — tight bounding box Bezier tanpa padding stroke. |
| `image` / `video` | `computeLayerBoundsFromShapeProps(layer, t)` (default `[-100, -100, 100, 100]`). |
| `text` | `tex.bounds` aktual dari `TextRasterizer` (`[-w/2, -h/2, w/2, h/2]`). |
| `drawing` | Union bounding box titik stroke dipadding setengah lebar stroke/pressure (`computeDrawingBounds`). |
| `embedScene` | `[-nestedW/2, -nestedH/2, nestedW/2, nestedH/2]`. |

> **Mengapa default `200×200` sangat krusial?**
> Pembuat preset Alight Motion hampir selalu memakai `<shape s=".rect">` tanpa `<property name="size">` lalu menskalakannya dengan `scale = (5.4, 9.6)` untuk menutupi kanvas `1080×1920`. Jika fallback bounds keliru memakai `1080×1920`, `acLayerToScreen` akan mengalikan `scale` dua kali ($5.4\times$) sehingga `RGB Split` (`strength = 0.06` → `adjStrength = 0.0075`) bergeser ~44px alih-alih ~8px, dan `acLayerNorm` pada `Tiles` menyempit ke `[0.41..0.59]`.

### 2.2 Penurunan Matriks `acLayerToScreen` & `acScreenToLayer`
Di `computeLayerSpaceMatrices(bounds, transMatrix, sceneW, sceneH)` (`packages/am-render/src/gl/effectRunner.ts`):

1. `normToLocal`: memetakan `acLayerNorm` `[0..1]` (Y-up) ke koordinat lokal layer (Y-down):
   $$M_{\text{normToLocal}} = \begin{bmatrix} W_L & 0 & \text{left} \\ 0 & -H_L & \text{bottom} \\ 0 & 0 & 1 \end{bmatrix}$$
2. `sceneToNorm`: memetakan piksel scene (Y-down) ke `acScreenNorm` (Y-up):
   $$M_{\text{sceneToNorm}} = \begin{bmatrix} 1/W_S & 0 & 0 \\ 0 & -1/H_S & 1 \\ 0 & 0 & 1 \end{bmatrix}$$
3. Gabungan:
   $$M_{\text{l2s}} = M_{\text{sceneToNorm}} \cdot M_{\text{trans}} \cdot M_{\text{normToLocal}}, \qquad M_{\text{s2l}} = M_{\text{l2s}}^{-1}$$
4. Kedua matriks 2D affine di-pack lewat `packAffine2DForRowVectorMat4` (transposed) sehingga perkalian vektor baris di shader Alight Motion `(vec4(uv, 0.0, 1.0) * acLayerToScreen).xy` mengevaluasi transformasi affine yang tepat (identik dengan `gy.EPL`).

---

## 3. Overdraw FBO Pipeline (`overdraw="true"`, `acTransform`, `acVtoRSpace`)

Efek seperti `Tiles` (`overdraw="true"`, `max-overdraw="0.5"`), `Gaussian Blur` (`0.1`), `Directional Blur` (`0.1`), `Hexagon Tiling`, dan efek 3D (`0.2`) perlu merender piksel di luar batas frame terlihat `[0..1] × [0..1]` agar efek berikutnya (`Wave Warp`, `RGB Split`, `Motion Blur`, `Copy Background`) tetap dapat mengambil sampel piksel valid di luar tepi layar.

### 3.1 Perhitungan Faktor Overdraw per Frame (`computeSceneOverdrawFactor`)
Sebelum mengalokasikan `compFbo`, `WebGL2SceneRenderer` memindai seluruh layer aktif:
1. Membaca atribut `extraAttrs.overdraw === 'true'` dan `max-overdraw` / `maxOverdraw` lewat `getEffectOverdrawConfig()` (default `0.5` jika `overdraw="true"` tanpa `max-overdraw`).
2. Menghitung **geometric overhang** (`computeBoundsOverhangFraction`): proyeksi 4 sudut `layerBounds` lewat `transMatrix`, diperluas 2 px (`SceneRenderingKt.java:369-372`), lalu dinormalisasi terhadap `(sceneW, sceneH)`.
3. Mendeteksi **downstream shader** (`hasShaderAfterOverdraw`): aktif jika ada shader pass, edge decoration, shader blend mode setelah efek overdraw pada layer yang sama, **atau** ada layer di atasnya yang membaca `comp` (`Copy Background`) diikuti shader lain.
4. Jika `hasShaderAfterOverdraw = true`, memberikan batas bawah `Math.min(layerMaxOverdraw, 0.35)` sehingga `Tiles` → `Wave Warp` (dengan magnitude hingga `30.0`, yakni pergeseran $\pm 0.30$) atau `Tiles` → `RGB Split` selalu memiliki margin cermin penuh meski bentuk layer tepat seukuran kanvas.

### 3.2 Alokasi Margin Simetris & `contentUv` (`createOverdrawViewport`)
Untuk target render `(viewW, viewH)` dan `maxTextureSize`:
```ts
actualMarginPxX = Math.min(Math.round(viewW * overdraw), Math.floor((maxDim - viewW) / 2));
actualMarginPxY = Math.min(Math.round(viewH * overdraw), Math.floor((maxDim - viewH) / 2));
fboW = viewW + actualMarginPxX * 2;
fboH = viewH + actualMarginPxY * 2;
marginX = actualMarginPxX / viewW;
marginY = actualMarginPxY / viewH;
```
Karena penambahan margin selalu berupa bilangan bulat simetris kiri-kanan & atas-bawah:
- `contentUv = { left: actualMarginPxX / fboW, top: actualMarginPxY / fboH, right: (actualMarginPxX + viewW) / fboW, bottom: (actualMarginPxY + viewH) / fboH }` jatuh tepat di batas texel (**1:1 tanpa blur sub-piksel**), bahkan ketika satu sumbu terpotong oleh `maxTextureSize` saat ekspor 4K.
- `QuadRenderer` menggeser proyeksi NDC melalui `u_viewportOrigin = (left, top)` dan `u_viewport = (width, height)` agar geometri yang keluar layar tetap tergambar ke margin overdraw FBO.
- Presentasi akhir ke kanvas (dan komposisi nested `<embedScene>`) menggunakan `u_uvRect = contentUv` pada `QuadRenderer` tanpa perlu pass copy FBO tambahan.

### 3.3 Matriks `acTransform` & `acVtoRSpace` (`computeOverdrawMatrices`)
Dengan $s_x = 1 + 2 m_x$ dan $s_y = 1 + 2 m_y$:
$$M_{\text{acTransform}} = \begin{bmatrix} s_x & 0 & -m_x \\ 0 & s_y & -m_y \\ 0 & 0 & 1 \end{bmatrix}, \qquad M_{\text{acVtoRSpace}} = M_{\text{acTransform}}^{-1} = \begin{bmatrix} 1/s_x & 0 & m_x / s_x \\ 0 & 1/s_y & m_y / s_y \\ 0 & 0 & 1 \end{bmatrix}$$

- Di vertex shader (`vertShaderInit`):
  ```glsl
  acScreenNorm = (vec4(ac_internal_texcoord, 0.0, 1.0) * acTransform).xy;
  acLayerNorm  = (vec4(acScreenNorm, 0.0, 1.0) * acScreenToLayer).xy;
  ```
- Di fragment shader (`F/gy.java:112`):
  ```glsl
  vec4 texture2DCv(sampler2D tex, vec2 pos) {
    vec2 uv = (vec4(pos.xy, 0.0, 1.0) * acVtoRSpace).xy;
    return texture(tex, uv);
  }
  vec2 getTexSize(vec2 size) {
    return (vec4(size.xy, 0.0, 1.0) * acVtoRSpace).xy;
  }
  ```
  - FBO `FboPool` memakai `GL_CLAMP_TO_EDGE` sehingga sampling di tepi tetap konsisten dengan OpenGL ES Alight Motion tanpa menghasilkan bar hitam/cyan/kuning.
  - `acPreviewSize` diisi `(overdraw.viewWidth, overdraw.viewHeight)` (ukuran viewport non-overdraw, identik dengan `OT2.java:661`), sedangkan `inputImg.size` diisi `(fboW, fboH)` sehingga `getTexSize(inputImg.size)` mengembalikan ukuran layar virtual `(viewW, viewH)` untuk perhitungan `pixelSize` di `Tiles` dan `Motion Blur`.

---

## 4. Transpiler GLSL ES 1.00 → WebGL 2 ES 3.00 (`shaderCompiler.ts`)

Seluruh **315 shader efek** di `apps/web/src/effects-catalog.json` ditulis dalam GLSL ES 1.00 dan ditranspilasi secara runtime ke WebGL 2 (`#version 300 es`) dengan aturan berikut:

1. **Keyword Reserved ESSL 3.00**: identifier seperti `smooth`, `sample`, `filter`, `centroid`, `common`, `active`, `resource`, `output`, `texture` (nama uniform) otomatis di-remap (`ac_kw_*`) tanpa mengubah pemanggilan fungsi.
2. **Flattening Struct `AC_ImageInfo`**: beberapa driver ANGLE/D3D11 bermasalah dengan `sampler2D` di dalam struct uniform; transpiler meratakan `uniform AC_ImageInfo inputImg` menjadi `uniform sampler2D ac_tex_inputImg` dan `uniform vec2 ac_size_inputImg`, lalu me-rewrite referensi `.texture` / `.size`.
3. **Safe Math Guards (`ac_safe_pow`, `ac_safe_smoothstep`)**: mencegah `NaN` GPU pada D3D11/Chrome ketika `pow(x <= 0.0, y)` atau `smoothstep(e0 == e1, x)` dipanggil oleh efek seperti `Exposure/Gamma`, `Offset`, `Luma Key`, dan `Circular Ripple`.
4. **Built-in Redefinition Guard**: fungsi seperti `mat4 inverse(mat4)` pada shader efek 3D di-rename aman agar tidak bentrok dengan built-in GLSL ES 3.00.
5. **Multi-pass & Recursive Inner Effects**: `EffectRunner` mengalokasikan buffer lokal `srcType="buffer"` dengan `downsample`, memblokir feedback loop (tidak pernah mengikat target FBO aktif sebagai sampler input), melepaskan semua texture unit setelah setiap draw call (mencegah konflik D3D11/ANGLE saat `compFbo` dipakai oleh `lift`), dan mendukung pass `effect="..."` rekursif hingga kedalaman 6.

---

## 5. Compositing, Blending, Masking, & Edge Decorations

- **Z-Sorting (`sortLayersByZ`)**: pengurutan stabil berdasarkan `-location.z` (terjauh digambar dulu), dengan layer penutup `blending="mask"` / `"exclude"` selalu disematkan di akhir.
- **Native GL Blend Modes (5)**:
  - `normal`: `ONE, ONE_MINUS_SRC_ALPHA` (premultiplied alpha)
  - `screen`: `ONE, ONE_MINUS_SRC_COLOR`
  - `clipping-mask`: `DST_ALPHA, ONE_MINUS_SRC_ALPHA`
  - `mask`: `ZERO, SRC_ALPHA`
  - `exclude`: `ZERO, ONE_MINUS_SRC_ALPHA`
- **Shader Blend Modes (24)**: `multiply`, `darken`, `color-burn`, `linear-burn`, `lighten`, `color-dodge`, `linear-dodge`, `overlay`, `soft-light`, `hard-light`, `vivid-light`, `linear-light`, `pin-light`, `hard-mix`, `difference`, `exclusion`, `subtract`, `divide`, `hue`, `saturation`, `color`, `luminosity`, `lighter-color`, `darker-color` — dieksekusi lewat efek internal `blend-*.xml` yang membaca `backingStore` (`compFbo`).
- **Edge Decorations**:
  - Border `centered` pada `<shape>` dirender sebagai vector outline pasca-shader (`renderShapeCenteredOutline`).
  - Border `inside`/`outside` dan `shadow` dikonversi via `edgeDecorationsToSyntheticEffects` menjadi efek internal AM (`border-inside`, `border-two`, `border-three`, `border`, `shadow`).

---

## 6. Lifecycle Resource & Isolasi Proyek

- `WebGL2SceneRenderer.setProject(project)` selalu memanggil:
  1. `shapeRasterizer.clearCache(gl)` dan `textRasterizer.clearCache(gl)`
  2. `audioEngine.clear()` (menghentikan seluruh `AudioBufferSourceNode`, membersihkan buffer & cache waveform tanpa menghancurkan `AudioContext`)
  3. `mediaManager.clear(gl)` (menghapus semua `WebGLTexture`, menghentikan `<video>`, dan me-revoke semua `ObjectURL` tanpa menghilangkan referensi `gl`)
  4. `mediaManager.registerProjectMedia(collectAllProjectMedia(project))` (mendaftarkan `<media>` dari scene utama maupun seluruh nested `<embedScene>`).
- `WebGL2SceneRenderer.updateProject(project)` dipakai saat live editing (drag gizmo, slider, keyframe, undo/redo) sehingga aset media & audio yang sudah terhubung tetap hangat tanpa reload.
- Context loss (`webglcontextlost` / `webglcontextrestored`) ditangani dengan mengosongkan pool/cache dan me-rerender frame terakhir secara otomatis saat konteks pulih.
